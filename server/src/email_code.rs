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
use crate::attempts;
use crate::auth::{
    forget_other_keys, issue_auth_response, load_account, prove, sha256_hex, verified_account,
    AccountView, AuthResponse, AuthUser, Proof,
};
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail::{self, CodeFor, Lang};
use crate::network::Network;
use crate::trial;
use crate::util::{constant_time_eq, iso_in, now, now_iso, parse_iso};

const CODE_TTL: Duration = Duration::minutes(10);
const RESEND_AFTER: Duration = Duration::seconds(60);
const MAX_ATTEMPTS: i64 = 5;
const MAX_PER_NETWORK_PER_DAY: i64 = 12;
/// Ένα IPv6 /48 έχει 65.536 δίκτυα και το παίρνει κανείς δωρεάν: μετριέται και ολόκληρο.
const MAX_PER_PROVIDER_PER_HOUR: i64 = 40;

#[derive(Deserialize)]
pub struct StartRequest {
    email: String,
    #[serde(default)]
    lang: Lang,
}

#[derive(Serialize)]
pub struct StartResponse {
    /// Συνοδεύει τον κωδικό στον έλεγχο: δοκιμάζει μόνο η συσκευή που τον ζήτησε, αλλιώς
    /// ένας ξένος θα έκαιγε τις προσπάθειες του κατόχου.
    request_id: String,
    /// Σε πόσα δευτερόλεπτα μπορεί να ζητηθεί νέος κωδικός.
    resend_in: i64,
}

pub async fn start(
    State(state): State<AppState>,
    network: Network,
    AppJson(body): AppJson<StartRequest>,
) -> Result<Json<StartResponse>, AppError> {
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    issue(&state, &network, CodeFor::SignIn, &email, None, body.lang).await
}

/// Στέλνει κωδικό στη διεύθυνση. Με `account`, ισχύει μόνο για εκείνον τον λογαριασμό.
async fn issue(
    state: &AppState,
    network: &Network,
    purpose: CodeFor,
    email: &str,
    account: Option<&str>,
    lang: Lang,
) -> Result<Json<StartResponse>, AppError> {
    let Some(cfg) = state.email.as_ref() else {
        return Err(AppError::email_unavailable());
    };

    // Έλεγχος και εγγραφή μαζί: αλλιώς εκατό αιτήματα την ίδια στιγμή έστελναν εκατό
    // κωδικούς στην ίδια διεύθυνση.
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let pending: Option<(String, String)> = sqlx::query_as(
        "SELECT id, created_at FROM email_codes
         WHERE email = ? AND purpose = ? AND account_id IS ? AND network = ?
           AND consumed_at IS NULL
         ORDER BY created_at DESC LIMIT 1",
    )
    .bind(email)
    .bind(purpose.as_str())
    .bind(account)
    .bind(&network.home)
    .fetch_optional(&mut *tx)
    .await?;
    if let Some((id, sent_at)) = pending {
        let wait = parse_iso(&sent_at).map(|sent_at| RESEND_AFTER - (now() - sent_at));
        if let Some(wait) = wait.filter(|wait| wait.is_positive()) {
            return Ok(Json(StartResponse {
                request_id: id,
                resend_in: wait.whole_seconds().max(1),
            }));
        }
    }

    let (from_network, from_provider): (i64, i64) = sqlx::query_as(
        "SELECT COALESCE(SUM(email = ?1 AND purpose = ?2 AND network = ?3), 0),
                COALESCE(SUM(provider = ?4 AND created_at > ?5), 0)
         FROM email_codes WHERE created_at > ?6",
    )
    .bind(email)
    .bind(purpose.as_str())
    .bind(&network.home)
    .bind(&network.provider)
    .bind(iso_in(-Duration::hours(1)))
    .bind(iso_in(-Duration::days(1)))
    .fetch_one(&mut *tx)
    .await?;
    if from_network >= MAX_PER_NETWORK_PER_DAY || from_provider >= MAX_PER_PROVIDER_PER_HOUR {
        tracing::warn!(from_network, from_provider, "code limit reached");
        return Err(AppError::too_many_codes());
    }

    let id = Uuid::new_v4().to_string();
    let code = format!("{:06}", rand::rng().random_range(0..1_000_000));
    sqlx::query(
        "INSERT INTO email_codes
             (id, email, code_hash, created_at, expires_at, account_id, purpose, network, provider)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(email)
    .bind(code_hash(&id, &code))
    .bind(now_iso())
    .bind(iso_in(CODE_TTL))
    .bind(account)
    .bind(purpose.as_str())
    .bind(&network.home)
    .bind(&network.provider)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    if let Err(err) = mail::send(state, cfg, mail::code(email, &code, purpose, lang)).await {
        // Κωδικός που δεν έφυγε δεν πρέπει να μπλοκάρει την επόμενη προσπάθεια.
        sqlx::query("DELETE FROM email_codes WHERE id = ?")
            .bind(&id)
            .execute(&state.pool)
            .await?;
        return Err(err);
    }
    Ok(Json(StartResponse {
        request_id: id,
        resend_in: RESEND_AFTER.whole_seconds(),
    }))
}

#[derive(Deserialize)]
pub struct VerifyRequest {
    email: String,
    code: String,
    request_id: String,
}

pub async fn verify(
    State(state): State<AppState>,
    headers: HeaderMap,
    AppJson(body): AppJson<VerifyRequest>,
) -> Result<Json<AuthResponse>, AppError> {
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    consume(
        &state,
        CodeFor::SignIn,
        &email,
        None,
        &body.request_id,
        &body.code,
    )
    .await?;
    attempts::forgive(&state, &email).await?;
    let account = verified_account(&state, &email, "email", None).await?;
    Ok(Json(issue_auth_response(&state, account, &headers).await?))
}

/// Ελέγχει τον κωδικό και τον κάνει άχρηστο.
pub(crate) async fn consume(
    state: &AppState,
    purpose: CodeFor,
    email: &str,
    account: Option<&str>,
    request_id: &str,
    code: &str,
) -> Result<(), AppError> {
    if state.email.is_none() {
        return Err(AppError::email_unavailable());
    }
    let code: String = code.chars().filter(char::is_ascii_digit).collect();
    if code.len() != 6 {
        return Err(AppError::wrong_code());
    }

    // Πρώτα μετράει η προσπάθεια, μετά συγκρίνεται: παράλληλες μαντεψιές δεν ξεφεύγουν από
    // το όριο. Μετρούν όλοι οι κωδικοί που ζήτησε το ίδιο δίκτυο, ώστε όποιος ζήτησε δύο
    // φορές να μπορεί να γράψει και τον πρώτο.
    let candidates: Vec<(String, String)> = sqlx::query_as(
        "UPDATE email_codes SET attempts = attempts + 1
         WHERE email = ?1 AND purpose = ?2 AND account_id IS ?3
           AND network = (SELECT network FROM email_codes
                           WHERE id = ?4 AND email = ?1 AND purpose = ?2 AND account_id IS ?3)
           AND consumed_at IS NULL AND expires_at > ?5 AND attempts < ?6
         RETURNING id, code_hash",
    )
    .bind(email)
    .bind(purpose.as_str())
    .bind(account)
    .bind(request_id)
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
         WHERE email = ? AND purpose = ? AND account_id IS ? AND consumed_at IS NULL",
    )
    .bind(now_iso())
    .bind(email)
    .bind(purpose.as_str())
    .bind(account)
    .execute(&state.pool)
    .await?;
    if consumed.rows_affected() == 0 {
        return Err(AppError::wrong_code());
    }
    Ok(())
}

/// POST /api/auth/confirm/start — κωδικός στο τωρινό email, για όποιον δεν έχει κωδικό
/// πρόσβασης ή τον ξέχασε (βλ. `auth::prove`).
pub async fn confirm_start(
    State(state): State<AppState>,
    network: Network,
    auth: AuthUser,
) -> Result<Json<StartResponse>, AppError> {
    let (email, lang): (String, Option<String>) =
        sqlx::query_as("SELECT email, lang FROM accounts WHERE id = ?")
            .bind(&auth.account_id)
            .fetch_one(&state.pool)
            .await?;
    let lang = Lang::stored(lang.as_deref());
    issue(
        &state,
        &network,
        CodeFor::Confirm,
        &email,
        Some(&auth.account_id),
        lang,
    )
    .await
}

// ── Αλλαγή email ────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct ChangeStartRequest {
    #[serde(flatten)]
    to: StartRequest,
    #[serde(default)]
    proof: Proof,
}

/// Το αν η διεύθυνση έχει ήδη λογαριασμό το μαθαίνει μόνο όποιος αποδείξει ότι είναι
/// δική του, στο `change_verify`.
pub async fn change_start(
    State(state): State<AppState>,
    network: Network,
    auth: AuthUser,
    AppJson(body): AppJson<ChangeStartRequest>,
) -> Result<Json<StartResponse>, AppError> {
    let email = mail::parse_email(&body.to.email).ok_or_else(AppError::invalid_email)?;
    prove(&state, &auth, &body.proof).await?;
    let account = Some(auth.account_id.as_str());
    issue(
        &state,
        &network,
        CodeFor::NewEmail,
        &email,
        account,
        body.to.lang,
    )
    .await
}

pub async fn change_verify(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<VerifyRequest>,
) -> Result<Json<AccountView>, AppError> {
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    let account = Some(auth.account_id.as_str());
    consume(
        &state,
        CodeFor::NewEmail,
        &email,
        account,
        &body.request_id,
        &body.code,
    )
    .await?;
    change_email(&state, &auth.account_id, &email, Some(&auth.token_hash)).await?;
    Ok(Json(load_account(&state, &auth.account_id).await?))
}

/// Αλλάζει το email και το λέει στο παλιό. Ό,τι είχε σταλεί εκεί, και οι άλλες συσκευές,
/// παύουν να ανοίγουν τον λογαριασμό.
pub(crate) async fn change_email(
    state: &AppState,
    account_id: &str,
    email: &str,
    keep_session: Option<&str>,
) -> Result<(), AppError> {
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let (old, lang, trial_from): (String, Option<String>, String) = sqlx::query_as(
        "SELECT email, lang, COALESCE(trial_from, created_at) FROM accounts WHERE id = ?",
    )
    .bind(account_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(AppError::not_found)?;
    let earlier = trial::begin(state, &mut tx, email, &trial_from).await?;
    sqlx::query(
        "UPDATE accounts SET email = ?, email_verified_at = ?, trial_from = COALESCE(?, trial_from)
         WHERE id = ?",
    )
    .bind(email)
    .bind(now_iso())
    .bind(earlier)
    .bind(account_id)
    .execute(&mut *tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            AppError::conflict("email_taken", "Υπάρχει ήδη λογαριασμός με αυτό το email.")
        }
        _ => error.into(),
    })?;
    forget_other_keys(&mut tx, account_id, keep_session).await?;
    tx.commit().await?;

    if let Some(cfg) = state.email.as_ref().filter(|_| old != email) {
        let notice = mail::email_changed(&old, Lang::stored(lang.as_deref()));
        if let Err(err) = mail::send(state, cfg, notice).await {
            tracing::warn!(?err, "could not tell the old address about the change");
        }
    }
    Ok(())
}

fn code_hash(id: &str, code: &str) -> String {
    sha256_hex(&format!("{id}:{code}"))
}
