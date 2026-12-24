//! Μία δοκιμή ανά άνθρωπο. Όποιος έσβηνε τον λογαριασμό του και ξαναγραφόταν έπαιρνε
//! νέες δωρεάν μέρες, όσες φορές ήθελε. Θυμόμαστε πότε άρχισε η πρώτη, με το αποτύπωμα του
//! email στη θέση του.

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use sqlx::SqliteConnection;
use time::Duration;

use crate::app::AppState;
use crate::util::{iso_in, parse_iso};

/// Πόσο το θυμόμαστε αφού σβηστεί ο λογαριασμός· το γράφει και η πολιτική απορρήτου.
const REMEMBERED: Duration = Duration::days(365);

/// Η ίδια θυρίδα, όπως κι αν γραφτεί: `maria+gym@` και, στο Gmail, `m.aria@`.
fn mailbox(email: &str) -> String {
    let Some((name, domain)) = email.rsplit_once('@') else {
        return email.to_string();
    };
    let name = name.split('+').next().unwrap_or_default();
    match domain {
        "gmail.com" | "googlemail.com" => format!("{}@gmail.com", name.replace('.', "")),
        _ => format!("{name}@{domain}"),
    }
}

fn key(state: &AppState, email: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(state.trial_key.as_bytes())
        .expect("το HMAC δέχεται κλειδί κάθε μήκους");
    mac.update(mailbox(email).as_bytes());
    let digest = mac.finalize().into_bytes();
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Σημειώνει ότι αυτό το email χρησιμοποιεί δοκιμή που άρχισε τότε. Γυρίζει τη νωρίτερη
/// αρχή που ξέρουμε, αν ήταν άλλη.
pub(crate) async fn begin(
    state: &AppState,
    tx: &mut SqliteConnection,
    email: &str,
    started_at: &str,
) -> Result<Option<String>, sqlx::Error> {
    let known: String = sqlx::query_scalar(
        "INSERT INTO trial_starts (email_key, started_at) VALUES (?, ?)
         ON CONFLICT(email_key) DO UPDATE SET forget_after = NULL
         RETURNING started_at",
    )
    .bind(key(state, email))
    .bind(started_at)
    .fetch_one(tx)
    .await?;
    Ok((parse_iso(&known) < parse_iso(started_at)).then_some(known))
}

pub(crate) async fn account_deleted(
    state: &AppState,
    tx: &mut SqliteConnection,
    email: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("UPDATE trial_starts SET forget_after = ? WHERE email_key = ?")
        .bind(iso_in(REMEMBERED))
        .bind(key(state, email))
        .execute(tx)
        .await?;
    Ok(())
}

/// Οι λογαριασμοί που υπήρχαν πριν αρχίσουμε να το θυμόμαστε.
pub(crate) async fn remember_existing(state: &AppState) -> Result<(), sqlx::Error> {
    let accounts: Vec<(String, String)> =
        sqlx::query_as("SELECT email, COALESCE(trial_from, created_at) FROM accounts")
            .fetch_all(&state.pool)
            .await?;
    let mut tx = state.pool.begin().await?;
    for (email, started_at) in accounts {
        begin(state, &mut tx, &email, &started_at).await?;
    }
    tx.commit().await
}

#[cfg(test)]
mod tests {
    use super::mailbox;

    #[test]
    fn one_mailbox_however_it_is_written() {
        for same in [
            "maria.p@gmail.com",
            "mariap+gym@gmail.com",
            "m.a.r.i.a.p@googlemail.com",
        ] {
            assert_eq!(mailbox(same), "mariap@gmail.com");
        }
        assert_eq!(mailbox("maria.p+gym@example.com"), "maria.p@example.com");
        assert_ne!(
            mailbox("maria.p@example.com"),
            mailbox("mariap@example.com")
        );
    }
}
