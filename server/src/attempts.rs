//! Λάθος κωδικοί. Μετριούνται ανά email και δίκτυο, άσχετα αν το email έχει λογαριασμό:
//! ένας ξένος κλειδώνει μόνο τον εαυτό του, και η απάντηση δεν λέει ποιος υπάρχει.

use time::Duration;

use crate::app::AppState;
use crate::error::AppError;
use crate::util::{iso_in, now, now_iso, parse_iso};

const FREE_TRIES: i64 = 5;
const LONGEST_LOCK_MINUTES: i64 = 60;
/// Από πολλά δίκτυα μαζί: από εδώ και πέρα μπαίνει κανείς με κωδικό στο email ή Google.
const MAX_PER_DAY: i64 = 50;

/// `Err(locked)` όσο κρατά το κλείδωμα. Ελέγχεται πριν από τον κωδικό: αν απαντούσαμε
/// διαφορετικά στον σωστό, το κλείδωμα θα έλεγε σε όποιον δοκιμάζει πότε τον βρήκε.
pub(crate) async fn check(state: &AppState, who: &str, network: &str) -> Result<(), AppError> {
    let (today, locked_until): (i64, Option<String>) = sqlx::query_as(
        "SELECT COALESCE(SUM(failures), 0), MAX(CASE WHEN network = ?2 THEN locked_until END)
         FROM login_failures WHERE who = ?1 AND last_at > ?3",
    )
    .bind(who)
    .bind(network)
    .bind(iso_in(-Duration::days(1)))
    .fetch_one(&state.pool)
    .await?;
    let locked = locked_until
        .as_deref()
        .and_then(parse_iso)
        .is_some_and(|until| until > now());
    if locked || today >= MAX_PER_DAY {
        return Err(AppError::locked(
            "Πολλές λάθος προσπάθειες. Δοκίμασε αργότερα ή μπες με κωδικό στο email.",
        ));
    }
    Ok(())
}

pub(crate) async fn failed(state: &AppState, who: &str, network: &str) -> Result<(), AppError> {
    // Η πρόσθεση γίνεται στη βάση: παράλληλες προσπάθειες δεν μετρούν ως μία.
    let failures: i64 = sqlx::query_scalar(
        "INSERT INTO login_failures (who, network, failures, last_at) VALUES (?1, ?2, 1, ?3)
         ON CONFLICT(who, network) DO UPDATE SET
           failures = CASE WHEN last_at > ?4 THEN failures + 1 ELSE 1 END, last_at = ?3
         RETURNING failures",
    )
    .bind(who)
    .bind(network)
    .bind(now_iso())
    .bind(iso_in(-Duration::days(1)))
    .fetch_one(&state.pool)
    .await?;
    if failures >= FREE_TRIES {
        let doublings = (failures - FREE_TRIES).min(10) as u32;
        let minutes = 2i64.pow(doublings).min(LONGEST_LOCK_MINUTES);
        sqlx::query("UPDATE login_failures SET locked_until = ? WHERE who = ? AND network = ?")
            .bind(iso_in(Duration::minutes(minutes)))
            .bind(who)
            .bind(network)
            .execute(&state.pool)
            .await?;
        tracing::warn!(
            failures,
            minutes,
            "sign-in locked after repeated wrong passwords"
        );
    }
    Ok(())
}

/// Απέδειξε ποιος είναι: οι παλιές λάθος προσπάθειες δεν μετρούν πια.
pub(crate) async fn forgive(state: &AppState, who: &str) -> Result<(), AppError> {
    sqlx::query("DELETE FROM login_failures WHERE who = ?")
        .bind(who)
        .execute(&state.pool)
        .await?;
    Ok(())
}
