//! Μετά από κάθε αγορά γράφουμε στον πελάτη τι αγόρασε, πόσο κάνει, πότε ξαναχρεώνεται και πώς
//! σταματά (ν. 2251/1994 άρθρο 3δ παρ. 7: επιβεβαίωση σε μορφή που μένει στα χέρια του).

use serde_json::Value;
use time::Duration;

use crate::app::AppState;
use crate::error::AppError;
use crate::mail::{self, Lang};
use crate::util::{iso_in, now, now_iso};

/// Παλιότερες αγορές που ξαναβρίσκει ο ωριαίος έλεγχος δεν παίρνουν δεύτερο, άκαιρο μήνυμα.
const TOO_LATE: Duration = Duration::days(3);

#[derive(Debug, sqlx::FromRow)]
pub struct Purchase {
    reference: String,
    account_id: String,
    pub plan: String,
    pub price: i64,
    pub paid_now: i64,
    pub percent_off: Option<i64>,
    pub every_payment: bool,
    pub next_charge_at: Option<String>,
}

/// Σημειώνει μια αγορά που ολοκληρώθηκε στο checkout. Η συνδρομή έχει ήδη γραφτεί στη βάση.
pub async fn record(
    state: &AppState,
    account_id: &str,
    session: &Value,
    prices: impl Fn(&str) -> Option<i64>,
) -> Result<(), AppError> {
    let made = session["created"]
        .as_i64()
        .unwrap_or(now().unix_timestamp());
    let Some(reference) = session["id"].as_str() else {
        return Ok(());
    };
    if made < (now() - TOO_LATE).unix_timestamp() {
        return Ok(());
    }
    let subscription: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT plan, current_period_end FROM billing_subscriptions
         WHERE subscription_id = ? AND cancel_at_period_end = 0",
    )
    .bind(crate::stripe::id_of(&session["subscription"]))
    .fetch_optional(&state.pool)
    .await?;
    let (plan, next_charge_at) = match subscription {
        Some(found) => found,
        None => (
            session["metadata"]["plan"]
                .as_str()
                .unwrap_or_default()
                .into(),
            None,
        ),
    };
    let Some(price) = prices(&plan) else {
        return Ok(());
    };
    let discount: Option<(i64, bool)> =
        sqlx::query_as("SELECT percent_off, every_payment FROM comp_codes WHERE id = ? AND percent_off IS NOT NULL")
            .bind(session["metadata"]["code_id"].as_str())
            .fetch_optional(&state.pool)
            .await?;
    sqlx::query(
        "INSERT OR IGNORE INTO purchase_notices
         (reference, account_id, plan, price, paid_now, percent_off, every_payment, next_charge_at, created_at)
         SELECT ?, id, ?, ?, ?, ?, ?, ?, ? FROM accounts WHERE id = ?",
    )
    .bind(reference)
    .bind(&plan)
    .bind(price)
    .bind(session["amount_total"].as_i64().unwrap_or(0))
    .bind(discount.map(|(percent, _)| percent))
    .bind(discount.is_some_and(|(_, every)| every))
    .bind(next_charge_at)
    .bind(now_iso())
    .bind(account_id)
    .execute(&state.pool)
    .await?;
    Ok(())
}

/// Στέλνει όσα περιμένουν. Καλείται μετά από κάθε αγορά και κάθε ώρα από το `main`.
pub async fn send_due(state: &AppState) -> Result<usize, AppError> {
    let (Some(cfg), Some(seller)) = (state.email.as_ref(), state.seller.as_ref()) else {
        return Ok(0);
    };
    let waiting: Vec<Purchase> = sqlx::query_as(
        "SELECT reference, account_id, plan, price, paid_now, percent_off, every_payment, next_charge_at
         FROM purchase_notices WHERE sent_at IS NULL AND created_at > ? ORDER BY created_at LIMIT 50",
    )
    .bind(iso_in(-TOO_LATE))
    .fetch_all(&state.pool)
    .await?;
    let mut sent = 0;
    for purchase in waiting {
        // Όποιος το σημειώσει πρώτος το στέλνει: webhook και ωριαίος έλεγχος τρέχουν μαζί.
        let mine = sqlx::query(
            "UPDATE purchase_notices SET sent_at = ? WHERE reference = ? AND sent_at IS NULL",
        )
        .bind(now_iso())
        .bind(&purchase.reference)
        .execute(&state.pool)
        .await?
        .rows_affected();
        if mine == 0 {
            continue;
        }
        let (to, lang): (String, Option<String>) =
            sqlx::query_as("SELECT email, lang FROM accounts WHERE id = ?")
                .bind(&purchase.account_id)
                .fetch_one(&state.pool)
                .await?;
        let message = mail::purchase(cfg, &to, &purchase, seller, Lang::stored(lang.as_deref()));
        if mail::send(state, cfg, message).await.is_ok() {
            sent += 1;
            continue;
        }
        tracing::warn!("purchase confirmation not delivered, will retry");
        sqlx::query("UPDATE purchase_notices SET sent_at = NULL WHERE reference = ?")
            .bind(&purchase.reference)
            .execute(&state.pool)
            .await?;
    }
    Ok(sent)
}
