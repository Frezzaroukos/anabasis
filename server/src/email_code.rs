//! Σύνδεση και εγγραφή με εξαψήφιο κωδικό στο email. Ίδια ροή για νέο και παλιό
//! λογαριασμό, άρα η απάντηση δεν λέει ποτέ αν ένα email υπάρχει.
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
use crate::auth::{issue_auth_response, sha256_hex, verified_account, AuthResponse};
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail::{self, Lang};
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

pub async fn start(
    State(state): State<AppState>,
    AppJson(body): AppJson<StartRequest>,
) -> Result<Json<StartResponse>, AppError> {
    let Some(cfg) = state.email.as_ref() else {
        return Err(AppError::email_unavailable());
    };
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;

    sqlx::query("DELETE FROM email_codes WHERE created_at < ?")
        .bind(iso_in(-Duration::days(1)))
        .execute(&state.pool)
        .await?;

    let pending: Option<String> = sqlx::query_scalar(
        "SELECT created_at FROM email_codes
         WHERE email = ? AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;
    if let Some(sent_at) = pending.as_deref().and_then(parse_iso) {
        let wait = RESEND_AFTER - (now() - sent_at);
        if wait.is_positive() {
            return Ok(Json(StartResponse {
                ok: true,
                resend_in: wait.whole_seconds().max(1),
            }));
        }
    }

    let (today, for_address): (i64, i64) =
        sqlx::query_as("SELECT COUNT(*), COALESCE(SUM(email = ?), 0) FROM email_codes")
            .bind(&email)
            .fetch_one(&state.pool)
            .await?;
    if for_address >= MAX_PER_ADDRESS_PER_DAY || today >= MAX_PER_DAY {
        tracing::warn!(today, for_address, "login code limit reached");
        return Err(AppError::too_many_codes());
    }

    let id = Uuid::new_v4().to_string();
    let code = format!("{:06}", rand::rng().random_range(0..1_000_000));
    sqlx::query(
        "INSERT INTO email_codes (id, email, code_hash, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&email)
    .bind(code_hash(&id, &code))
    .bind(now_iso())
    .bind(iso_in(CODE_TTL))
    .execute(&state.pool)
    .await?;

    if let Err(err) = mail::send(&state, cfg, mail::login_code(&email, &code, body.lang)).await {
        // Κωδικός που δεν έφυγε δεν πρέπει να μπλοκάρει την επόμενη προσπάθεια.
        sqlx::query("DELETE FROM email_codes WHERE id = ?")
            .bind(&id)
            .execute(&state.pool)
            .await?;
        return Err(err);
    }

    Ok(Json(StartResponse {
        ok: true,
        resend_in: RESEND_AFTER.whole_seconds(),
    }))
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
    if state.email.is_none() {
        return Err(AppError::email_unavailable());
    }
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    let code: String = body.code.chars().filter(char::is_ascii_digit).collect();
    if code.len() != 6 {
        return Err(AppError::wrong_code());
    }

    // Πρώτα μετράει η προσπάθεια, μετά συγκρίνεται: παράλληλες μαντεψιές δεν
    // ξεφεύγουν από το όριο.
    let candidates: Vec<(String, String)> = sqlx::query_as(
        "UPDATE email_codes SET attempts = attempts + 1
         WHERE email = ? AND consumed_at IS NULL AND expires_at > ? AND attempts < ?
         RETURNING id, code_hash",
    )
    .bind(&email)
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
        "UPDATE email_codes SET consumed_at = ? WHERE email = ? AND consumed_at IS NULL",
    )
    .bind(now_iso())
    .bind(&email)
    .execute(&state.pool)
    .await?;
    if consumed.rows_affected() == 0 {
        return Err(AppError::wrong_code());
    }

    let account = verified_account(&state, &email, "email").await?;
    Ok(Json(issue_auth_response(&state, account, &headers).await?))
}

fn code_hash(id: &str, code: &str) -> String {
    sha256_hex(&format!("{id}:{code}"))
}
