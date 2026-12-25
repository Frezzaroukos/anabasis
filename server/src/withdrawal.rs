//! Υπαναχώρηση από αγορά (Ν. 2251/1994, άρθρο 3ζα): δήλωση χωρίς σύνδεση και άμεση
//! βεβαίωση παραλαβής με email. Η συνδρομή σταματά μόνη της· τα χρήματα τα επιστρέφει ο
//! διαχειριστής στο Stripe.

use axum::extract::{Path, State};
use axum::Json;
use serde::{Deserialize, Serialize};
use time::Duration;
use uuid::Uuid;

use crate::app::AppState;
use crate::auth::{AdminUser, AuthUser};
use crate::billing;
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail::{self, Lang};
use crate::util::{iso_in, now_iso};

const MAX_NAME_CHARS: usize = 100;
/// Η φόρμα είναι ανοιχτή σε όλους: χωρίς όρια θα έστελνε email σε ξένες διευθύνσεις.
const MAX_EMAILS_PER_ADDRESS_PER_DAY: i64 = 3;
const MAX_EMAILS_PER_DAY: i64 = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Purchase {
    Monthly,
    Yearly,
    Lifetime,
}

impl Purchase {
    fn as_str(self) -> &'static str {
        match self {
            Self::Monthly => "monthly",
            Self::Yearly => "yearly",
            Self::Lifetime => "lifetime",
        }
    }
}

#[derive(Deserialize)]
pub struct WithdrawalRequest {
    name: String,
    email: String,
    plan: Purchase,
    #[serde(default)]
    lang: Lang,
}

/// Ό,τι δηλώθηκε και πότε παραλήφθηκε.
#[derive(Serialize)]
pub struct Receipt {
    pub id: String,
    pub name: String,
    pub email: String,
    pub plan: &'static str,
    pub created_at: String,
    /// `false` = το email δεν έφυγε· η εφαρμογή δίνει τη βεβαίωση ως αρχείο.
    pub emailed: bool,
    /// Υπήρχε συνδρομή και δεν θα χρεώσει ξανά.
    pub subscription_stopped: bool,
}

pub async fn submit(
    State(state): State<AppState>,
    signed_in: Result<AuthUser, AppError>,
    AppJson(body): AppJson<WithdrawalRequest>,
) -> Result<Json<Receipt>, AppError> {
    let name = parse_name(&body.name)?;
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    let plan = body.plan.as_str();
    // Η φόρμα μένει ανοιχτή χωρίς σύνδεση, όπως θέλει ο νόμος. Ο διαχειριστής βλέπει όμως
    // αν τη δήλωση την έκανε ο κάτοχος ή κάποιος που απλώς ξέρει το email του.
    let confirmed: bool = match signed_in {
        Ok(user) => {
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts WHERE id = ? AND email = ?)")
                .bind(&user.account_id)
                .bind(&email)
                .fetch_one(&state.pool)
                .await?
        }
        Err(_) => false,
    };

    // Διπλό πάτημα ή νέα προσπάθεια μετά από σφάλμα δικτύου: ίδια δήλωση, όχι δεύτερη.
    let existing: Option<(String, String, Option<String>, bool)> = sqlx::query_as(
        "SELECT id, created_at, emailed_at, stopped_subscription FROM withdrawals
         WHERE email = ? AND plan = ? AND name = ? AND done_at IS NULL
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&email)
    .bind(plan)
    .bind(&name)
    .fetch_optional(&state.pool)
    .await?;

    let mut receipt = match existing {
        Some((id, created_at, emailed_at, subscription_stopped)) => Receipt {
            id,
            name,
            email,
            plan,
            created_at,
            emailed: emailed_at.is_some(),
            subscription_stopped,
        },
        None => {
            let random = Uuid::new_v4().simple().to_string().to_uppercase();
            let mut receipt = Receipt {
                id: format!("W-{}", &random[..8]),
                name,
                email,
                plan,
                created_at: now_iso(),
                emailed: false,
                subscription_stopped: false,
            };
            sqlx::query(
                "INSERT INTO withdrawals (id, name, email, plan, created_at, confirmed)
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(&receipt.id)
            .bind(&receipt.name)
            .bind(&receipt.email)
            .bind(receipt.plan)
            .bind(&receipt.created_at)
            .bind(confirmed)
            .execute(&state.pool)
            .await?;
            tracing::info!(id = %receipt.id, plan, "withdrawal statement received");
            receipt.subscription_stopped =
                stop_charges(&state, &receipt.id, &receipt.email, confirmed).await?;
            receipt
        }
    };

    if !receipt.emailed {
        receipt.emailed = send_receipt(&state, &receipt, confirmed, body.lang).await?;
    }
    Ok(Json(receipt))
}

/// Η δήλωση ισχύει ό,τι κι αν απαντήσει το Stripe: αν αποτύχει, ξαναδοκιμάζουμε κάθε ώρα.
async fn stop_charges(
    state: &AppState,
    id: &str,
    email: &str,
    confirmed: bool,
) -> Result<bool, AppError> {
    let stopped = match billing::stop_charges(state, email, confirmed).await {
        Ok(stopped) => stopped,
        Err(err) => {
            tracing::warn!(?err, id, "subscription not stopped yet, will retry");
            return Ok(false);
        }
    };
    sqlx::query(
        "UPDATE withdrawals SET charges_stopped_at = ?, stopped_subscription = ? WHERE id = ?",
    )
    .bind(now_iso())
    .bind(stopped)
    .bind(id)
    .execute(&state.pool)
    .await?;
    Ok(stopped)
}

/// Κάθε ώρα, από το `main`: δηλώσεις που ήρθαν όσο το Stripe δεν απαντούσε.
pub async fn retry_stopping(state: &AppState) -> Result<(), AppError> {
    let waiting: Vec<(String, String, bool)> = sqlx::query_as(
        "SELECT id, email, confirmed FROM withdrawals WHERE charges_stopped_at IS NULL",
    )
    .fetch_all(&state.pool)
    .await?;
    for (id, email, confirmed) in waiting {
        stop_charges(state, &id, &email, confirmed).await?;
    }
    Ok(())
}

fn parse_name(raw: &str) -> Result<String, AppError> {
    let name = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let length = name.chars().count();
    let plausible = (2..=MAX_NAME_CHARS).contains(&length)
        && !name.chars().any(|c| c.is_control() || "/<>@".contains(c));
    plausible
        .then_some(name)
        .ok_or_else(|| AppError::bad_request("invalid_name", "Γράψε το ονοματεπώνυμό σου."))
}

/// `false` όταν το email δεν μπορεί να φύγει: η δήλωση έχει ήδη γραφτεί και ισχύει.
async fn send_receipt(
    state: &AppState,
    receipt: &Receipt,
    confirmed: bool,
    lang: Lang,
) -> Result<bool, AppError> {
    let Some(cfg) = state.email.as_ref() else {
        return Ok(false);
    };
    let (today, for_address): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(email = ?), 0) FROM withdrawals WHERE emailed_at > ?",
    )
    .bind(&receipt.email)
    .bind(iso_in(-Duration::days(1)))
    .fetch_one(&state.pool)
    .await?;
    if today >= MAX_EMAILS_PER_DAY || for_address >= MAX_EMAILS_PER_ADDRESS_PER_DAY {
        tracing::warn!(today, for_address, "withdrawal email limit reached");
        return Ok(false);
    }

    if mail::send(
        state,
        cfg,
        mail::withdrawal_receipt(receipt, confirmed, lang),
    )
    .await
    .is_err()
    {
        return Ok(false);
    }
    sqlx::query("UPDATE withdrawals SET emailed_at = ? WHERE id = ?")
        .bind(now_iso())
        .bind(&receipt.id)
        .execute(&state.pool)
        .await?;

    if let Some(admin) = &state.admin_email {
        // Αν δεν φτάσει, η δήλωση φαίνεται ούτως ή άλλως στη σελίδα διαχείρισης.
        let _ = mail::send(
            state,
            cfg,
            mail::withdrawal_notice(admin, receipt, confirmed),
        )
        .await;
    }
    Ok(true)
}

/* ─────────── Διαχείριση ─────────── */

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminWithdrawal {
    id: String,
    name: String,
    email: String,
    plan: String,
    created_at: String,
    done_at: Option<String>,
    /// Την έκανε ο συνδεδεμένος κάτοχος του email.
    confirmed: bool,
    /// Τελευταία πληρωμή του λογαριασμού με αυτό το email, για τον έλεγχο των 14 ημερών.
    last_payment_at: Option<String>,
}

/// GET /api/admin/withdrawals: πρώτα οι ανοιχτές, η παλιότερη πάνω.
pub async fn list(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<Vec<AdminWithdrawal>>, AppError> {
    let rows = sqlx::query_as(
        "SELECT w.id, w.name, w.email, w.plan, w.created_at, w.done_at, w.confirmed,
                (SELECT MAX(b.created_at) FROM billing_events b
                   JOIN accounts a ON a.id = b.account_id
                  WHERE a.email = w.email AND b.kind != 'refund') AS last_payment_at
         FROM withdrawals w
         ORDER BY w.done_at IS NOT NULL, w.created_at
         LIMIT 200",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(rows))
}

/// POST /api/admin/withdrawals/{id}/done: η επιστροφή έγινε στο Stripe.
pub async fn mark_done(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let done = sqlx::query("UPDATE withdrawals SET done_at = COALESCE(done_at, ?) WHERE id = ?")
        .bind(now_iso())
        .bind(&id)
        .execute(&state.pool)
        .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::not_found());
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_cleaned_and_junk_is_refused() {
        assert_eq!(parse_name("  Άννα   Παπά ").unwrap(), "Άννα Παπά");
        assert_eq!(parse_name("J. O'Neil-Smith").unwrap(), "J. O'Neil-Smith");
        for bad in ["", "Α", "http://x.example/win", "<b>x</b>", "a@b.example"] {
            assert!(parse_name(bad).is_err(), "{bad}");
        }
        assert!(parse_name(&"α".repeat(MAX_NAME_CHARS + 1)).is_err());
    }
}
