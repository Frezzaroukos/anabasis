//! Τρεις μέρες πριν τελειώσουν οι δωρεάν μέρες γράφουμε, μία φορά, σε όποιον δεν έχει
//! πακέτο. Τρέχει κάθε ώρα από το `main`.

use time::Duration;

use crate::access::PlansFrom;
use crate::app::AppState;
use crate::error::AppError;
use crate::mail::{self, Lang};
use crate::util::{now, now_iso};

const NOTICE_BEFORE: Duration = Duration::days(3);
/// Σε μικρότερη δοκιμή το μήνυμα θα έφτανε σχεδόν μαζί με το καλωσόρισμα.
const MIN_TRIAL_DAYS: i64 = 7;

/// Πόσα μηνύματα έφυγαν.
pub async fn send_due(state: &AppState) -> Result<usize, AppError> {
    let policy = &state.access;
    let Some(cfg) = state.email.as_ref() else {
        return Ok(0);
    };
    if !policy.require_plan
        || policy.trial_days < MIN_TRIAL_DAYS
        || policy.plans_from == PlansFrom::Later
    {
        return Ok(0);
    }

    let candidates: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT id, email, created_at, lang FROM accounts
         WHERE trial_notice_at IS NULL AND plan = 'free' AND role != 'admin' AND disabled = 0
           AND email_verified_at IS NOT NULL",
    )
    .fetch_all(&state.pool)
    .await?;

    let mut sent = 0;
    for (id, email, created_at, lang) in candidates {
        let left = policy.trial_end(&created_at).map(|end| (end, end - now()));
        let Some((end, _)) = left.filter(|(_, left)| left.is_positive() && *left <= NOTICE_BEFORE)
        else {
            continue;
        };
        // Πρώτα σημειώνεται: αν πέσει ο server στη μέση, δεν φεύγει δεύτερο.
        mark(state, &id, Some(now_iso())).await?;
        let notice = mail::trial_ending(cfg, &email, end, Lang::stored(lang.as_deref()));
        match mail::send(state, cfg, notice).await {
            Ok(()) => sent += 1,
            Err(err) => {
                tracing::warn!(?err, "trial notice not delivered, will retry");
                mark(state, &id, None).await?;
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
