//! Κωδικοί που δίνει ο διαχειριστής: δωρεάν πρόσβαση (για μέρες, ως μια ημερομηνία ή
//! ώσπου να τη σταματήσει ο ίδιος) ή έκπτωση. Στη βάση μένει μόνο το αποτύπωμά τους.

use axum::extract::{Path, State};
use axum::Json;
use rand::Rng;
use serde::{Deserialize, Serialize};
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::access::Cover;
use crate::app::AppState;
use crate::auth::{load_account, sha256_hex, AccountView, AdminUser, AuthUser};
use crate::error::AppError;
use crate::json::AppJson;
use crate::util::{format_iso, now, now_iso, parse_iso};

const MAX_DAYS: i64 = 3650;
const MAX_NOTE: usize = 80;

/// Χωρίς I, L, O και U: κανείς δεν μπερδεύει γράμμα με αριθμό όταν τον διαβάζει δυνατά.
/// Δέκα σύμβολα είναι 50 bits, που με το όριο αιτημάτων δεν μαντεύονται.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

fn new_code() -> String {
    let mut rng = rand::rng();
    let mut block = || -> String {
        (0..5)
            .map(|_| ALPHABET[rng.random_range(0..ALPHABET.len())] as char)
            .collect()
    };
    format!("ANB-{}-{}", block(), block())
}

/// Ό,τι κι αν έγραψε ο χρήστης (πεζά, κενά, O αντί για 0), το ίδιο αποτύπωμα.
fn fingerprint(code: &str) -> String {
    let plain: String = code
        .to_ascii_uppercase()
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| match c {
            'O' => '0',
            'I' | 'L' => '1',
            other => other,
        })
        .collect();
    sha256_hex(&plain)
}

/// Τελευταία μέρα που ισχύει. Τελειώνει στις 20:59:59 UTC, που στην Ελλάδα είναι ακόμα
/// η ίδια μέρα χειμώνα και καλοκαίρι.
pub(crate) fn end_of_day(date: &str) -> Option<OffsetDateTime> {
    parse_iso(&format!("{date}T20:59:59Z"))
}

fn future_day(date: &str) -> Result<String, AppError> {
    end_of_day(date.trim())
        .filter(|end| *end > now() && *end < now() + Duration::days(MAX_DAYS))
        .map(format_iso)
        .ok_or_else(|| {
            AppError::bad_request("invalid_date", "Η ημερομηνία πρέπει να είναι μελλοντική.")
        })
}

/// Τι δίνει ένας κωδικός.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Offer {
    /// Δωρεάν για τόσες μέρες, από τη στιγμή της χρήσης.
    Days {
        days: i64,
    },
    /// Δωρεάν ως και αυτή τη μέρα.
    Until {
        until: String,
    },
    /// Δωρεάν ώσπου να το σταματήσει ο διαχειριστής.
    Open,
    Discount {
        percent: i64,
        every_payment: bool,
    },
}

impl Offer {
    /// Ελέγχει ό,τι έγραψε ο διαχειριστής και γυρίζει την ημερομηνία σε στιγμή.
    fn checked(self) -> Result<Self, AppError> {
        match self {
            Self::Days { days } if (1..=MAX_DAYS).contains(&days) => Ok(Self::Days { days }),
            Self::Days { .. } => Err(AppError::bad_request(
                "invalid_days",
                "Οι μέρες πρέπει να είναι από 1 ως 3650.",
            )),
            Self::Until { until } => Ok(Self::Until {
                until: future_day(&until)?,
            }),
            Self::Discount {
                percent,
                every_payment,
            } if (1..=95).contains(&percent) => Ok(Self::Discount {
                percent,
                every_payment,
            }),
            // Το 100% είναι δωρεάν πρόσβαση, και αυτή δεν περνά από το Stripe.
            Self::Discount { .. } => Err(AppError::bad_request(
                "invalid_percent",
                "Η έκπτωση πρέπει να είναι από 1% ως 95%.",
            )),
            Self::Open => Ok(Self::Open),
        }
    }
}

#[derive(sqlx::FromRow)]
struct CodeRow {
    id: String,
    code_prefix: String,
    days: Option<i64>,
    indefinite: bool,
    until: Option<String>,
    percent_off: Option<i64>,
    every_payment: bool,
    note: String,
    redeem_by: Option<String>,
    max_uses: i64,
    uses: i64,
    created_at: String,
    revoked_at: Option<String>,
}

impl CodeRow {
    fn offer(&self) -> Offer {
        if let Some(percent) = self.percent_off {
            Offer::Discount {
                percent,
                every_payment: self.every_payment,
            }
        } else if self.indefinite {
            Offer::Open
        } else if let Some(until) = &self.until {
            Offer::Until {
                until: until.clone(),
            }
        } else {
            Offer::Days {
                days: self.days.unwrap_or(60),
            }
        }
    }

    fn is_live(&self) -> bool {
        let passed = |at: &Option<String>| {
            at.as_deref()
                .is_some_and(|at| parse_iso(at).is_none_or(|at| at <= now()))
        };
        self.revoked_at.is_none()
            && self.uses < self.max_uses
            && !passed(&self.redeem_by)
            && !passed(&self.until)
    }
}

async fn find(db: impl sqlx::SqliteExecutor<'_>, code: &str) -> Result<Option<CodeRow>, AppError> {
    if !(8..=128).contains(&code.len()) {
        return Ok(None);
    }
    // Οι κωδικοί πριν από το 0020 είχαν πεζά και κεφαλαία, και βρίσκονται όπως γράφτηκαν.
    Ok(
        sqlx::query_as("SELECT * FROM comp_codes WHERE code_hash IN (?1, ?2) LIMIT 1")
            .bind(fingerprint(code))
            .bind(sha256_hex(code))
            .fetch_optional(db)
            .await?,
    )
}

fn invalid_code() -> AppError {
    AppError::bad_request("invalid_code", "Άκυρος ή χρησιμοποιημένος κωδικός.")
}

// ── Διαχειριστής ────────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct NewCode {
    offer: Offer,
    #[serde(default)]
    note: String,
    max_uses: Option<i64>,
    /// Τελευταία μέρα που μπορεί να χρησιμοποιηθεί.
    redeem_by: Option<String>,
}

#[derive(Serialize)]
pub struct CodeView {
    id: String,
    prefix: String,
    offer: Offer,
    note: String,
    redeem_by: Option<String>,
    max_uses: i64,
    uses: i64,
    created_at: String,
    revoked: bool,
    live: bool,
    used_by: Vec<UsedBy>,
}

#[derive(Clone, Serialize, sqlx::FromRow)]
pub struct UsedBy {
    #[serde(skip)]
    code_id: String,
    account_id: String,
    email: String,
    used_at: String,
    spent: bool,
}

impl CodeView {
    fn new(row: CodeRow, used_by: Vec<UsedBy>) -> Self {
        Self {
            offer: row.offer(),
            live: row.is_live(),
            revoked: row.revoked_at.is_some(),
            id: row.id,
            prefix: row.code_prefix,
            note: row.note,
            redeem_by: row.redeem_by,
            max_uses: row.max_uses,
            uses: row.uses,
            created_at: row.created_at,
            used_by,
        }
    }
}

#[derive(Serialize)]
pub struct CreatedCode {
    /// Φαίνεται μόνο τώρα: στη βάση μένει το αποτύπωμά του.
    code: String,
    #[serde(flatten)]
    view: CodeView,
}

/// POST /api/admin/codes
pub async fn create(
    State(state): State<AppState>,
    admin: AdminUser,
    AppJson(body): AppJson<NewCode>,
) -> Result<Json<CreatedCode>, AppError> {
    let offer = body.offer.checked()?;
    let note: String = body.note.trim().chars().take(MAX_NOTE).collect();
    let max_uses = body.max_uses.unwrap_or(1);
    if !(1..=10_000).contains(&max_uses) {
        return Err(AppError::bad_request(
            "invalid_uses",
            "Οι χρήσεις πρέπει να είναι από 1 ως 10000.",
        ));
    }
    let redeem_by = body.redeem_by.as_deref().map(future_day).transpose()?;

    let code = new_code();
    let row = CodeRow {
        id: Uuid::new_v4().to_string(),
        code_prefix: code[..9].to_string(),
        days: match offer {
            Offer::Days { days } => Some(days),
            _ => None,
        },
        indefinite: offer == Offer::Open,
        until: match &offer {
            Offer::Until { until } => Some(until.clone()),
            _ => None,
        },
        percent_off: match offer {
            Offer::Discount { percent, .. } => Some(percent),
            _ => None,
        },
        every_payment: matches!(
            offer,
            Offer::Discount {
                every_payment: true,
                ..
            }
        ),
        note,
        redeem_by,
        max_uses,
        uses: 0,
        created_at: now_iso(),
        revoked_at: None,
    };
    sqlx::query(
        "INSERT INTO comp_codes
             (id, code_hash, code_prefix, days, indefinite, until, percent_off, every_payment,
              note, redeem_by, max_uses, created_by, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
    )
    .bind(&row.id)
    .bind(fingerprint(&code))
    .bind(&row.code_prefix)
    .bind(row.days)
    .bind(row.indefinite)
    .bind(&row.until)
    .bind(row.percent_off)
    .bind(row.every_payment)
    .bind(&row.note)
    .bind(&row.redeem_by)
    .bind(row.max_uses)
    .bind(&admin.0.account_id)
    .bind(&row.created_at)
    .execute(&state.pool)
    .await?;
    Ok(Json(CreatedCode {
        code,
        view: CodeView::new(row, Vec::new()),
    }))
}

/// GET /api/admin/codes — οι νεότεροι πρώτοι, με το ποιος τους χρησιμοποίησε.
pub async fn list(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<Vec<CodeView>>, AppError> {
    let rows: Vec<CodeRow> =
        sqlx::query_as("SELECT * FROM comp_codes ORDER BY created_at DESC LIMIT 200")
            .fetch_all(&state.pool)
            .await?;
    let uses: Vec<UsedBy> = sqlx::query_as(
        "SELECT u.code_id, u.account_id, a.email, u.used_at, u.spent_at IS NOT NULL AS spent
         FROM code_uses u JOIN accounts a ON a.id = u.account_id ORDER BY u.used_at DESC",
    )
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(
        rows.into_iter()
            .map(|row| {
                let used_by = uses
                    .iter()
                    .filter(|u| u.code_id == row.id)
                    .cloned()
                    .collect();
                CodeView::new(row, used_by)
            })
            .collect(),
    ))
}

/// POST /api/admin/codes/{id}/revoke — δεν τον χρησιμοποιεί άλλος, και η έκπτωση που δεν
/// ξοδεύτηκε χάνεται. Όποιος πήρε ήδη δωρεάν πρόσβαση την κρατά· εκείνη τελειώνει από τον
/// χρήστη (`/users/{id}/plan`).
pub async fn revoke(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let done =
        sqlx::query("UPDATE comp_codes SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
            .bind(now_iso())
            .bind(&id)
            .execute(&state.pool)
            .await?;
    if done.rows_affected() == 0 {
        return Err(AppError::not_found());
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Όποιος πήρε τον κωδικό ──────────────────────────────────────────────────

/// GET /api/auth/codes/{code} — τι δίνει, πριν συνδεθεί κανείς.
pub async fn preview(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> Result<Json<Offer>, AppError> {
    match find(&state.pool, code.trim()).await? {
        Some(row) if row.is_live() => Ok(Json(row.offer())),
        _ => Err(invalid_code()),
    }
}

#[derive(Deserialize)]
pub struct RedeemRequest {
    code: String,
}

/// POST /api/auth/redeem_code — ο κωδικός ξοδεύεται μόνο όταν δίνει κάτι.
pub async fn redeem(
    State(state): State<AppState>,
    user: AuthUser,
    AppJson(body): AppJson<RedeemRequest>,
) -> Result<Json<AccountView>, AppError> {
    let account_id = &user.account_id;
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let row = find(&mut *tx, body.code.trim())
        .await?
        .ok_or_else(invalid_code)?;

    let already: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM code_uses WHERE code_id = ? AND account_id = ?)",
    )
    .bind(&row.id)
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await?;
    if already {
        // Δεύτερο πάτημα ή ο ίδιος σύνδεσμος ξανά: τίποτα νέο, και κανένα λάθος.
        tx.rollback().await?;
        return Ok(Json(load_account(&state, account_id).await?));
    }
    if !row.is_live() {
        return Err(invalid_code());
    }

    let holder: Holder = sqlx::query_as(
        "SELECT plan, plan_expires_at, gift_open, gift_until, bonus_days,
                COALESCE(trial_from, created_at) AS trial_from
         FROM accounts WHERE id = ?",
    )
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await?;
    let covered = holder.cover();
    if covered == Cover::Forever {
        return Err(AppError::already_lifetime());
    }
    if subscription_renews(&mut tx, account_id).await? {
        return Err(AppError::subscription_active());
    }

    let given = match row.offer() {
        Offer::Discount { .. } => Cover::Nothing,
        Offer::Open => Cover::Forever,
        Offer::Until { until } => {
            let until = Cover::Until(parse_iso(&until).ok_or_else(invalid_code)?);
            if covered >= until {
                return Err(AppError::conflict(
                    "already_covered",
                    "Έχεις ήδη πρόσβαση για περισσότερο από όσο δίνει αυτός ο κωδικός.",
                ));
            }
            until
        }
        Offer::Days { days }
            if !covered.is_live(now()) && !state.access.plans_from.has_come(now()) =>
        {
            sqlx::query("UPDATE accounts SET bonus_days = bonus_days + ? WHERE id = ?")
                .bind(days)
                .bind(account_id)
                .execute(&mut *tx)
                .await?;
            Cover::Nothing
        }
        Offer::Days { days } => {
            let trial = state
                .access
                .trial_end(&holder.trial_from, holder.bonus_days);
            let from = covered.end().max(trial).filter(|end| *end > now());
            Cover::Until(from.unwrap_or_else(now) + Duration::days(days))
        }
    };
    if given != Cover::Nothing {
        set_gift(&mut tx, account_id, given).await?;
    }

    sqlx::query("INSERT INTO code_uses (code_id, account_id, used_at) VALUES (?, ?, ?)")
        .bind(&row.id)
        .bind(account_id)
        .bind(now_iso())
        .execute(&mut *tx)
        .await?;
    sqlx::query("UPDATE comp_codes SET uses = uses + 1 WHERE id = ?")
        .bind(&row.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(Json(load_account(&state, account_id).await?))
}

#[derive(sqlx::FromRow)]
struct Holder {
    plan: String,
    plan_expires_at: Option<String>,
    gift_open: bool,
    gift_until: Option<String>,
    bonus_days: i64,
    trial_from: String,
}

impl Holder {
    fn cover(&self) -> Cover {
        let paid = Cover::paid(&self.plan, self.plan_expires_at.as_deref());
        paid.max(Cover::gift(self.gift_open, self.gift_until.as_deref()))
    }
}

/// Με συνδρομή που ανανεώνεται, ένα δώρο με λήξη θα έτρεχε ενώ η κάρτα συνεχίζει να χρεώνεται.
pub(crate) async fn subscription_renews(
    db: &mut sqlx::SqliteConnection,
    account_id: &str,
) -> Result<bool, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM billing_subscriptions
                       WHERE account_id = ? AND cancel_at_period_end = 0
                         AND status IN ('active', 'trialing', 'past_due'))",
    )
    .bind(account_id)
    .fetch_one(db)
    .await?)
}

/// Ορίζει το δώρο ενός λογαριασμού. Ό,τι έχει πληρωθεί δεν αλλάζει από εδώ.
pub(crate) async fn set_gift(
    db: &mut sqlx::SqliteConnection,
    account_id: &str,
    gift: Cover,
) -> Result<(), AppError> {
    // Το μήνυμα «τελειώνει σε τρεις μέρες» ξαναφεύγει για τη νέα ημερομηνία.
    sqlx::query(
        "UPDATE accounts SET gift_open = ?, gift_until = ?, trial_notice_at = NULL WHERE id = ?",
    )
    .bind(gift == Cover::Forever)
    .bind(gift.end().map(format_iso))
    .bind(account_id)
    .execute(db)
    .await?;
    Ok(())
}

// ── Έκπτωση ─────────────────────────────────────────────────────────────────

/// Έκπτωση που περιμένει την επόμενη αγορά του λογαριασμού.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct Discount {
    #[serde(skip)]
    pub code_id: String,
    pub percent: i64,
    pub every_payment: bool,
}

pub(crate) async fn waiting_discount(
    pool: &sqlx::SqlitePool,
    account_id: &str,
) -> Result<Option<Discount>, AppError> {
    Ok(sqlx::query_as(
        "SELECT c.id AS code_id, c.percent_off AS percent, c.every_payment
         FROM code_uses u JOIN comp_codes c ON c.id = u.code_id
         WHERE u.account_id = ? AND u.spent_at IS NULL AND c.percent_off IS NOT NULL
           AND c.revoked_at IS NULL
         ORDER BY c.percent_off DESC, c.every_payment DESC LIMIT 1",
    )
    .bind(account_id)
    .fetch_optional(pool)
    .await?)
}

/// Η αγορά ολοκληρώθηκε με αυτή την έκπτωση.
pub(crate) async fn spend_discount(
    pool: &sqlx::SqlitePool,
    code_id: &str,
    account_id: &str,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE code_uses SET spent_at = COALESCE(spent_at, ?) WHERE code_id = ? AND account_id = ?",
    )
    .bind(now_iso())
    .bind(code_id)
    .bind(account_id)
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_code_reads_the_same_however_it_is_typed() {
        let code = "ANB-7K0PX-Q1M9D";
        for typed in ["anb-7k0px-q1m9d", " ANB 7KOPX QIM9D ", "ANB7KOPXQLM9D"] {
            assert_eq!(fingerprint(typed), fingerprint(code), "{typed}");
        }
        assert_ne!(fingerprint("ANB-7K0PX-Q1M9E"), fingerprint(code));
    }

    #[test]
    fn new_codes_are_long_enough_and_never_repeat() {
        let codes: std::collections::HashSet<_> = (0..500).map(|_| new_code()).collect();
        assert_eq!(codes.len(), 500);
        for code in codes {
            assert_eq!(code.len(), 15);
            assert!(code[4..]
                .chars()
                .all(|c| c == '-' || ALPHABET.contains(&(c as u8))));
        }
    }

    #[test]
    fn a_day_ends_on_the_same_date_in_greece() {
        let end = end_of_day("2027-06-30").unwrap();
        for hours in [2, 3] {
            let greek = end.to_offset(time::UtcOffset::from_hms(hours, 0, 0).unwrap());
            assert_eq!(greek.day(), 30);
        }
        assert!(end_of_day("30/6/2027").is_none());
    }

    #[test]
    fn offers_outside_the_limits_are_refused() {
        let discount = |percent| Offer::Discount {
            percent,
            every_payment: false,
        };
        for offer in [
            Offer::Days { days: 0 },
            Offer::Days { days: 4000 },
            Offer::Until {
                until: "2020-01-01".into(),
            },
            Offer::Until {
                until: "αύριο".into(),
            },
            discount(0),
            discount(100),
        ] {
            assert!(offer.clone().checked().is_err(), "{offer:?}");
        }
        assert!(discount(95).checked().is_ok());
        assert!(Offer::Open.checked().is_ok());
    }
}
