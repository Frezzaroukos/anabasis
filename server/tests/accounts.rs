//! Σύνδεση, εγγραφή και πρόσβαση: κωδικός στο email, Google, νέος κωδικός, δοκιμή.

mod common;

use anabasis_api::app::{router, AppState, GoogleOAuthConfig};
use anabasis_api::util::{iso_in, now_iso};
use axum::body::Body;
use axum::http::{HeaderMap, Request, StatusCode};
use axum::routing::{get, post as axum_post};
use axum::{Json, Router};
use common::*;
use serde_json::{json, Value};
use tower::ServiceExt;

// ── Κωδικός στο email ───────────────────────────────────────────────────────

async fn start(app: &Router, email: &str) -> (StatusCode, Value) {
    post(app, "/api/auth/email/start", json!({ "email": email })).await
}

async fn verify(app: &Router, email: &str, code: &str) -> (StatusCode, Value) {
    let body = json!({ "email": email, "code": code });
    post(app, "/api/auth/email/verify", body).await
}

fn wrong_code_for(right: &str) -> &'static str {
    if right == "000000" {
        "111111"
    } else {
        "000000"
    }
}

/// Σαν να στάλθηκαν όλοι οι κωδικοί τόσα δευτερόλεπτα νωρίτερα.
async fn age_codes(state: &AppState, seconds: i64) {
    sqlx::query("UPDATE email_codes SET created_at = ?")
        .bind(iso_in(-time::Duration::seconds(seconds)))
        .execute(&state.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn email_code_opens_an_account_and_works_once() {
    let (app, state, _dir) = test_app_with_email().await;

    let (status, body) = start(&app, " New.Athlete@Example.com ").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["resend_in"], 60);
    let mail = &sent_mail(&state)[0];
    assert_eq!(mail.to, "new.athlete@example.com");

    let code = last_code(&state);
    let (status, body) = verify(&app, "new.athlete@example.com", wrong_code_for(&code)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "wrong_code");

    // Όπως το αντιγράφει κάποιος από το email: με κενό στη μέση.
    let spaced = format!("{} {}", &code[..3], &code[3..]);
    let (status, body) = verify(&app, "New.Athlete@example.com", &spaced).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["is_new"], true);
    assert_eq!(body["account"]["email"], "new.athlete@example.com");
    assert_eq!(body["account"]["password_set"], false);
    let token = body["token"].as_str().unwrap().to_string();
    assert_eq!(me(&app, &token).await["auth_provider"], "email");

    let (status, body) = verify(&app, "new.athlete@example.com", &code).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "expired_code");
}

#[tokio::test]
async fn the_same_email_returns_to_the_same_account() {
    let (app, state, _dir) = test_app_with_email().await;
    let mut ids = Vec::new();
    for expected_new in [true, false] {
        start(&app, "back@example.com").await;
        let (_, body) = verify(&app, "back@example.com", &last_code(&state)).await;
        assert_eq!(body["is_new"], expected_new);
        ids.push(body["account"]["id"].clone());
    }
    assert_eq!(ids[0], ids[1]);
}

#[tokio::test]
async fn five_wrong_guesses_burn_the_code() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "guess@example.com").await;
    let code = last_code(&state);
    for _ in 0..5 {
        let (_, body) = verify(&app, "guess@example.com", wrong_code_for(&code)).await;
        assert_eq!(body["error"], "wrong_code");
    }
    let (status, body) = verify(&app, "guess@example.com", &code).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "expired_code");
}

#[tokio::test]
async fn an_expired_code_is_refused() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "late@example.com").await;
    sqlx::query("UPDATE email_codes SET expires_at = ?")
        .bind(now_iso())
        .execute(&state.pool)
        .await
        .unwrap();
    let (_, body) = verify(&app, "late@example.com", &last_code(&state)).await;
    assert_eq!(body["error"], "expired_code");
}

#[tokio::test]
async fn a_code_belongs_to_one_address() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "mine@example.com").await;
    let code = last_code(&state);
    let (_, body) = verify(&app, "victim@example.com", &code).await;
    assert_eq!(body["error"], "expired_code");
}

#[tokio::test]
async fn resend_waits_a_minute_and_the_day_has_a_limit() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "again@example.com").await;
    let first = last_code(&state);
    let (status, body) = start(&app, "again@example.com").await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["resend_in"].as_i64().unwrap() <= 60);
    assert_eq!(
        sent_mail(&state).len(),
        1,
        "κανένα δεύτερο email μέσα στο λεπτό"
    );

    age_codes(&state, 61).await;
    start(&app, "again@example.com").await;
    assert_eq!(sent_mail(&state).len(), 2);
    let (status, _) = verify(&app, "again@example.com", &first).await;
    assert_eq!(status, StatusCode::OK, "το πρώτο email μπορεί να άργησε");

    for i in 0..12 {
        sqlx::query(
            "INSERT INTO email_codes (id, email, code_hash, created_at, expires_at)
             VALUES (?, 'busy@example.com', '-', ?, ?)",
        )
        .bind(format!("old-{i}"))
        .bind(iso_in(-time::Duration::hours(2)))
        .bind(iso_in(-time::Duration::hours(1)))
        .execute(&state.pool)
        .await
        .unwrap();
    }
    let (status, body) = start(&app, "busy@example.com").await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(body["error"], "too_many_codes");
}

#[tokio::test]
async fn a_failed_send_is_reported_and_leaves_no_code_behind() {
    let (state, _dir) = test_state(None, None, None, Some(email_config())).await;
    let app = router(state.clone()); // χωρίς outbox: πραγματικό SMTP σε κλειστή θύρα
    let (status, body) = start(&app, "nomail@example.com").await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(body["error"], "email_send_failed");
    let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM email_codes")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(left, 0);
}

/// Λογαριασμός με αποδεδειγμένο email και κωδικό.
async fn member(app: &Router, state: &AppState, email: &str) -> String {
    start(app, email).await;
    let (_, body) = verify(app, email, &last_code(state)).await;
    let token = body["token"].as_str().unwrap().to_string();
    let password = Some(json!({ "new_password": PASSWORD }));
    let uri = "/api/auth/set_password";
    let (status, _) = call(app, "POST", uri, Some(&token), password).await;
    assert_eq!(status, StatusCode::OK);
    token
}

async fn change_email(app: &Router, token: &str, step: &str, body: Value) -> (StatusCode, Value) {
    let uri = format!("/api/auth/email/change/{step}");
    call(app, "POST", &uri, Some(token), Some(body)).await
}

#[tokio::test]
async fn the_email_changes_only_after_the_new_address_is_proven() {
    let (app, state, _dir) = test_app_with_email().await;
    let token = member(&app, &state, "old@example.com").await;
    call_in(&app, "GET", "/api/me", Some(&token), Some("el"), None).await;
    let new = "new@example.com";

    let (_, err) = change_email(&app, &token, "start", json!({ "email": new })).await;
    assert_eq!(
        err["error"], "wrong_password",
        "έχει κωδικό, άρα τον ζητάμε"
    );
    let start = json!({ "email": " New@Example.com ", "password": PASSWORD, "lang": "el" });
    let (status, body) = change_email(&app, &token, "start", start).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mail = sent_mail(&state).pop().unwrap();
    assert_eq!(mail.to, new);
    assert!(mail.subject.contains("νέου σου email"), "{}", mail.subject);
    let code = last_code(&state);

    // Ο κωδικός δεν συνδέει κανέναν και δεν δουλεύει σε άλλον λογαριασμό.
    let (_, err) = verify(&app, new, &code).await;
    assert_eq!(err["error"], "expired_code");
    let stranger = member(&app, &state, "stranger@example.com").await;
    let proof = |code: &str| json!({ "email": new, "code": code });
    let (_, err) = change_email(&app, &stranger, "verify", proof(&code)).await;
    assert_eq!(err["error"], "expired_code");
    let wrong = wrong_code_for(&code);
    let (_, err) = change_email(&app, &token, "verify", proof(wrong)).await;
    assert_eq!(err["error"], "wrong_code");
    assert_eq!(me(&app, &token).await["email"], "old@example.com");

    let (status, account) = change_email(&app, &token, "verify", proof(&code)).await;
    assert_eq!(status, StatusCode::OK, "{account}");
    assert_eq!(account["email"], new);
    let notice = sent_mail(&state).pop().unwrap();
    assert_eq!(notice.to, "old@example.com");
    assert_eq!(notice.subject, "Το email σου στο Anabasis άλλαξε");
    assert_eq!(login(&app, new, PASSWORD).await.0, StatusCode::OK);
    let (status, _) = login(&app, "old@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_address_with_an_account_cannot_be_taken_over() {
    let (app, state, _dir) = test_app_with_email().await;
    let token = member(&app, &state, "me@example.com").await;
    member(&app, &state, "other@example.com").await;
    let start = json!({ "email": "other@example.com", "password": PASSWORD });
    let (status, _) = change_email(&app, &token, "start", start).await;
    assert_eq!(status, StatusCode::OK, "δεν λέμε αν υπάρχει");
    let proof = json!({ "email": "other@example.com", "code": last_code(&state) });
    let (_, err) = change_email(&app, &token, "verify", proof).await;
    assert_eq!(err["error"], "email_taken");
    assert_eq!(me(&app, &token).await["email"], "me@example.com");
}

#[tokio::test]
async fn bad_addresses_and_missing_smtp_are_refused() {
    let (app, state, _dir) = test_app_with_email().await;
    for bad in ["not-an-email", "a@b", "x@example.com\r\nBcc: y@example.com"] {
        let (status, body) = start(&app, bad).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "invalid_email");
    }
    assert!(sent_mail(&state).is_empty());

    let (app, _state, _dir) = test_app(None).await;
    for uri in ["/api/auth/email/start", "/api/auth/email/verify"] {
        let body = json!({ "email": "a@example.com", "code": "123456" });
        let (status, body) = post(&app, uri, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "email_login_unavailable");
    }
}

/// Κάποιος γράφεται με ξένο email και δικό του κωδικό και περιμένει. Όταν έρθει ο
/// πραγματικός κάτοχος, ο κωδικός και οι συνδέσεις του πρώτου πεθαίνουν.
#[tokio::test]
async fn proving_the_email_locks_out_whoever_squatted_it() {
    let (mut state, _dir) = test_state(None, None, None, None).await;
    let before = router(state.clone());
    let (squatter, account_id) = new_account(&before, "owner@example.com").await;

    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    let app = router(state.clone());
    start(&app, "owner@example.com").await;
    let (status, body) = verify(&app, "owner@example.com", &last_code(&state)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["account"]["id"], account_id.as_str());
    assert_eq!(body["account"]["password_set"], false);

    let (status, _) = call(&app, "GET", "/api/me", Some(&squatter), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = login(&app, "owner@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Από εδώ και πέρα το email είναι αποδεδειγμένο: ο δικός του κωδικός μένει.
    let owner = body["token"].as_str().unwrap();
    let new_password = json!({ "new_password": "owners-own-password" });
    let uri = "/api/auth/set_password";
    let (status, _) = call(&app, "POST", uri, Some(owner), Some(new_password)).await;
    assert_eq!(status, StatusCode::OK);
    start(&app, "owner@example.com").await;
    verify(&app, "owner@example.com", &last_code(&state)).await;
    let (status, _) = login(&app, "owner@example.com", "owners-own-password").await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn a_disabled_account_stays_out() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "banned@example.com").await;
    verify(&app, "banned@example.com", &last_code(&state)).await;
    sqlx::query("UPDATE accounts SET disabled = 1")
        .execute(&state.pool)
        .await
        .unwrap();
    start(&app, "banned@example.com").await;
    let (status, body) = verify(&app, "banned@example.com", &last_code(&state)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "disabled");
}

#[tokio::test]
async fn password_signup_is_only_for_servers_without_another_way_in() {
    let (app, _state, _dir) = test_app_with_email().await;
    let (_, providers) = call(&app, "GET", "/api/auth/oauth/providers", None, None).await;
    assert_eq!(providers["email_code"], true);
    assert_eq!(providers["password_signup"], false);
    let (status, body) = signup(&app, "anyone@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "signup_needs_email");

    let (app, _state, _dir) = test_app(None).await;
    let (_, providers) = call(&app, "GET", "/api/auth/oauth/providers", None, None).await;
    assert_eq!(providers["google"], false);
    assert_eq!(providers["email_code"], false);
    assert_eq!(providers["password_signup"], true);
    for bad in ["no-at-sign", "a@b"] {
        let (status, body) = signup(&app, bad, PASSWORD).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "invalid_email");
    }
}

#[tokio::test]
async fn sending_email_has_its_own_tight_limit() {
    let (app, _state, _dir) = test_app_with_email().await;
    let ip = "198.51.100.77";
    for _ in 0..8 {
        let status = call_ip(&app, "POST", "/api/auth/email/start", ip).await;
        assert_ne!(status, StatusCode::TOO_MANY_REQUESTS);
    }
    let status = call_ip(&app, "POST", "/api/auth/email/start", ip).await;
    assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    let status = call_ip(&app, "POST", "/api/auth/login", ip).await;
    assert_ne!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "η σύνδεση δεν το μοιράζεται"
    );
}

// ── Νέος κωδικός από email ──────────────────────────────────────────────────

/// Το email φεύγει στο παρασκήνιο.
async fn wait_for_mail(state: &AppState, count: usize) {
    for _ in 0..200 {
        if sent_mail(state).len() >= count {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    panic!("δεν έφτασε το email {count}");
}

#[tokio::test]
async fn reset_link_changes_the_password_and_unlocks_the_account() {
    let (mut state, _dir) = test_state(None, None, None, None).await;
    let (old_session, _) = new_account(&router(state.clone()), "reset@example.com").await;
    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    let app = router(state.clone());

    for _ in 0..5 {
        login(&app, "reset@example.com", "not-the-password").await;
    }
    let (status, _) = login(&app, "reset@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::LOCKED);

    let uri = "/api/auth/password/reset/request";
    let ask = |email: &str| json!({ "email": email, "lang": "el" });
    let (status, known) = post(&app, uri, ask("Reset@example.com")).await;
    assert_eq!(status, StatusCode::OK);
    let (status, unknown) = post(&app, uri, ask("nobody@example.com")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(known, unknown, "η απάντηση δεν λέει αν υπάρχει λογαριασμός");
    wait_for_mail(&state, 1).await;
    post(&app, uri, ask("reset@example.com")).await;
    let mails = sent_mail(&state);
    assert_eq!(mails.len(), 1, "ένα το λεπτό και κανένα σε άγνωστο");
    let link = mails[0].text.split("#reset=").nth(1).unwrap();
    let token = link.split_whitespace().next().unwrap();

    let uri = "/api/auth/password/reset/consume";
    let (status, body) = post(&app, uri, json!({ "token": token, "password": "short" })).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "weak_password", "και ο σύνδεσμος μένει");
    let change = json!({ "token": token, "password": "a-brand-new-one" });
    let (status, _) = post(&app, uri, change.clone()).await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = login(&app, "reset@example.com", "a-brand-new-one").await;
    assert_eq!(status, StatusCode::OK, "το κλείδωμα έφυγε");
    let (status, _) = call(&app, "GET", "/api/me", Some(&old_session), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, body) = post(&app, uri, change).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "invalid_reset");
}

#[tokio::test]
async fn wrong_current_password_does_not_look_like_a_dead_session() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, _) = new_account(&app, "change@example.com").await;
    let body = json!({ "current_password": "nope-nope", "new_password": "a-brand-new-one" });
    let uri = "/api/auth/change_password";
    let (status, body) = call(&app, "POST", uri, Some(&token), Some(body)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "wrong_password");
}

// ── Google ──────────────────────────────────────────────────────────────────

/// Ψεύτικο Google που απαντά με αυτό το userinfo.
async fn google_config(userinfo: Value) -> GoogleOAuthConfig {
    let token = |headers: HeaderMap| async move {
        assert_eq!(headers["content-type"], "application/x-www-form-urlencoded");
        Json(json!({ "access_token": "google-access-token" }))
    };
    let fake = Router::new()
        .route("/token", axum_post(token))
        .route("/userinfo", get(|| async move { Json(userinfo) }));
    let base = serve(fake).await;
    GoogleOAuthConfig {
        token_url: format!("{base}/token"),
        userinfo_url: format!("{base}/userinfo"),
        ..GoogleOAuthConfig::new(
            "test-client-id".into(),
            "test-client-secret".into(),
            "https://anabasis.axonos.dev".into(),
        )
    }
}

async fn google_app(userinfo: Value) -> (Router, AppState, tempfile::TempDir) {
    let config = google_config(userinfo).await;
    let (state, dir) = test_state(None, None, Some(config), None).await;
    (router(state.clone()), state, dir)
}

struct Visit {
    status: StatusCode,
    location: String,
    cookies: Vec<String>,
    body: Value,
}

impl Visit {
    /// `name=value` για το επόμενο αίτημα.
    fn cookie(&self, name: &str) -> String {
        let raw = self.cookies.iter().find(|c| c.starts_with(name));
        let raw = raw.unwrap_or_else(|| panic!("λείπει το cookie {name}"));
        raw.split(';').next().unwrap().to_string()
    }
}

async fn visit(app: &Router, method: &str, uri: &str, cookie: Option<&str>) -> Visit {
    let mut request = Request::builder()
        .method(method)
        .uri(uri)
        .header("cf-connecting-ip", "203.0.113.7");
    if let Some(cookie) = cookie {
        request = request.header("cookie", cookie);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let text = |value: &axum::http::HeaderValue| value.to_str().unwrap().to_string();
    let (status, headers) = (response.status(), response.headers().clone());
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    Visit {
        status,
        location: headers.get("location").map(text).unwrap_or_default(),
        cookies: headers.get_all("set-cookie").iter().map(text).collect(),
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    }
}

/// Ξεκινά τη σύνδεση: `(state, cookie)`.
async fn start_google(app: &Router) -> (String, String) {
    let start = visit(app, "GET", "/api/auth/oauth/google/start", None).await;
    assert_eq!(start.status, StatusCode::FOUND);
    let url = reqwest::Url::parse(&start.location).unwrap();
    assert_eq!(url.host_str(), Some("accounts.google.com"));
    let state = url
        .query_pairs()
        .find(|(name, _)| name == "state")
        .unwrap()
        .1
        .to_string();
    let raw = &start.cookies[0];
    for attribute in ["HttpOnly", "Secure", "SameSite=Lax", "Max-Age=600"] {
        assert!(raw.contains(attribute), "{raw}");
    }
    (state, start.cookie("anabasis_oauth_state"))
}

#[tokio::test]
async fn google_sign_in_never_puts_the_session_in_a_url() {
    let user = json!({ "email": "Climber@Gmail.com", "email_verified": true });
    let (app, _state, _dir) = google_app(user).await;
    let (state, cookie) = start_google(&app).await;

    let uri = format!("/api/auth/oauth/google/callback?state={state}&code=abc");
    let back = visit(&app, "GET", &uri, Some(&cookie)).await;
    assert_eq!(back.status, StatusCode::FOUND);
    assert_eq!(
        back.location,
        "https://anabasis.axonos.dev/login?google=done"
    );
    let exchange = back.cookie("anabasis_oauth_exchange");
    let raw = back
        .cookies
        .iter()
        .find(|c| c.contains("exchange"))
        .unwrap();
    assert!(raw.contains("HttpOnly") && raw.contains("Secure") && raw.contains("Max-Age=120"));

    let uri = "/api/auth/oauth/exchange";
    let done = visit(&app, "POST", uri, Some(&exchange)).await;
    assert_eq!(done.status, StatusCode::OK);
    assert_eq!(done.body["is_new"], true);
    assert_eq!(done.body["account"]["auth_provider"], "google");
    let token = done.body["token"].as_str().unwrap();
    assert_eq!(me(&app, token).await["email"], "climber@gmail.com");

    let again = visit(&app, "POST", uri, Some(&exchange)).await;
    assert_eq!(again.status, StatusCode::BAD_REQUEST, "μία χρήση");
    let without = visit(&app, "POST", uri, None).await;
    assert_eq!(without.body["error"], "invalid_state");
}

#[tokio::test]
async fn google_failures_return_to_the_login_page_with_a_reason() {
    let user = json!({ "email": "someone@example.com", "email_verified": false });
    let (app, state_db, _dir) = google_app(user).await;
    let callback = "/api/auth/oauth/google/callback";
    let error = |code: &str| format!("https://anabasis.axonos.dev/login?error={code}");

    // Χωρίς state, άγνωστο state, state χωρίς το cookie αυτού του browser.
    let (state, cookie) = start_google(&app).await;
    for (uri, cookie) in [
        (format!("{callback}?code=x"), None),
        (
            format!("{callback}?code=x&state=nope"),
            Some("anabasis_oauth_state=nope"),
        ),
        (format!("{callback}?code=x&state={state}"), None),
        (
            format!("{callback}?code=x&state={state}"),
            Some("anabasis_oauth_state=other"),
        ),
    ] {
        let back = visit(&app, "GET", &uri, cookie).await;
        assert_eq!(back.status, StatusCode::FOUND, "ποτέ σκέτο JSON στην οθόνη");
        assert_eq!(back.location, error("invalid_state"));
    }

    // Ακύρωση στην οθόνη του Google: καταναλώνει το state.
    let uri = format!("{callback}?error=access_denied&state={state}");
    let back = visit(&app, "GET", &uri, Some(&cookie)).await;
    assert_eq!(back.location, error("oauth_denied"));
    let back = visit(&app, "GET", &uri, Some(&cookie)).await;
    assert_eq!(back.location, error("invalid_state"));

    let (state, cookie) = start_google(&app).await;
    let uri = format!("{callback}?code=x&state={state}");
    let back = visit(&app, "GET", &uri, Some(&cookie)).await;
    assert_eq!(back.location, error("email_not_verified"));
    let accounts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts")
        .fetch_one(&state_db.pool)
        .await
        .unwrap();
    assert_eq!(accounts, 0);
}

#[tokio::test]
async fn google_is_off_without_credentials() {
    let (app, _state, _dir) = test_app(None).await;
    for uri in [
        "/api/auth/oauth/google/start",
        "/api/auth/oauth/google/callback?code=x&state=y",
    ] {
        let (status, body) = call(&app, "GET", uri, None, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body["error"], "oauth_disabled");
    }
}

// ── Πρόσβαση: δοκιμή και λήξη ───────────────────────────────────────────────

fn workout(account_id: &str, id: &str) -> Value {
    json!({ "changes": [{ "tbl": "workouts", "rows": [
        { "id": id, "user_id": account_id, "updated_at": "2026-01-01T00:00:00.000Z" }
    ]}]})
}

#[tokio::test]
async fn trial_then_wall_but_never_a_locked_door_to_your_own_data() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (session, id) = new_account(&app, "trial@example.com").await;
    let token = Some(session.as_str());
    let push = |row: &str| Some(workout(&id, row));
    let board = "/api/social/friends";

    let account = me(&app, &session).await;
    assert_eq!(account["access"]["level"], "trial");
    assert_eq!(account["access"]["allowed"], true);
    assert_eq!(account["subscription"], Value::Null);
    assert_eq!(
        call(&app, "POST", "/api/sync/push", token, push("a"))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        call(&app, "GET", board, token, None).await.0,
        StatusCode::OK
    );

    // Μία μέρα μετά τη λήξη: κλειστό, αλλά ό,τι γράφτηκε offline ανεβαίνει.
    age_account(&state, &id, 15).await;
    let account = me(&app, &session).await;
    assert_eq!(account["access"]["level"], "expired");
    assert_eq!(account["access"]["allowed"], false);
    assert!(account["access"]["until"].is_string());
    let (status, body) = call(&app, "GET", board, token, None).await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(body["error"], "plan_required");
    assert_eq!(
        call(&app, "POST", "/api/sync/push", token, push("b"))
            .await
            .0,
        StatusCode::OK
    );

    age_account(&state, &id, 18).await;
    let (status, body) = call(&app, "POST", "/api/sync/push", token, push("c")).await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED);
    assert_eq!(body["error"], "plan_required");

    // Τα δικά του κατεβαίνουν πάντα και ο λογαριασμός σβήνεται πάντα.
    let pull = Some(json!({ "cursor": 0 }));
    let (status, body) = call(&app, "POST", "/api/sync/pull", token, pull).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["changes"][0]["rows"].as_array().unwrap().len(), 2);
    assert_eq!(
        call(&app, "GET", "/api/social/me", token, None).await.0,
        StatusCode::OK
    );
    let confirm = Some(json!({ "confirm_email": "trial@example.com" }));
    let uri = "/api/auth/delete_account";
    assert_eq!(
        call(&app, "POST", uri, token, confirm).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn admin_and_gift_accounts_do_not_hit_the_wall() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, admin_id) = new_account(&app, "admin@example.com").await;
    let (user, user_id) = new_account(&app, "gift@example.com").await;
    age_account(&state, &admin_id, 400).await;
    age_account(&state, &user_id, 400).await;
    assert_eq!(me(&app, &admin).await["access"]["level"], "admin");
    assert_eq!(me(&app, &user).await["access"]["level"], "expired");

    let gift = Some(json!({ "days": 30 }));
    let uri = "/api/admin/comp_codes";
    let (_, days_code) = call(&app, "POST", uri, Some(&admin), gift).await;
    let redeem = |code: &Value| Some(json!({ "code": code["code"] }));
    let uri = "/api/auth/redeem_code";
    let (status, body) = call(&app, "POST", uri, Some(&user), redeem(&days_code)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["access"]["level"], "pro");

    let forever = Some(json!({ "indefinite": true }));
    let (_, code) = call(&app, "POST", "/api/admin/comp_codes", Some(&admin), forever).await;
    let (_, body) = call(&app, "POST", uri, Some(&user), redeem(&code)).await;
    assert_eq!(body["access"]["level"], "lifetime");
    assert_eq!(body["access"]["until"], Value::Null);
}

/// Ο διαχειριστής πρέπει να βλέπει ό,τι ισχύει στ' αλήθεια για τον καθένα.
#[tokio::test]
async fn the_admin_list_shows_the_access_each_user_really_has() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (trial, _) = new_account(&app, "trial@example.com").await;
    let (expired, expired_id) = new_account(&app, "expired@example.com").await;
    let (month, month_id) = new_account(&app, "month@example.com").await;
    let (forever, forever_id) = new_account(&app, "forever@example.com").await;
    age_account(&state, &expired_id, 40).await;
    for (id, plan) in [
        (&month_id, json!({ "plan": "pro", "days": 30 })),
        (&forever_id, json!({ "plan": "pro", "indefinite": true })),
    ] {
        let uri = format!("/api/admin/users/{id}/plan");
        call(&app, "POST", &uri, Some(&admin), Some(plan)).await;
    }

    let (status, users) = call(&app, "GET", "/api/admin/users", Some(&admin), None).await;
    assert_eq!(status, StatusCode::OK);
    let listed = |email: &str| {
        users
            .as_array()
            .unwrap()
            .iter()
            .find(|user| user["email"] == email)
            .unwrap()["access"]
            .clone()
    };
    for (email, session, level) in [
        ("admin@example.com", &admin, "admin"),
        ("trial@example.com", &trial, "trial"),
        ("expired@example.com", &expired, "expired"),
        ("month@example.com", &month, "pro"),
        ("forever@example.com", &forever, "lifetime"),
    ] {
        assert_eq!(listed(email)["level"], level, "{email}");
        assert_eq!(listed(email), me(&app, session).await["access"], "{email}");
    }
}

/// Ένα δώρο 30 ημερών πάνω σε «για πάντα» θα ήταν υποβάθμιση, και ο κωδικός χαμένος.
#[tokio::test]
async fn a_lifetime_account_cannot_be_downgraded_by_a_gift() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, user_id) = new_account(&app, "forever@example.com").await;
    let plan_uri = format!("/api/admin/users/{user_id}/plan");
    let set = |body: Value| call(&app, "POST", &plan_uri, Some(&admin), Some(body));
    set(json!({ "plan": "pro", "indefinite": true })).await;

    let (status, body) = set(json!({ "plan": "pro", "days": 30 })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "already_lifetime");

    let gift = Some(json!({ "days": 30 }));
    let uri = "/api/admin/comp_codes";
    let (_, code) = call(&app, "POST", uri, Some(&admin), gift).await;
    let redeem = Some(json!({ "code": code["code"] }));
    let (status, body) = call(&app, "POST", "/api/auth/redeem_code", Some(&user), redeem).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "already_lifetime");
    let uses: i64 = sqlx::query_scalar("SELECT SUM(uses) FROM comp_codes")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(uses, 0, "ο κωδικός μένει για κάποιον άλλον");
    assert_eq!(me(&app, &user).await["access"]["level"], "lifetime");
}

#[tokio::test]
async fn expired_rows_are_forgotten_and_live_ones_stay() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "old@example.com").await;
    age_codes(&state, 25 * 3600).await;
    start(&app, "fresh@example.com").await;
    let (_, signed_in) = verify(&app, "fresh@example.com", &last_code(&state)).await;
    let token = signed_in["token"].as_str().unwrap();
    let account = signed_in["account"]["id"].as_str().unwrap();
    let past = iso_in(-time::Duration::minutes(1));
    for expired in [
        "INSERT INTO sessions (session_id, token_hash, account_id, created_at, expires_at)
         VALUES ('old', 'old', ?1, ?2, ?2)",
        "INSERT INTO password_reset_tokens (token_hash, account_id, email, created_at, expires_at)
         VALUES ('old', ?1, 'fresh@example.com', ?2, ?2)",
        "INSERT INTO oauth_exchanges (code_hash, account_id, is_new, expires_at)
         VALUES ('old', ?1, 0, ?2)",
        "INSERT INTO oauth_states (state, created_at, expires_at) VALUES (?1, ?2, ?2)",
    ] {
        sqlx::query(expired)
            .bind(account)
            .bind(&past)
            .execute(&state.pool)
            .await
            .unwrap();
    }

    anabasis_api::db::forget_expired(&state.pool).await.unwrap();

    let codes: Vec<String> = sqlx::query_scalar("SELECT email FROM email_codes")
        .fetch_all(&state.pool)
        .await
        .unwrap();
    assert_eq!(codes, ["fresh@example.com"]);
    let left: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM password_reset_tokens)
              + (SELECT COUNT(*) FROM oauth_exchanges)
              + (SELECT COUNT(*) FROM oauth_states)
              + (SELECT COUNT(*) FROM sessions WHERE session_id = 'old')",
    )
    .fetch_one(&state.pool)
    .await
    .unwrap();
    assert_eq!(left, 0);
    assert_eq!(me(&app, token).await["email"], "fresh@example.com");
}
