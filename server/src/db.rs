use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::SqlitePool;

use crate::util::{iso_in, now_iso};

/// Ανοίγει (δημιουργώντας αν χρειάζεται) το SQLite DB και τρέχει τα migrations.
///
/// Τα `journal_mode`/`busy_timeout` περνάνε μέσω `SqliteConnectOptions` ώστε να
/// εφαρμόζονται σε ΚΑΘΕ connection του pool (per-connection pragmas στο SQLite).
pub async fn connect(db_path: &Path) -> Result<SqlitePool, sqlx::Error> {
    if let Some(parent) = db_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let options = SqliteConnectOptions::new()
        .filename(db_path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5))
        .foreign_keys(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await?;

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .map_err(|e| sqlx::Error::Configuration(e.into()))?;

    Ok(pool)
}

/// Μια τυχαία τιμή που φτιάχνεται μία φορά ανά βάση — INSERT OR IGNORE + SELECT ώστε
/// δύο ταυτόχρονα starts να καταλήγουν πάντα στην ίδια.
pub async fn get_or_create(pool: &SqlitePool, key: &str) -> Result<String, sqlx::Error> {
    sqlx::query("INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)")
        .bind(key)
        .bind(uuid::Uuid::new_v4().to_string())
        .execute(pool)
        .await?;
    sqlx::query_scalar("SELECT value FROM meta WHERE key = ?")
        .bind(key)
        .fetch_one(pool)
        .await
}

/// Σβήνει ό,τι έχει λήξει. Τρέχει κάθε ώρα από το `main`· κανένα αίτημα δεν βασίζεται
/// σε αυτό, γιατί όλα ελέγχουν μόνα τους τη λήξη.
pub async fn forget_expired(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    // Αυτά μένουν μία μέρα: με αυτά μετράμε τα ημερήσια όρια.
    for daily in [
        "DELETE FROM email_codes WHERE created_at < ?",
        "DELETE FROM sent_mail WHERE created_at < ?",
        "DELETE FROM login_failures WHERE last_at < ?",
    ] {
        sqlx::query(daily)
            .bind(iso_in(-time::Duration::days(1)))
            .execute(pool)
            .await?;
    }
    // Το Stripe δεν ξαναστέλνει ούτε δείχνει γεγονότα πιο παλιά από 30 μέρες.
    sqlx::query("DELETE FROM stripe_events WHERE handled_at < ?")
        .bind(iso_in(-time::Duration::days(45)))
        .execute(pool)
        .await?;
    for expired in [
        "DELETE FROM password_reset_tokens WHERE expires_at <= ?",
        "DELETE FROM oauth_states WHERE expires_at <= ?",
        "DELETE FROM oauth_exchanges WHERE expires_at <= ?",
        "DELETE FROM sessions WHERE expires_at <= ?",
        "DELETE FROM trial_starts WHERE forget_after <= ?",
    ] {
        sqlx::query(expired).bind(now_iso()).execute(pool).await?;
    }
    Ok(())
}
