//! Εξαψήφιοι κωδικοί στο email: σύνδεση, εγγραφή και αλλαγή διεύθυνσης. Ίδια ροή για
//! νέο και παλιό λογαριασμό, άρα η απάντηση δεν λέει ποτέ αν ένα email υπάρχει.
//!
//! Κωδικός και όχι link: στο iPhone το link ανοίγει στο Safari, που δεν μοιράζεται
//! τίποτα με την εφαρμογή της αρχικής οθόνης.

use axum::extract::State;
use axum::http::HeaderMap;
use axum::Json;
use rand::Rng;
use serde::{Deserialize, Serialize};
use time::Duration;
use uuid::Uuid;

use crate::app::AppState;
use crate::auth::{
    confirm_password, issue_auth_response, load_account, sha256_hex, verified_account, AccountView,
    AuthResponse, AuthUser,
};
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail::{self, CodeFor, Lang};
use crate::util::{constant_time_eq, iso_in, now, now_iso, parse_iso};

const CODE_TTL: Duration = Duration::minutes(10);
const RESEND_AFTER: Duration = Duration::seconds(60);
const MAX_ATTEMPTS: i64 = 5;
const MAX_PER_ADDRESS_PER_DAY: i64 = 12;
/// Κάτω από το ημερήσιο όριο του Gmail (500), για να μην κλειδώσει ο αποστολέας.
const MAX_PER_DAY: i64 = 400;

#[derive(Deserialize)]
pub struct StartRequest {
    email: String,
    #[serde(default)]
    lang: Lang,
}

#[derive(Serialize)]
pub struct StartResponse {
    ok: bool,
    /// Σε πόσα δευτερόλεπτα μπορεί να ζητηθεί νέος κωδικός.
    resend_in: i64,
}

impl StartResponse {
    fn wait(time: Duration) -> Json<Self> {
        Json(Self {
            ok: true,
            resend_in: time.whole_seconds().max(1),
        })
    }
}

pub async fn start(
    State(state): State<AppState>,
    AppJson(body): AppJson<StartRequest>,
) -> Result<Json<StartResponse>, AppError> {
    issue(&state, &body, None).await
}

/// Στέλνει κωδικό στη διεύθυνση. Με `account` είναι για αλλαγή του δικού του email.
async fn issue(
    state: &AppState,
    request: &StartRequest,
    account: Option<&str>,
) -> Result<Json<StartResponse>, AppError> {
    let Some(cfg) = state.email.as_ref() else {
        return Err(AppError::email_unavailable());
    };
    let email = mail::parse_email(&request.email).ok_or_else(AppError::invalid_email)?;

    let pending: Option<String> = sqlx::query_scalar(
        "SELECT created_at FROM email_codes
         WHERE email = ? AND account_id IS ? AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&email)
    .bind(account)
    .fetch_optional(&state.pool)
    .await?;
    if let Some(sent_at) = pending.as_deref().and_then(parse_iso) {
        let wait = RESEND_AFTER - (now() - sent_at);
        if wait.is_positive() {
            return Ok(StartResponse::wait(wait));
        }
    }

    let (today, for_address): (i64, i64) = sqlx::query_as(
        "SELECT COUNT(*), COALESCE(SUM(email = ?), 0) FROM email_codes WHERE created_at >= ?",
    )
    .bind(&email)
    .bind(iso_in(-Duration::days(1)))
    .fetch_one(&state.pool)
    .await?;
    if for_address >= MAX_PER_ADDRESS_PER_DAY || today >= MAX_PER_DAY {
        tracing::warn!(today, for_address, "login code limit reached");
        return Err(AppError::too_many_codes());
    }

    let id = Uuid::new_v4().to_string();
    let code = format!("{:06}", rand::rng().random_range(0..1_000_000));
    sqlx::query(
        "INSERT INTO email_codes (id, email, code_hash, created_at, expires_at, account_id)
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&email)
    .bind(code_hash(&id, &code))
    .bind(now_iso())
    .bind(iso_in(CODE_TTL))
    .bind(account)
    .execute(&state.pool)
    .await?;

    let purpose = match account {
        Some(_) => CodeFor::NewEmail,
        None => CodeFor::SignIn,
    };
    let message = mail::code(&email, &code, purpose, request.lang);
    if let Err(err) = mail::send(state, cfg, message).await {
        // Κωδικός που δεν έφυγε δεν πρέπει να μπλοκάρει την επόμενη προσπάθεια.
        sqlx::query("DELETE FROM email_codes WHERE id = ?")
            .bind(&id)
            .execute(&state.pool)
            .await?;
        return Err(err);
    }
    Ok(StartResponse::wait(RESEND_AFTER))
}

#[derive(Deserialize)]
pub struct VerifyRequest {
    email: String,
    code: String,
}

pub async fn verify(
    State(state): State<AppState>,
    headers: HeaderMap,
    AppJson(body): AppJson<VerifyRequest>,
) -> Result<Json<AuthResponse>, AppError> {
    let email = consume(&state, &body, None).await?;
    let account = verified_account(&state, &email, "email").await?;
    Ok(Json(issue_auth_response(&state, account, &headers).await?))
}

/// Ελέγχει τον κωδικό και τον κάνει άχρηστο. Επιστρέφει τη διεύθυνση που αποδείχθηκε.
async fn consume(
    state: &AppState,
    request: &VerifyRequest,
    account: Option<&str>,
) -> Result<String, AppError> {
    if state.email.is_none() {
        return Err(AppError::email_unavailable());
    }
    let email = mail::parse_email(&request.email).ok_or_else(AppError::invalid_email)?;
    let code: String = request.code.chars().filter(char::is_ascii_digit).collect();
    if code.len() != 6 {
        return Err(AppError::wrong_code());
    }

    // Πρώτα μετράει η προσπάθεια, μετά συγκρίνεται: παράλληλες μαντεψιές δεν
    // ξεφεύγουν από το όριο.
    let candidates: Vec<(String, String)> = sqlx::query_as(
        "UPDATE email_codes SET attempts = attempts + 1
         WHERE email = ? AND account_id IS ? AND consumed_at IS NULL AND expires_at > ?
           AND attempts < ?
         RETURNING id, code_hash",
    )
    .bind(&email)
    .bind(account)
    .bind(now_iso())
    .bind(MAX_ATTEMPTS)
    .fetch_all(&state.pool)
    .await?;
    if candidates.is_empty() {
        return Err(AppError::bad_request(
            "expired_code",
            "Ο κωδικός δεν ισχύει πια. Ζήτησε νέο.",
        ));
    }
    let matches = candidates
        .iter()
        .any(|(id, hash)| constant_time_eq(code_hash(id, &code).as_bytes(), hash.as_bytes()));
    if !matches {
        return Err(AppError::wrong_code());
    }

    let consumed = sqlx::query(
        "UPDATE email_codes SET consumed_at = ?
         WHERE email = ? AND account_id IS ? AND consumed_at IS NULL",
    )
    .bind(now_iso())
    .bind(&email)
    .bind(account)
    .execute(&state.pool)
    .await?;
    if consumed.rows_affected() == 0 {
        return Err(AppError::wrong_code());
    }
    Ok(email)
}

// ── Αλλαγή email ────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct ChangeStartRequest {
    #[serde(flatten)]
    to: StartRequest,
    /// Χρειάζεται μόνο αν ο λογαριασμός έχει κωδικό.
    #[serde(default)]
    password: String,
}

/// Το αν η διεύθυνση έχει ήδη λογαριασμό το μαθαίνει μόνο όποιος αποδείξει ότι είναι
/// δική του, στο `change_verify`.
pub async fn change_start(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<ChangeStartRequest>,
) -> Result<Json<StartResponse>, AppError> {
    confirm_password(&state, &auth.account_id, &body.password).await?;
    issue(&state, &body.to, Some(&auth.account_id)).await
}

pub async fn change_verify(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<VerifyRequest>,
) -> Result<Json<AccountView>, AppError> {
    let email = consume(&state, &body, Some(&auth.account_id)).await?;

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let (old, lang): (String, Option<String>) =
        sqlx::query_as("SELECT email, lang FROM accounts WHERE id = ?")
            .bind(&auth.account_id)
            .fetch_one(&mut *tx)
            .await?;
    sqlx::query("UPDATE accounts SET email = ?, email_verified_at = ? WHERE id = ?")
        .bind(&email)
        .bind(now_iso())
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await
        .map_err(|error| match &error {
            sqlx::Error::Database(db) if db.is_unique_violation() => {
                AppError::conflict("email_taken", "Υπάρχει ήδη λογαριασμός με αυτό το email.")
            }
            _ => error.into(),
        })?;
    tx.commit().await?;

    if let Some(cfg) = state.email.as_ref().filter(|_| old != email) {
        let notice = mail::email_changed(&old, Lang::stored(lang.as_deref()));
        if let Err(err) = mail::send(&state, cfg, notice).await {
            tracing::warn!(?err, "could not tell the old address about the change");
        }
    }
    Ok(Json(load_account(&state, &auth.account_id).await?))
}

fn code_hash(id: &str, code: &str) -> String {
    sha256_hex(&format!("{id}:{code}"))
}
