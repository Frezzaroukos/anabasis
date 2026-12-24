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

thread_local! {
    /// Το αίτημα που θυμάται η συσκευή ανάμεσα στο «στείλε μου κωδικό» και στο «να τος».
    static REQUEST: std::cell::RefCell<String> = Default::default();
}

fn remember(answer: &(StatusCode, Value)) {
    if let Some(id) = answer.1["request_id"].as_str() {
        REQUEST.set(id.to_string());
    }
}

async fn start(app: &Router, email: &str) -> (StatusCode, Value) {
    let answer = post(app, "/api/auth/email/start", json!({ "email": email })).await;
    remember(&answer);
    answer
}

async fn verify(app: &Router, email: &str, code: &str) -> (StatusCode, Value) {
    let body = json!({ "email": email, "code": code, "request_id": REQUEST.take() });
    REQUEST.set(body["request_id"].as_str().unwrap().to_string());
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
            "INSERT INTO email_codes (id, email, code_hash, created_at, expires_at, network)
             VALUES (?, 'busy@example.com', '-', ?, ?, '203.0.113.7')",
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
    let (state, _dir) = test_state(None, None, Some(email_config())).await;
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
    let password = json!({ "new_password": PASSWORD, "proof": proof(app, state, &token).await });
    let uri = "/api/auth/set_password";
    let (status, _) = call(app, "POST", uri, Some(&token), Some(password)).await;
    assert_eq!(status, StatusCode::OK);
    token
}

/// Κωδικός στο τωρινό email, για όποιον δεν έχει κωδικό πρόσβασης.
async fn proof(app: &Router, state: &AppState, token: &str) -> Value {
    let (status, body) = call(app, "POST", "/api/auth/confirm/start", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    json!({ "code": last_code(state), "request_id": body["request_id"] })
}

async fn change_email(app: &Router, token: &str, step: &str, body: Value) -> (StatusCode, Value) {
    let uri = format!("/api/auth/email/change/{step}");
    let mut body = body;
    if step == "verify" {
        body["request_id"] = json!(REQUEST.with_borrow(String::clone));
    }
    let answer = call(app, "POST", &uri, Some(token), Some(body)).await;
    remember(&answer);
    answer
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
    let start = json!({
        "email": " New@Example.com ", "proof": { "password": PASSWORD }, "lang": "el"
    });
    let (status, body) = change_email(&app, &token, "start", start).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let mail = sent_mail(&state).pop().unwrap();
    assert_eq!(mail.to, new);
    assert!(mail.subject.contains("νέου σου email"), "{}", mail.subject);
    let code = last_code(&state);

    // Ο κωδικός δεν συνδέει κανέναν και δεν δουλεύει σε άλλον λογαριασμό.
    let request = REQUEST.with_borrow(String::clone);
    let (_, err) = verify(&app, new, &code).await;
    assert_eq!(err["error"], "expired_code");
    let stranger = member(&app, &state, "stranger@example.com").await;
    REQUEST.set(request);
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
    let start = json!({ "email": "other@example.com", "proof": { "password": PASSWORD } });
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
        let body = json!({ "email": "a@example.com", "code": "123456", "request_id": "x" });
        let (status, body) = post(&app, uri, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "email_login_unavailable");
    }
}

/// Κάποιος γράφεται με ξένο email και δικό του κωδικό και περιμένει. Όταν έρθει ο
/// πραγματικός κάτοχος, ο κωδικός και οι συνδέσεις του πρώτου πεθαίνουν.
#[tokio::test]
async fn proving_the_email_locks_out_whoever_squatted_it() {
    let (mut state, _dir) = test_state(None, None, None).await;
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
    let new_password = json!({
        "new_password": "owners-own-password", "proof": proof(&app, &state, owner).await
    });
    let uri = "/api/auth/set_password";
    let (status, _) = call(&app, "POST", uri, Some(owner), Some(new_password)).await;
    assert_eq!(status, StatusCode::OK);
    start(&app, "owner@example.com").await;
    verify(&app, "owner@example.com", &last_code(&state)).await;
    let (status, _) = login(&app, "owner@example.com", "owners-own-password").await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn the_agreement_is_kept_with_its_date() {
    let (app, state, _dir) = test_app(None).await;
    let (token, id) = new_account(&app, "climber@example.com").await;
    let (other, _) = new_account(&app, "friend@example.com").await;
    assert_eq!(me(&app, &token).await["agreed_at"], Value::Null);

    let agree = |token: Option<String>, terms: &'static str| {
        let app = app.clone();
        async move {
            let body = json!({ "terms": terms });
            call(
                &app,
                "POST",
                "/api/auth/agree",
                token.as_deref(),
                Some(body),
            )
            .await
        }
    };
    let (status, _) = agree(None, "2026-12-24").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    for wrong in ["", "σήμερα", "2026-13-40", "2026-12-24T00:00:00Z"] {
        let (status, body) = agree(Some(token.clone()), wrong).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{wrong}");
        assert_eq!(body["error"], "invalid_terms");
    }
    assert_eq!(me(&app, &token).await["agreed_at"], Value::Null);

    let (status, account) = agree(Some(token.clone()), "2026-12-24").await;
    assert_eq!(status, StatusCode::OK, "{account}");
    assert_eq!(account["agreed_at"], me(&app, &token).await["agreed_at"]);
    assert!(account["agreed_at"].as_str().unwrap() >= "2026-12-24T");
    let terms: String = sqlx::query_scalar("SELECT agreed_terms FROM accounts WHERE id = ?")
        .bind(&id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(terms, "2026-12-24");
    assert_eq!(me(&app, &other).await["agreed_at"], Value::Null);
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
    // Ένα ολόκληρο τμήμα στο γυμναστήριο γράφεται από το ίδιο Wi-Fi.
    for _ in 0..30 {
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
    let (mut state, _dir) = test_state(None, None, None).await;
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

// ── Όρια και απόδειξη ───────────────────────────────────────────────────────

/// Αίτημα από άλλο δίκτυο.
async fn post_from(app: &Router, ip: &str, uri: &str, body: Value) -> (StatusCode, Value) {
    let request = Request::builder()
        .method("POST")
        .uri(uri)
        .header("cf-connecting-ip", ip)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn a_locked_sign_in_does_not_say_when_the_password_is_right() {
    let (app, state, _dir) = test_app(None).await;
    new_account(&app, "target@example.com").await;
    let attempt = |ip: &'static str, email: &'static str, password: &'static str| {
        let body = json!({ "email": email, "password": password });
        let app = app.clone();
        async move { post_from(&app, ip, "/api/auth/login", body).await }
    };
    for email in ["target@example.com", "nobody@example.com"] {
        for _ in 0..5 {
            let (status, body) = attempt("198.51.100.1", email, "wrong-password").await;
            assert_eq!(
                (status, &body["error"]),
                (StatusCode::UNAUTHORIZED, &json!("bad_credentials"))
            );
        }
    }
    let wrong = attempt("198.51.100.1", "target@example.com", "wrong-password").await;
    let right = attempt("198.51.100.1", "target@example.com", PASSWORD).await;
    let unknown = attempt("198.51.100.1", "nobody@example.com", PASSWORD).await;
    assert_eq!(wrong.0, StatusCode::LOCKED);
    assert_eq!(wrong, right);
    assert_eq!(wrong, unknown, "ούτε το αν υπάρχει λογαριασμός");

    // Όποιος δοκιμάζει κλειδώνει τον εαυτό του, όχι τον κάτοχο.
    let (status, _) = attempt("203.0.113.50", "target@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::OK);

    // Από πολλά δίκτυα μαζί, το σύνολο της ημέρας έχει κι αυτό όριο.
    sqlx::query(
        "INSERT INTO login_failures (who, network, failures, last_at)
         VALUES ('target@example.com', 'many', 50, ?)",
    )
    .bind(now_iso())
    .execute(&state.pool)
    .await
    .unwrap();
    let (status, _) = attempt("203.0.113.51", "target@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::LOCKED);
}

#[tokio::test]
async fn a_stranger_cannot_burn_the_code_of_the_owner() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "owner@example.com").await;
    let code = last_code(&state);
    let uri = "/api/auth/email/verify";
    for id in ["", "guess", "00000000-0000-4000-8000-000000000000"] {
        for _ in 0..4 {
            let body = json!({ "email": "owner@example.com", "code": "123123", "request_id": id });
            let (_, err) = post_from(&app, "198.51.100.9", uri, body).await;
            assert_eq!(err["error"], "expired_code");
        }
    }
    // Ούτε ζητώντας δικούς του κωδικούς για την ίδια διεύθυνση.
    let ask = json!({ "email": "owner@example.com" });
    for _ in 0..12 {
        age_codes(&state, 61).await;
        post_from(&app, "198.51.100.9", "/api/auth/email/start", ask.clone()).await;
    }
    let (status, _) = verify(&app, "owner@example.com", &code).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = start(&app, "owner@example.com").await;
    assert_eq!(
        status,
        StatusCode::OK,
        "το όριο της ημέρας είναι ανά δίκτυο"
    );
}

#[tokio::test]
async fn requests_at_the_same_moment_send_one_code() {
    let (app, state, _dir) = test_app_with_email().await;
    let asks = (0..12).map(|_| {
        let app = app.clone();
        tokio::spawn(async move {
            post(
                &app,
                "/api/auth/email/start",
                json!({ "email": "burst@example.com" }),
            )
            .await
        })
    });
    for ask in asks.collect::<Vec<_>>() {
        assert_eq!(ask.await.unwrap().0, StatusCode::OK);
    }
    assert_eq!(sent_mail(&state).len(), 1);
}

#[tokio::test]
async fn strangers_cannot_use_up_the_mail_of_those_who_have_an_account() {
    let (app, state, _dir) = test_app_with_email().await;
    member(&app, &state, "member@example.com").await;
    for i in 0..250 {
        sqlx::query("INSERT INTO sent_mail (kind, recipient, created_at) VALUES ('code', ?, ?)")
            .bind(format!("x{i}@example.com"))
            .bind(now_iso())
            .execute(&state.pool)
            .await
            .unwrap();
    }
    age_codes(&state, 61).await;
    let (status, body) = start(&app, "new@example.com").await;
    assert_eq!(
        (status, &body["error"]),
        (StatusCode::TOO_MANY_REQUESTS, &json!("too_many_codes"))
    );
    assert_eq!(start(&app, "member@example.com").await.0, StatusCode::OK);
}

#[tokio::test]
async fn one_ipv6_provider_block_has_its_own_ceiling() {
    let (app, _state, _dir) = test_app_with_email().await;
    let ask = |i: u32, block: u32| {
        let (app, ip) = (app.clone(), format!("2001:db8:{block:x}:{i:x}::1"));
        let body = json!({ "email": format!("v6-{block}-{i}@example.com") });
        async move { post_from(&app, &ip, "/api/auth/email/start", body).await.0 }
    };
    for i in 0..40 {
        assert_eq!(ask(i, 1).await, StatusCode::OK);
    }
    assert_eq!(ask(41, 1).await, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(ask(1, 2).await, StatusCode::OK);
}

/// Ένα ανοιχτό κινητό δεν φτάνει για να πάρει κάποιος τον λογαριασμό ή να τον σβήσει.
#[tokio::test]
async fn an_open_session_is_not_enough_to_take_or_delete_the_account() {
    let (app, state, _dir) = test_app_with_email().await;
    start(&app, "victim@example.com").await;
    let (_, body) = verify(&app, "victim@example.com", &last_code(&state)).await;
    let token = body["token"].as_str().unwrap().to_string();
    let delete = json!({ "confirm_email": "victim@example.com" });
    let set = json!({ "new_password": "thiefs-password" });
    let change = json!({ "email": "thief@example.com" });
    for (uri, body) in [
        ("/api/auth/delete_account", &delete),
        ("/api/auth/set_password", &set),
        ("/api/auth/email/change/start", &change),
    ] {
        let (status, err) = call(&app, "POST", uri, Some(&token), Some(body.clone())).await;
        assert_eq!(
            (status, &err["error"]),
            (StatusCode::BAD_REQUEST, &json!("proof_required")),
            "{uri}"
        );
    }

    // Ο κωδικός επιβεβαίωσης δεν συνδέει κανέναν, και κάθε αλλαγή τη μαθαίνει ο κάτοχος.
    let proven = proof(&app, &state, &token).await;
    REQUEST.set(proven["request_id"].as_str().unwrap().into());
    let (_, err) = verify(&app, "victim@example.com", proven["code"].as_str().unwrap()).await;
    assert_eq!(err["error"], "expired_code");
    let body = json!({ "new_password": PASSWORD, "proof": proven });
    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/set_password",
        Some(&token),
        Some(body),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let notice = sent_mail(&state).pop().unwrap();
    assert_eq!(notice.to, "victim@example.com");
    assert_eq!(notice.subject, "Your Anabasis password changed");

    // Με κωδικό πρόσβασης ζητάμε εκείνον, κι όποιος τον ξέχασε παίρνει κωδικό στο email.
    let wrong = json!({ "confirm_email": "victim@example.com", "proof": { "password": "nope" } });
    let uri = "/api/auth/delete_account";
    let (_, err) = call(&app, "POST", uri, Some(&token), Some(wrong)).await;
    assert_eq!(err["error"], "wrong_password");
    age_codes(&state, 61).await;
    let proven = proof(&app, &state, &token).await;
    let body = json!({ "confirm_email": "victim@example.com", "proof": proven });
    assert_eq!(
        call(&app, "POST", uri, Some(&token), Some(body)).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn guessing_the_current_password_locks_that_device_only() {
    let (app, _state, _dir) = test_app(None).await;
    let (stolen, _) = new_account(&app, "phone@example.com").await;
    let (_, body) = login(&app, "phone@example.com", PASSWORD).await;
    let own = body["token"].as_str().unwrap();
    let change = |token: &str, current: &str| {
        let body = json!({ "current_password": current, "new_password": "a-brand-new-one" });
        let (app, token) = (app.clone(), token.to_string());
        async move {
            call(
                &app,
                "POST",
                "/api/auth/change_password",
                Some(&token),
                Some(body),
            )
            .await
            .0
        }
    };
    for _ in 0..5 {
        assert_eq!(change(&stolen, "guess").await, StatusCode::BAD_REQUEST);
    }
    assert_eq!(change(&stolen, PASSWORD).await, StatusCode::LOCKED);
    assert_eq!(change(own, PASSWORD).await, StatusCode::OK);
}

/// Ό,τι είχε σταλεί στην παλιά διεύθυνση παύει να ανοίγει τον λογαριασμό.
#[tokio::test]
async fn after_a_change_of_email_the_old_address_opens_nothing() {
    let (app, state, _dir) = test_app_with_email().await;
    let token = member(&app, &state, "before@example.com").await;
    let (_, other_device) = login(&app, "before@example.com", PASSWORD).await;
    let count = sent_mail(&state).len();
    post(
        &app,
        "/api/auth/password/reset/request",
        json!({ "email": "before@example.com" }),
    )
    .await;
    wait_for_mail(&state, count + 1).await;
    let mail = sent_mail(&state).pop().unwrap();
    let link = mail.text.split("#reset=").nth(1).unwrap();
    let reset = link.split_whitespace().next().unwrap().to_string();

    let start = json!({ "email": "after@example.com", "proof": { "password": PASSWORD } });
    change_email(&app, &token, "start", start).await;
    let done = json!({ "email": "after@example.com", "code": last_code(&state) });
    assert_eq!(
        change_email(&app, &token, "verify", done).await.0,
        StatusCode::OK
    );

    let body = json!({ "token": reset, "password": "thiefs-password" });
    let (_, err) = post(&app, "/api/auth/password/reset/consume", body).await;
    assert_eq!(err["error"], "invalid_reset");
    let other = other_device["token"].as_str();
    assert_eq!(
        call(&app, "GET", "/api/me", other, None).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        call(&app, "GET", "/api/me", Some(&token), None).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn the_admin_can_move_an_account_whose_mailbox_was_lost() {
    let (mut state, _dir) = test_state(Some("admin@example.com"), None, None).await;
    let before = router(state.clone());
    let (admin, _) = new_account(&before, "admin@example.com").await;
    let (user, id) = new_account(&before, "lost@example.com").await;
    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    let app = router(state.clone());
    let uri = format!("/api/admin/users/{id}/email");
    let body = |email: &str| Some(json!({ "email": email }));
    assert_eq!(
        call(&app, "POST", &uri, Some(&user), body("x@example.com"))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let (_, err) = call(&app, "POST", &uri, Some(&admin), body("admin@example.com")).await;
    assert_eq!(err["error"], "email_taken");
    let (status, _) = call(&app, "POST", &uri, Some(&admin), body("Found@example.com")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(sent_mail(&state).pop().unwrap().to, "lost@example.com");
    start(&app, "found@example.com").await;
    let (_, body) = verify(&app, "found@example.com", &last_code(&state)).await;
    assert_eq!(body["account"]["id"], id.as_str());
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
    let (state, dir) = test_state(None, Some(config), None).await;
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
    for attribute in [
        "HttpOnly",
        "Secure",
        "SameSite=Lax",
        "Max-Age=600",
        "Path=/;",
    ] {
        assert!(raw.contains(attribute), "{raw}");
    }
    assert!(!raw.contains("Domain"), "το __Host- δεν το δέχεται");
    (state, start.cookie("__Host-anabasis_oauth_state"))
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
    let exchange = back.cookie("__Host-anabasis_oauth_exchange");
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

/// Όποιος άλλαξε διεύθυνση στο Anabasis και πατά το κουμπί της Google βρίσκει τον
/// λογαριασμό του, όχι έναν άδειο.
#[tokio::test]
async fn google_finds_the_account_after_the_email_changed() {
    let user = json!({ "sub": "g-1", "email": "climber@gmail.com", "email_verified": true });
    let (app, state, _dir) = google_app(user).await;
    let sign_in = || async {
        let (token, cookie) = start_google(&app).await;
        let uri = format!("/api/auth/oauth/google/callback?state={token}&code=abc");
        let back = visit(&app, "GET", &uri, Some(&cookie)).await;
        let exchange = back.cookie("__Host-anabasis_oauth_exchange");
        visit(&app, "POST", "/api/auth/oauth/exchange", Some(&exchange))
            .await
            .body
    };
    let first = sign_in().await;
    sqlx::query("UPDATE accounts SET email = 'new@example.com'")
        .execute(&state.pool)
        .await
        .unwrap();
    let second = sign_in().await;
    assert_eq!(second["is_new"], false);
    assert_eq!(second["account"]["id"], first["account"]["id"]);
    assert_eq!(second["account"]["email"], "new@example.com");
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
            Some("__Host-anabasis_oauth_state=nope"),
        ),
        (format!("{callback}?code=x&state={state}"), None),
        (
            format!("{callback}?code=x&state={state}"),
            Some("__Host-anabasis_oauth_state=other"),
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
    let confirm =
        json!({ "confirm_email": "trial@example.com", "proof": { "password": PASSWORD } });
    let uri = "/api/auth/delete_account";
    assert_eq!(
        call(&app, "POST", uri, token, Some(confirm)).await.0,
        StatusCode::OK
    );
}

/// Σβήνω τον λογαριασμό, ξαναγράφομαι, φέρνω τα δεδομένα μου: άλλες 14 μέρες, για πάντα.
#[tokio::test]
async fn the_trial_does_not_restart_for_the_same_person() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let level = |body: &Value| body["account"]["access"]["level"].clone();
    let (token, id) = new_account(&app, "maria.p@gmail.com").await;
    age_account(&state, &id, 30).await;
    sqlx::query("UPDATE trial_starts SET started_at = ?")
        .bind(anabasis_api::util::iso_days_ago(30))
        .execute(&state.pool)
        .await
        .unwrap();
    assert_eq!(me(&app, &token).await["access"]["level"], "expired");

    // Παραλλαγές της ίδιας θυρίδας, όσο υπάρχει ο πρώτος λογαριασμός.
    for same in ["mariap+gym@gmail.com", "m.ariap@googlemail.com"] {
        assert_eq!(
            level(&signup(&app, same, PASSWORD).await.1),
            "expired",
            "{same}"
        );
    }
    let delete = json!({ "confirm_email": "maria.p@gmail.com", "proof": { "password": PASSWORD } });
    let uri = "/api/auth/delete_account";
    assert_eq!(
        call(&app, "POST", uri, Some(&token), Some(delete)).await.0,
        StatusCode::OK
    );
    let again = signup(&app, "maria.p@gmail.com", PASSWORD).await.1;
    assert_eq!(level(&again), "expired");

    // Κανείς άλλος δεν χάνει τις δικές του μέρες, ούτε με παρόμοιο όνομα σε άλλον πάροχο.
    for other in ["maria.k@gmail.com", "maria.p@example.com"] {
        assert_eq!(
            level(&signup(&app, other, PASSWORD).await.1),
            "trial",
            "{other}"
        );
    }
    // Έναν χρόνο μετά τη διαγραφή δεν θυμόμαστε τίποτα.
    sqlx::query("UPDATE trial_starts SET forget_after = ? WHERE forget_after IS NOT NULL")
        .bind(now_iso())
        .execute(&state.pool)
        .await
        .unwrap();
    anabasis_api::db::forget_expired(&state.pool).await.unwrap();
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

    let days = new_code(
        &app,
        &admin,
        json!({ "offer": { "kind": "days", "days": 30 } }),
    )
    .await;
    let (status, body) = redeem(&app, &user, &days).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["access"]["level"], "pro");

    let open = new_code(&app, &admin, json!({ "offer": { "kind": "open" } })).await;
    let (_, body) = redeem(&app, &user, &open).await;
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

    let gift = json!({ "offer": { "kind": "days", "days": 30 } });
    let code = new_code(&app, &admin, gift).await;
    let (status, body) = redeem(&app, &user, &code).await;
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
