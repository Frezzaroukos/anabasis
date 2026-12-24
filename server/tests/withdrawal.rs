//! Υπαναχώρηση: ανοιχτή σε όλους, με βεβαίωση, χωρίς να γίνεται μηχανή αποστολής spam.

mod common;

use anabasis_api::app::{router, AppState};
use axum::http::StatusCode;
use axum::Router;
use common::*;
use serde_json::{json, Value};

const ADMIN: &str = "owner@example.com";

async fn app_with_admin() -> (Router, AppState, tempfile::TempDir) {
    let (mut state, dir) = test_state(Some(ADMIN), None, None, Some(email_config())).await;
    state.outbox = Some(Default::default());
    (router(state.clone()), state, dir)
}

fn statement(name: &str, email: &str) -> Value {
    json!({ "name": name, "email": email, "plan": "monthly", "lang": "el" })
}

async fn withdraw(app: &Router, body: Value) -> (StatusCode, Value) {
    post(app, "/api/billing/withdrawal", body).await
}

/// Συνδεδεμένος διαχειριστής, με τον κωδικό που πήρε στο email του.
async fn admin_token(app: &Router, state: &AppState) -> String {
    let (_, asked) = post(app, "/api/auth/email/start", json!({ "email": ADMIN })).await;
    let code = last_code(state);
    let (_, body) = post(
        app,
        "/api/auth/email/verify",
        json!({ "email": ADMIN, "code": code, "request_id": asked["request_id"] }),
    )
    .await;
    body["token"].as_str().expect("token").to_string()
}

#[tokio::test]
async fn anyone_can_withdraw_and_gets_a_receipt() {
    let (app, state, _dir) = app_with_admin().await;

    let (status, body) = withdraw(&app, statement(" Άννα  Παπά ", "Anna@Example.com")).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["name"], "Άννα Παπά");
    assert_eq!(body["email"], "anna@example.com");
    assert_eq!(body["emailed"], true);
    let id = body["id"].as_str().unwrap();
    let mail = sent_mail(&state);
    assert_eq!(mail.len(), 2);
    assert_eq!(mail[0].to, "anna@example.com");
    assert!(mail[0].text.contains(id) && mail[0].text.contains("UTC"));
    assert_eq!(mail[1].to, ADMIN);
}

#[tokio::test]
async fn sending_the_same_statement_twice_counts_once() {
    let (app, state, _dir) = app_with_admin().await;
    let (_, first) = withdraw(&app, statement("Άννα Παπά", "anna@example.com")).await;
    let (_, second) = withdraw(&app, statement("Άννα Παπά", "anna@example.com")).await;

    assert_eq!(first, second);
    assert_eq!(sent_mail(&state).len(), 2);
}

#[tokio::test]
async fn without_email_the_statement_still_counts() {
    let (app, state, _dir) = test_app(Some(ADMIN)).await;

    let (status, body) = withdraw(&app, statement("Άννα Παπά", "anna@example.com")).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["emailed"], false);
    let stored: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM withdrawals")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(stored, 1);
}

#[tokio::test]
async fn incomplete_statements_are_refused() {
    let (app, state, _dir) = app_with_admin().await;
    for body in [
        statement("", "anna@example.com"),
        statement("www.example/win", "anna@example.com"),
        statement("Άννα Παπά", "not-an-email"),
        json!({ "name": "Άννα Παπά", "email": "anna@example.com", "plan": "weekly" }),
    ] {
        let (status, answer) = withdraw(&app, body).await;
        assert!(status.is_client_error(), "{answer}");
    }
    assert!(sent_mail(&state).is_empty());
}

#[tokio::test]
async fn one_address_cannot_be_flooded() {
    let (app, state, _dir) = app_with_admin().await;
    for (i, name) in ["Άννα Α", "Άννα Β", "Άννα Γ", "Άννα Δ"]
        .into_iter()
        .enumerate()
    {
        let (status, body) = withdraw(&app, statement(name, "anna@example.com")).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["emailed"], i < 3, "{name}");
    }
    let received = sent_mail(&state)
        .iter()
        .filter(|m| m.to == "anna@example.com")
        .count();
    assert_eq!(received, 3);
}

#[tokio::test]
async fn one_client_cannot_submit_without_limit() {
    let (app, _state, _dir) = app_with_admin().await;
    let mut last = StatusCode::OK;
    for i in 0..9 {
        last = withdraw(&app, statement("Άννα Παπά", &format!("a{i}@example.com")))
            .await
            .0;
    }
    assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn only_the_admin_sees_and_closes_statements() {
    let (app, state, _dir) = app_with_admin().await;
    let (_, sent) = withdraw(&app, statement("Άννα Παπά", "anna@example.com")).await;
    let done = format!(
        "/api/admin/withdrawals/{}/done",
        sent["id"].as_str().unwrap()
    );

    let (status, _) = call(&app, "GET", "/api/admin/withdrawals", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let token = admin_token(&app, &state).await;
    let list = || call(&app, "GET", "/api/admin/withdrawals", Some(&token), None);
    let (_, open) = list().await;
    assert_eq!(open[0]["email"], "anna@example.com");
    assert_eq!(open[0]["done_at"], Value::Null);

    let (status, _) = call(&app, "POST", &done, Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    let (_, closed) = list().await;
    assert!(closed[0]["done_at"].is_string());

    let (status, _) = call(
        &app,
        "POST",
        "/api/admin/withdrawals/W-NONE/done",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

/// Η φόρμα δέχεται και όποιον δεν συνδέθηκε, αλλά ο διαχειριστής ξέρει ποιον να ρωτήσει πρώτα.
#[tokio::test]
async fn the_admin_sees_who_confirmed_and_no_name_becomes_a_link() {
    let (app, state, _dir) = app_with_admin().await;
    let admin = admin_token(&app, &state).await;
    let (status, _) = withdraw(
        &app,
        statement("Γ.Παπαδόπουλος evil.example", "victim@example.com"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mails = sent_mail(&state);
    let to_owner = mails.last().unwrap();
    assert!(to_owner.text.contains("μπορεί να την έστειλε άλλος"));
    assert!(mails.iter().all(|mail| !mail.text.contains("evil.example")));

    let own = Some(statement("Owner Name", ADMIN));
    call(&app, "POST", "/api/billing/withdrawal", Some(&admin), own).await;
    let (_, list) = call(&app, "GET", "/api/admin/withdrawals", Some(&admin), None).await;
    assert_eq!(list[0]["confirmed"], false);
    assert_eq!(list[1]["confirmed"], true);
}
