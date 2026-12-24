//! Τρεις μέρες πριν τελειώσει η δωρεάν πρόσβαση γράφουμε, μία φορά, σε όποιον δεν έχει
//! πακέτο: στο τέλος της δοκιμής ή του δώρου. Τρέχει κάθε ώρα από το `main`.

use time::Duration;

use crate::app::AppState;
use crate::error::AppError;
use crate::mail::{self, Lang};
use crate::util::{now, now_iso, parse_iso};

const NOTICE_BEFORE: Duration = Duration::days(3);
/// Σε μικρότερη δοκιμή το μήνυμα θα έφτανε σχεδόν μαζί με το καλωσόρισμα.
const MIN_TRIAL_DAYS: i64 = 7;

#[derive(sqlx::FromRow)]
struct Candidate {
    id: String,
    email: String,
    lang: Option<String>,
    created_at: String,
    bonus_days: i64,
    plan: String,
    plan_expires_at: Option<String>,
}

/// Πόσα μηνύματα έφυγαν.
pub async fn send_due(state: &AppState) -> Result<usize, AppError> {
    let policy = &state.access;
    let Some(cfg) = state.email.as_ref().filter(|_| policy.require_plan) else {
        return Ok(0);
    };

    let candidates: Vec<Candidate> = sqlx::query_as(
        "SELECT id, email, lang, created_at, bonus_days, plan, plan_expires_at FROM accounts
         WHERE trial_notice_at IS NULL AND role != 'admin' AND disabled = 0
           AND email_verified_at IS NOT NULL
           AND (plan = 'free' OR (plan_source = 'admin' AND plan_expires_at IS NOT NULL))",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut sent = 0;
    for account in candidates {
        let trial = policy
            .trial_end(&account.created_at, account.bonus_days)
            .filter(|_| policy.trial_days + account.bonus_days >= MIN_TRIAL_DAYS);
        let gift = account
            .plan_expires_at
            .as_deref()
            .filter(|_| account.plan == "pro")
            .and_then(parse_iso);
        let Some(end) = gift.max(trial).filter(|end| {
            let left = *end - now();
            // Πριν ανοίξουν οι συνδρομές δεν τελειώνει τίποτα.
            left.is_positive() && left <= NOTICE_BEFORE && policy.plans_from.has_come(*end)
        }) else {
            continue;
        };
        // Πρώτα σημειώνεται: αν πέσει ο server στη μέση, δεν φεύγει δεύτερο.
        mark(state, &account.id, Some(now_iso())).await?;
        let notice = mail::trial_ending(
            cfg,
            &account.email,
            end,
            Lang::stored(account.lang.as_deref()),
        );
        match mail::send(state, cfg, notice).await {
            Ok(()) => sent += 1,
            Err(err) => {
                tracing::warn!(?err, "trial notice not delivered, will retry");
                mark(state, &account.id, None).await?;
            }
        }
    }
    Ok(sent)
}

async fn mark(state: &AppState, account_id: &str, at: Option<String>) -> Result<(), AppError> {
    sqlx::query("UPDATE accounts SET trial_notice_at = ? WHERE id = ?")
        .bind(at)
        .bind(account_id)
        .execute(&state.pool)
        .await?;
    Ok(())
}
