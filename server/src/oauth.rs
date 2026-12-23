//! "Sign in with Google" — ανενεργό μέχρι να οριστούν τα ANABASIS_GOOGLE_CLIENT_ID
//! και SECRET (app::GoogleOAuthConfig). Ροή:
//!
//! 1. `/start` → Google, με state μίας χρήσης δεμένο σε cookie αυτού του browser.
//! 2. `/callback` → διαβάζει το επιβεβαιωμένο email από το userinfo endpoint και
//!    επιστρέφει ΠΑΝΤΑ στην εφαρμογή (`/login`), ποτέ με σκέτο JSON στην οθόνη.
//! 3. `/exchange` → η εφαρμογή παίρνει το session με cookie μίας χρήσης, ώστε το
//!    token των 90 ημερών να μην περνά από URL και ιστορικό.

use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use time::Duration as TimeDuration;

use crate::app::{AppState, GoogleOAuthConfig};
use crate::auth::{
    generate_token, issue_auth_response, password_signup_enabled, sha256_hex, verified_account,
    SignedIn,
};
use crate::error::AppError;
use crate::mail::parse_email;
use crate::util::{constant_time_eq, iso_in, now, now_iso, parse_iso};

const STATE_LIFETIME: TimeDuration = TimeDuration::minutes(10);
const STATE_COOKIE: &str = "anabasis_oauth_state";
const STATE_COOKIE_PATH: &str = "/api/auth/oauth/google";
const EXCHANGE_LIFETIME: TimeDuration = TimeDuration::minutes(2);
const EXCHANGE_COOKIE: &str = "anabasis_oauth_exchange";
const EXCHANGE_COOKIE_PATH: &str = "/api/auth/oauth/exchange";

/// Ποιοι τρόποι σύνδεσης υπάρχουν σε αυτόν τον server.
pub async fn providers(State(state): State<AppState>) -> impl IntoResponse {
    Json(serde_json::json!({
        "google": state.google_oauth.is_some(),
        "email_code": state.email.is_some(),
        "password_signup": password_signup_enabled(&state),
    }))
}

pub async fn google_start(State(state): State<AppState>) -> Result<Response, AppError> {
    let Some(cfg) = state.google_oauth.as_ref() else {
        return Err(AppError::oauth_disabled());
    };

    // Ευκαιριακό cleanup — best-effort, ίδιο πνεύμα με το session touch στο auth.rs.
    let _ = sqlx::query("DELETE FROM oauth_states WHERE expires_at <= ?")
        .bind(now_iso())
        .execute(&state.pool)
        .await;

    let state_token = generate_token();
    sqlx::query("INSERT INTO oauth_states (state, created_at, expires_at) VALUES (?, ?, ?)")
        .bind(&state_token)
        .bind(now_iso())
        .bind(iso_in(STATE_LIFETIME))
        .execute(&state.pool)
        .await?;

    let auth_url = google_auth_url(cfg, &state_token)?;
    redirect(
        auth_url.as_str(),
        &[cookie(
            STATE_COOKIE,
            &state_token,
            STATE_COOKIE_PATH,
            STATE_LIFETIME,
            "Lax",
        )],
    )
}

#[derive(Deserialize)]
pub struct GoogleCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub async fn google_callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<GoogleCallbackQuery>,
) -> Result<Response, AppError> {
    let Some(cfg) = state.google_oauth.as_ref() else {
        return Err(AppError::oauth_disabled());
    };
    let login_page = format!("{}/login", cfg.public_url.trim_end_matches('/'));

    match finish_google(&state, cfg, &headers, query).await {
        Ok(exchange) => redirect(
            &format!("{login_page}?google=done"),
            &[
                clear_cookie(STATE_COOKIE, STATE_COOKIE_PATH),
                cookie(
                    EXCHANGE_COOKIE,
                    &exchange,
                    EXCHANGE_COOKIE_PATH,
                    EXCHANGE_LIFETIME,
                    "Strict",
                ),
            ],
        ),
        Err(err) => {
            tracing::info!(code = err.code, "google sign-in did not complete");
            redirect(&format!("{login_page}?error={}", err.code), &[])
        }
    }
}

async fn finish_google(
    state: &AppState,
    cfg: &GoogleOAuthConfig,
    headers: &HeaderMap,
    query: GoogleCallbackQuery,
) -> Result<String, AppError> {
    let invalid_state =
        || AppError::bad_request("invalid_state", "Η σύνδεση έληξε. Δοκίμασε ξανά.");
    let state_token = query.state.ok_or_else(invalid_state)?;
    let cookie_state = cookie_value(headers, STATE_COOKIE).ok_or_else(invalid_state)?;
    if !constant_time_eq(cookie_state.as_bytes(), state_token.as_bytes()) {
        return Err(invalid_state());
    }
    // Consume ΠΡΩΤΑ (single-use, atomic DELETE…RETURNING) — πριν αγγίξουμε
    // καθόλου το attacker-controlled `code`/`error`. Το Google επιστρέφει το
    // state ό,τι κι αν απαντήσει ο χρήστης στο consent screen, οπότε αυτό
    // ισχύει και στο happy path και στο deny-path.
    let expires_at: String =
        sqlx::query_scalar("DELETE FROM oauth_states WHERE state = ? RETURNING expires_at")
            .bind(&state_token)
            .fetch_optional(&state.pool)
            .await?
            .ok_or_else(invalid_state)?;
    if parse_iso(&expires_at).is_none_or(|until| until <= now()) {
        return Err(invalid_state());
    }

    if query.error.is_some() {
        return Err(AppError::bad_request(
            "oauth_denied",
            "Η σύνδεση με Google ακυρώθηκε.",
        ));
    }
    let code = query
        .code
        .ok_or_else(|| AppError::bad_request("oauth_denied", "Λείπει ο κωδικός από το Google."))?;

    let access_token = exchange_code(&state.http_client, cfg, &code).await?;
    let info = fetch_userinfo(&state.http_client, cfg, &access_token).await?;
    let account = verified_account(state, &verified_email(&info)?, "google").await?;
    open_exchange(state, &account).await
}

/// Κωδικός μίας χρήσης που η εφαρμογή ανταλλάσσει με session.
async fn open_exchange(state: &AppState, account: &SignedIn) -> Result<String, AppError> {
    sqlx::query("DELETE FROM oauth_exchanges WHERE expires_at <= ?")
        .bind(now_iso())
        .execute(&state.pool)
        .await?;
    let exchange = generate_token();
    sqlx::query(
        "INSERT INTO oauth_exchanges (code_hash, account_id, is_new, expires_at) VALUES (?, ?, ?, ?)",
    )
    .bind(sha256_hex(&exchange))
    .bind(&account.id)
    .bind(account.is_new)
    .bind(iso_in(EXCHANGE_LIFETIME))
    .execute(&state.pool)
    .await?;
    Ok(exchange)
}

pub async fn exchange(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let expired = || AppError::bad_request("invalid_state", "Η σύνδεση έληξε. Δοκίμασε ξανά.");
    let code = cookie_value(&headers, EXCHANGE_COOKIE).ok_or_else(expired)?;
    let (id, is_new): (String, bool) = sqlx::query_as(
        "DELETE FROM oauth_exchanges WHERE code_hash = ? AND expires_at > ?
         RETURNING account_id, is_new",
    )
    .bind(sha256_hex(code))
    .bind(now_iso())
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(expired)?;

    let body = issue_auth_response(&state, SignedIn { id, is_new }, &headers).await?;
    let cleared = header_value(&clear_cookie(EXCHANGE_COOKIE, EXCHANGE_COOKIE_PATH))?;
    Ok(([(header::SET_COOKIE, cleared)], Json(body)).into_response())
}

fn header_value(raw: &str) -> Result<HeaderValue, AppError> {
    HeaderValue::try_from(raw).map_err(|_| AppError::internal("Αποτυχία δημιουργίας απάντησης."))
}

fn redirect(location: &str, cookies: &[String]) -> Result<Response, AppError> {
    let mut headers = HeaderMap::new();
    headers.insert(header::LOCATION, header_value(location)?);
    for cookie in cookies {
        headers.append(header::SET_COOKIE, header_value(cookie)?);
    }
    Ok((StatusCode::FOUND, headers).into_response())
}

fn cookie(name: &str, value: &str, path: &str, life: TimeDuration, same_site: &str) -> String {
    format!(
        "{name}={value}; Path={path}; Max-Age={}; HttpOnly; Secure; SameSite={same_site}",
        life.whole_seconds()
    )
}

fn clear_cookie(name: &str, path: &str) -> String {
    cookie(name, "", path, TimeDuration::ZERO, "Lax")
}

fn cookie_value<'a>(headers: &'a HeaderMap, wanted: &str) -> Option<&'a str> {
    headers.get_all(header::COOKIE).iter().find_map(|value| {
        value.to_str().ok()?.split(';').find_map(|part| {
            let (name, value) = part.trim().split_once('=')?;
            (name == wanted && !value.is_empty()).then_some(value)
        })
    })
}

/* ─────────── Google auth URL ─────────── */

/// Καθαρή/testable: χτίζει το consent-screen URL χωρίς κανένα I/O.
fn google_auth_url(cfg: &GoogleOAuthConfig, state_token: &str) -> Result<reqwest::Url, AppError> {
    let redirect_uri = google_redirect_uri(cfg);
    reqwest::Url::parse_with_params(
        "https://accounts.google.com/o/oauth2/v2/auth",
        &[
            ("client_id", cfg.client_id.as_str()),
            ("redirect_uri", redirect_uri.as_str()),
            ("response_type", "code"),
            ("scope", "openid email"),
            ("state", state_token),
            ("access_type", "online"),
            ("prompt", "select_account"),
        ],
    )
    .map_err(|_| AppError::internal("Αποτυχία δημιουργίας OAuth URL."))
}

fn google_redirect_uri(cfg: &GoogleOAuthConfig) -> String {
    format!(
        "{}/api/auth/oauth/google/callback",
        cfg.public_url.trim_end_matches('/'),
    )
}

/* ─────────── Token exchange / userinfo ─────────── */

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
}

async fn exchange_code(
    client: &reqwest::Client,
    cfg: &GoogleOAuthConfig,
    code: &str,
) -> Result<String, AppError> {
    let redirect_uri = google_redirect_uri(cfg);
    let params = [
        ("code", code),
        ("client_id", cfg.client_id.as_str()),
        ("client_secret", cfg.client_secret.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("grant_type", "authorization_code"),
    ];

    let res = client
        .post(&cfg.token_url)
        .form(&params)
        .send()
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "google token exchange request failed");
            AppError::oauth_provider_error()
        })?;

    if !res.status().is_success() {
        tracing::error!(status = %res.status(), "google token exchange rejected");
        return Err(AppError::oauth_provider_error());
    }

    res.json::<TokenResponse>()
        .await
        .map(|t| t.access_token)
        .map_err(|e| {
            tracing::error!(error = %e, "unexpected google token response shape");
            AppError::oauth_provider_error()
        })
}

/// Google OIDC userinfo — ΟΧΙ decode του id_token χωρίς signature verification.
#[derive(Debug, Deserialize)]
struct GoogleUserInfo {
    email: Option<String>,
    email_verified: Option<bool>,
}

async fn fetch_userinfo(
    client: &reqwest::Client,
    cfg: &GoogleOAuthConfig,
    access_token: &str,
) -> Result<GoogleUserInfo, AppError> {
    let res = client
        .get(&cfg.userinfo_url)
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|e| {
            tracing::error!(error = %e, "google userinfo request failed");
            AppError::oauth_provider_error()
        })?;

    if !res.status().is_success() {
        tracing::error!(status = %res.status(), "google userinfo rejected");
        return Err(AppError::oauth_provider_error());
    }

    res.json::<GoogleUserInfo>().await.map_err(|e| {
        tracing::error!(error = %e, "unexpected google userinfo response shape");
        AppError::oauth_provider_error()
    })
}

/// Καθαρή/testable: απορρίπτει οτιδήποτε δεν είναι ρητά επιβεβαιωμένο email.
fn verified_email(info: &GoogleUserInfo) -> Result<String, AppError> {
    info.email
        .as_deref()
        .filter(|_| info.email_verified == Some(true))
        .and_then(parse_email)
        .ok_or_else(|| {
            AppError::bad_request(
                "email_not_verified",
                "Το Google email δεν είναι επιβεβαιωμένο.",
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> GoogleOAuthConfig {
        GoogleOAuthConfig::new(
            "test-client-id".to_string(),
            "test-secret".to_string(),
            "https://anabasis.axonos.dev".to_string(),
        )
    }

    #[test]
    fn verified_email_accepts_verified_true() {
        let info = GoogleUserInfo {
            email: Some("User@Example.com".to_string()),
            email_verified: Some(true),
        };
        assert_eq!(verified_email(&info).unwrap(), "user@example.com");
    }

    #[test]
    fn verified_email_rejects_unverified() {
        let info = GoogleUserInfo {
            email: Some("user@example.com".to_string()),
            email_verified: Some(false),
        };
        assert!(verified_email(&info).is_err());
    }

    #[test]
    fn verified_email_rejects_missing_verified_flag() {
        let info = GoogleUserInfo {
            email: Some("user@example.com".to_string()),
            email_verified: None,
        };
        assert!(verified_email(&info).is_err());
    }

    #[test]
    fn verified_email_rejects_missing_email() {
        let info = GoogleUserInfo {
            email: None,
            email_verified: Some(true),
        };
        assert!(verified_email(&info).is_err());
    }

    #[test]
    fn google_auth_url_carries_client_id_state_and_redirect_uri() {
        let url = google_auth_url(&cfg(), "state-abc-123").unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        let pairs: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(
            pairs.get("client_id").map(|v| v.as_ref()),
            Some("test-client-id")
        );
        assert_eq!(
            pairs.get("state").map(|v| v.as_ref()),
            Some("state-abc-123")
        );
        assert_eq!(pairs.get("scope").map(|v| v.as_ref()), Some("openid email"));
        assert_eq!(
            pairs.get("redirect_uri").map(|v| v.as_ref()),
            Some("https://anabasis.axonos.dev/api/auth/oauth/google/callback")
        );
    }
}
