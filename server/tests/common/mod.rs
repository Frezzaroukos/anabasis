//! Κοινός σκελετός για τα integration tests: μία βάση ανά test, κλήσεις στον router
//! χωρίς δίκτυο και ένα ψεύτικο Stripe/Google σε τοπική θύρα.

#![allow(dead_code)] // κάθε test binary χρησιμοποιεί άλλο μέρος

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

use anabasis_api::access::{AccessPolicy, PlansFrom};
use anabasis_api::app::{build_state, router, AppState, EmailConfig, GoogleOAuthConfig};
use anabasis_api::billing::{BillingConfig, PlanConfig, PlanKind};
use anabasis_api::mail::Mail;
use anabasis_api::seller::Seller;
use axum::body::Body;
use axum::extract::{Request as AxumRequest, State};
use axum::http::{HeaderMap, Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::{Json, Router};
use hmac::{Hmac, KeyInit, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use tower::ServiceExt;

pub const PASSWORD: &str = "correcthorsebattery";

// ── Εφαρμογή ────────────────────────────────────────────────────────────────

pub async fn test_state(
    admin_email: Option<&str>,
    google: Option<GoogleOAuthConfig>,
    email: Option<EmailConfig>,
) -> (AppState, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("tempdir");
    let mut state = build_state(
        dir.path().join("anabasis-test.db"),
        admin_email.map(str::to_string),
        google,
        email,
    )
    .await
    .expect("build_state");
    state.password_signup = true;
    (state, dir)
}

pub async fn test_app(admin_email: Option<&str>) -> (Router, AppState, tempfile::TempDir) {
    let (state, dir) = test_state(admin_email, None, None).await;
    (router(state.clone()), state, dir)
}

pub fn email_config() -> EmailConfig {
    EmailConfig {
        host: "127.0.0.1".into(),
        port: 1,
        username: "test@example.com".into(),
        password: "test-pass".into(),
        from: "Anabasis <no-reply@example.com>".into(),
        public_url: "https://anabasis.axonos.dev".into(),
    }
}

/// Server που «στέλνει» email: μαζεύονται στο `state.outbox`.
pub async fn test_app_with_email() -> (Router, AppState, tempfile::TempDir) {
    let (mut state, dir) = test_state(None, None, Some(email_config())).await;
    state.outbox = Some(Default::default());
    (router(state.clone()), state, dir)
}

pub fn sent_mail(state: &AppState) -> Vec<Mail> {
    state.outbox.as_ref().unwrap().lock().unwrap().clone()
}

/// Τα έξι ψηφία από το θέμα του τελευταίου email.
pub fn last_code(state: &AppState) -> String {
    let mail = sent_mail(state).pop().expect("ένα email");
    let digits: String = mail
        .subject
        .chars()
        .filter(char::is_ascii_digit)
        .take(6)
        .collect();
    assert_eq!(digits.len(), 6, "{}", mail.subject);
    digits
}

// ── Κλήσεις ─────────────────────────────────────────────────────────────────

pub async fn call(
    app: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    call_in(app, method, uri, token, None, body).await
}

/// Σαν την `call`, από εφαρμογή που είναι στη γλώσσα `lang`.
pub async fn call_in(
    app: &Router,
    method: &str,
    uri: &str,
    token: Option<&str>,
    lang: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("cf-connecting-ip", "203.0.113.7")
        .header("content-type", "application/json");
    if let Some(t) = token {
        builder = builder.header("authorization", format!("Bearer {t}"));
    }
    if let Some(lang) = lang {
        builder = builder.header("accept-language", lang);
    }
    let body_bytes = body
        .map(|v| serde_json::to_vec(&v).unwrap())
        .unwrap_or_default();
    let req = builder.body(Body::from(body_bytes)).unwrap();

    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = axum::body::to_bytes(res.into_body(), usize::MAX)
        .await
        .unwrap();
    let value: Value = if bytes.is_empty() {
        json!(null)
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    (status, value)
}

pub async fn post(app: &Router, uri: &str, body: Value) -> (StatusCode, Value) {
    call(app, "POST", uri, None, Some(body)).await
}

/// Σαν την `call`, αλλά με ρητό `CF-Connecting-IP` — ώστε τα rate-limit tests
/// να ελέγχουν per-IP buckets (ο governor κλειδώνει στο CF-Connecting-IP).
pub async fn call_ip(app: &Router, method: &str, uri: &str, ip: &str) -> StatusCode {
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .header("cf-connecting-ip", ip)
        .header("content-type", "application/json")
        .body(Body::empty())
        .unwrap();
    app.clone().oneshot(req).await.unwrap().status()
}

pub async fn signup(app: &Router, email: &str, password: &str) -> (StatusCode, Value) {
    post(
        app,
        "/api/auth/signup",
        json!({ "email": email, "password": password }),
    )
    .await
}

pub async fn login(app: &Router, email: &str, password: &str) -> (StatusCode, Value) {
    post(
        app,
        "/api/auth/login",
        json!({ "email": email, "password": password }),
    )
    .await
}

/// Νέος λογαριασμός: `(token, account_id)`.
pub async fn new_account(app: &Router, email: &str) -> (String, String) {
    let (status, body) = signup(app, email, PASSWORD).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    (
        body["token"].as_str().unwrap().to_string(),
        body["account"]["id"].as_str().unwrap().to_string(),
    )
}

pub async fn me(app: &Router, token: &str) -> Value {
    let (status, body) = call(app, "GET", "/api/me", Some(token), None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

/// Μεταφέρει την εγγραφή τόσες μέρες πίσω, σαν να πέρασε ο χρόνος.
pub async fn age_account(state: &AppState, account_id: &str, days: i64) {
    sqlx::query("UPDATE accounts SET created_at = ? WHERE id = ?")
        .bind(anabasis_api::util::iso_days_ago(days))
        .bind(account_id)
        .execute(&state.pool)
        .await
        .unwrap();
}

/// Νέος κωδικός από τον διαχειριστή· γυρίζει ό,τι απάντησε ο server.
pub async fn new_code(app: &Router, admin: &str, body: Value) -> Value {
    let (status, created) = call(app, "POST", "/api/admin/codes", Some(admin), Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{created}");
    created
}

pub async fn redeem(app: &Router, token: &str, code: &Value) -> (StatusCode, Value) {
    let body = Some(json!({ "code": code["code"] }));
    call(app, "POST", "/api/auth/redeem_code", Some(token), body).await
}

// ── Ψεύτικο Stripe ──────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
pub struct StripeCall {
    pub method: String,
    pub path: String,
    pub params: HashMap<String, String>,
    pub version: String,
}

#[derive(Default)]
pub struct StripeWorld {
    pub subscriptions: HashMap<String, Value>,
    pub invoices: HashMap<String, Value>,
    pub prices: HashMap<String, Value>,
    pub coupons: HashSet<String>,
    /// Ό,τι συνέβη στο Stripe, είτε έφτασε το webhook είτε όχι.
    pub events: Vec<Value>,
    pub calls: Vec<StripeCall>,
    /// Όσο είναι `true`, κάθε αίτημα αποτυγχάνει με 500.
    pub down: bool,
}

#[derive(Clone, Default)]
pub struct FakeStripe(pub Arc<Mutex<StripeWorld>>);

impl FakeStripe {
    pub fn set_subscription(&self, id: &str, value: Value) {
        let mut value = value;
        value["id"] = json!(id);
        self.0
            .lock()
            .unwrap()
            .subscriptions
            .insert(id.to_string(), value);
    }

    /// Event που το Stripe έχει και εμείς δεν λάβαμε.
    pub fn missed_event(&self, id: &str, kind: &str, object: Value) {
        let event = json!({ "id": id, "type": kind, "data": { "object": object } });
        self.0.lock().unwrap().events.push(event);
    }

    pub fn set_down(&self, down: bool) {
        self.0.lock().unwrap().down = down;
    }

    pub fn calls(&self, method: &str, path: &str) -> Vec<StripeCall> {
        let world = self.0.lock().unwrap();
        world
            .calls
            .iter()
            .filter(|call| call.method == method && call.path == path)
            .cloned()
            .collect()
    }

    pub async fn serve(&self) -> String {
        serve(Router::new().fallback(stripe_api).with_state(self.clone())).await
    }
}

/// Ανοίγει έναν router σε ελεύθερη τοπική θύρα και επιστρέφει τη βάση του URL.
pub async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

async fn stripe_api(
    State(stripe): State<FakeStripe>,
    headers: HeaderMap,
    request: AxumRequest,
) -> Response {
    let method = request.method().to_string();
    let path = request.uri().path().trim_start_matches("/v1/").to_string();
    let query = request.uri().query().unwrap_or_default().to_string();
    let body = axum::body::to_bytes(request.into_body(), usize::MAX)
        .await
        .unwrap();
    let raw = format!("{query}&{}", String::from_utf8_lossy(&body));
    let params: HashMap<String, String> = reqwest::Url::parse(&format!("http://x/?{raw}"))
        .unwrap()
        .query_pairs()
        .into_owned()
        .collect();

    let mut world = stripe.0.lock().unwrap();
    world.calls.push(StripeCall {
        method: method.clone(),
        path: path.clone(),
        params,
        version: headers["stripe-version"].to_str().unwrap().to_string(),
    });
    if world.down {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({}))).into_response();
    }
    let missing = || {
        let body = json!({ "error": { "code": "resource_missing" } });
        (StatusCode::NOT_FOUND, Json(body)).into_response()
    };
    let (kind, id) = path.split_once('/').unwrap_or((&path, ""));
    match (method.as_str(), kind) {
        ("POST", "checkout" | "billing_portal") => {
            Json(json!({ "id": "session_1", "url": format!("https://stripe.test/{kind}") }))
                .into_response()
        }
        ("POST", "coupons") => {
            let id = world.calls.last().unwrap().params["id"].clone();
            if world.coupons.insert(id.clone()) {
                Json(json!({ "id": id })).into_response()
            } else {
                let body = json!({ "error": { "code": "resource_already_exists" } });
                (StatusCode::BAD_REQUEST, Json(body)).into_response()
            }
        }
        // Από το νεότερο στο παλιότερο, σε μία σελίδα.
        ("GET", "events") => {
            let events: Vec<_> = world.events.iter().rev().cloned().collect();
            Json(json!({ "data": events, "has_more": false })).into_response()
        }
        ("GET", "prices") => match world.prices.get(id) {
            Some(price) => Json(price.clone()).into_response(),
            None => missing(),
        },
        ("GET", "subscriptions") => match world.subscriptions.get(id) {
            Some(subscription) => Json(subscription.clone()).into_response(),
            None => missing(),
        },
        ("POST", "subscriptions") => {
            let ends = world.calls.last().unwrap().params["cancel_at_period_end"] == "true";
            match world.subscriptions.get_mut(id) {
                Some(subscription) => {
                    subscription["cancel_at_period_end"] = json!(ends);
                    Json(subscription.clone()).into_response()
                }
                None => missing(),
            }
        }
        ("DELETE", "subscriptions") => match world.subscriptions.get_mut(id) {
            Some(subscription) => {
                subscription["status"] = json!("canceled");
                Json(subscription.clone()).into_response()
            }
            None => missing(),
        },
        ("GET", "invoices") => match world.invoices.get(id) {
            Some(invoice) => Json(invoice.clone()).into_response(),
            None => missing(),
        },
        _ => panic!("το ψεύτικο Stripe δεν ξέρει το {method} {path}"),
    }
}

/// Server με πληρωμές, υποχρεωτική συνδρομή και δοκιμή 14 ημερών.
pub async fn test_app_with_billing() -> (Router, AppState, FakeStripe, tempfile::TempDir) {
    let (mut state, dir) = test_state(Some("admin@example.com"), None, None).await;
    let stripe = FakeStripe::default();
    let plan = |id: &str, kind, amount| PlanConfig {
        id: id.into(),
        price_id: format!("price_{id}"),
        kind,
        amount,
    };
    state.billing = Some(BillingConfig {
        secret_key: "sk_test".into(),
        webhook_secret: "whsec_test".into(),
        public_url: "https://anabasis.test".into(),
        plans: vec![
            plan("monthly", PlanKind::Subscription, 299),
            plan("yearly", PlanKind::Subscription, 1999),
            plan("founding", PlanKind::Lifetime, 1499),
            plan("standard", PlanKind::Lifetime, 2999),
        ],
        founding_limit: 250,
        managed_payments: false,
        api_base: stripe.serve().await,
    });
    state.access = AccessPolicy {
        require_plan: true,
        trial_days: 14,
        plans_from: PlansFrom::Always,
    };
    state.seller = Some(Seller {
        name: "Δοκιμή Πωλητής".into(),
        address: "Οδός Δοκιμής 1, 74100 Ρέθυμνο".into(),
        phone: "2831000000".into(),
        vat: "123456783".into(),
        gemi: "000000000000".into(),
    });
    (router(state.clone()), state, stripe, dir)
}

/// Στέλνει ένα υπογεγραμμένο event, όπως το Stripe.
pub async fn stripe_event(app: &Router, id: &str, kind: &str, object: Value) -> StatusCode {
    let body = serde_json::to_vec(&json!({
        "id": id, "type": kind, "data": { "object": object }
    }))
    .unwrap();
    let timestamp = anabasis_api::util::now().unix_timestamp();
    let signature = sign_stripe("whsec_test", timestamp, &body);
    post_stripe_webhook(app, timestamp, &signature, &body).await
}

pub fn sign_stripe(secret: &str, timestamp: i64, body: &[u8]) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).unwrap();
    mac.update(format!("{timestamp}.").as_bytes());
    mac.update(body);
    mac.finalize()
        .into_bytes()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub async fn post_stripe_webhook(
    app: &Router,
    timestamp: i64,
    signature: &str,
    body: &[u8],
) -> StatusCode {
    let req = Request::builder()
        .method("POST")
        .uri("/api/billing/webhook")
        .header("cf-connecting-ip", "203.0.113.7")
        .header("content-type", "application/json")
        .header("stripe-signature", format!("t={timestamp},v1={signature}"))
        .body(Body::from(body.to_vec()))
        .unwrap();
    app.clone().oneshot(req).await.unwrap().status()
}
