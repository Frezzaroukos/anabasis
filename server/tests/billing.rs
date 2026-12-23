//! Πληρωμές απέναντι σε ένα ψεύτικο Stripe: κανένα test δεν βγαίνει στο δίκτυο.

mod common;

use anabasis_api::app::router;
use anabasis_api::util::{now, parse_iso};
use axum::http::StatusCode;
use axum::Router;
use common::*;
use serde_json::{json, Value};

const DAY: i64 = 86_400;

fn in_days(days: i64) -> i64 {
    now().unix_timestamp() + days * DAY
}

fn unix(value: &Value) -> i64 {
    parse_iso(value.as_str().expect("ημερομηνία"))
        .unwrap()
        .unix_timestamp()
}

/// Συνδρομή όπως τη δίνει το Stripe από την έκδοση basil και μετά.
fn subscription(account: &str, status: &str, invoice: &str, period_end: i64) -> Value {
    json!({
        "status": status,
        "customer": "cus_1",
        "cancel_at_period_end": false,
        "metadata": { "account_id": account },
        "items": { "data": [{ "current_period_end": period_end }] },
        "latest_invoice": { "id": "in_1", "status": invoice }
    })
}

fn subscription_checkout(account: &str) -> Value {
    json!({
        "id": "cs_1", "mode": "subscription", "status": "complete",
        "payment_status": "paid", "client_reference_id": account,
        "customer": "cus_1", "subscription": "sub_1",
        "metadata": { "account_id": account, "plan": "monthly", "days": "31" }
    })
}

fn lifetime_checkout(account: &str, plan: &str, amount: i64) -> Value {
    json!({
        "id": format!("cs_{plan}"), "mode": "payment", "payment_status": "paid",
        "client_reference_id": account, "customer": "cus_1",
        "amount_total": amount, "currency": "eur", "payment_intent": format!("pi_{plan}"),
        "metadata": { "account_id": account, "plan": plan }
    })
}

fn paid_invoice(id: &str, payment_intent: &str) -> Value {
    json!({
        "id": id, "amount_paid": 299, "currency": "eur",
        "parent": { "subscription_details": { "subscription": "sub_1" } },
        "payments": { "data": [{ "payment": { "payment_intent": payment_intent } }] }
    })
}

fn refund(payment_intent: &str, refunded: i64, amount: i64) -> Value {
    json!({
        "id": format!("ch_{payment_intent}"), "payment_intent": payment_intent,
        "amount": amount, "amount_refunded": refunded, "refunded": refunded == amount,
        "currency": "eur"
    })
}

async fn checkout(app: &Router, token: &str, plan: &str) -> (StatusCode, Value) {
    let body = Some(json!({ "plan": plan }));
    call(app, "POST", "/api/billing/checkout", Some(token), body).await
}

/// Λογαριασμός μετά τη δοκιμή, με πληρωμένη μηνιαία συνδρομή για 30 μέρες.
async fn subscriber(
    app: &Router,
    state: &anabasis_api::app::AppState,
    stripe: &FakeStripe,
) -> (String, String) {
    let (token, id) = new_account(app, "subscriber@example.com").await;
    age_account(state, &id, 60).await;
    stripe.set_subscription("sub_1", subscription(&id, "active", "paid", in_days(30)));
    let kind = "checkout.session.completed";
    let status = stripe_event(app, "evt_start", kind, subscription_checkout(&id)).await;
    assert_eq!(status, StatusCode::OK);
    let invoice = paid_invoice("in_1", "pi_1");
    let status = stripe_event(app, "evt_paid_1", "invoice.paid", invoice).await;
    assert_eq!(status, StatusCode::OK);
    (token, id)
}

/// Σαν να πέρασαν τόσες μέρες από τη λήξη της πληρωμένης περιόδου.
async fn expire_plan(state: &anabasis_api::app::AppState, id: &str, days_ago: i64) {
    sqlx::query("UPDATE accounts SET plan_expires_at = ? WHERE id = ?")
        .bind(anabasis_api::util::iso_days_ago(days_ago))
        .bind(id)
        .execute(&state.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn config_lists_the_plans_and_the_trial() {
    let (app, _state, _stripe, _dir) = test_app_with_billing().await;
    let (status, config) = call(&app, "GET", "/api/billing/config", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(config["enabled"], true);
    assert_eq!(config["trial_days"], 14);
    let ids: Vec<_> = config["plans"].as_array().unwrap().iter().collect();
    assert_eq!(ids.len(), 3);
    assert_eq!(ids[0]["id"], "monthly");
    assert_eq!(ids[0]["kind"], "subscription");
    assert_eq!(ids[1]["id"], "founding");
    assert_eq!(ids[1]["remaining"], 250);
    assert_eq!(ids[2]["amount"], 2999);
}

#[tokio::test]
async fn everything_is_off_without_a_stripe_key() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, _) = new_account(&app, "off@example.com").await;
    let (_, config) = call(&app, "GET", "/api/billing/config", None, None).await;
    assert_eq!(config["enabled"], false);
    for uri in ["/api/billing/checkout", "/api/billing/portal"] {
        let (status, body) = call(&app, "POST", uri, Some(&token), Some(json!({}))).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body["error"], "billing_not_configured");
    }
    assert_eq!(me(&app, &token).await["access"]["level"], "open");
}

// ── Αγορά ───────────────────────────────────────────────────────────────────

#[tokio::test]
async fn subscribing_during_the_trial_charges_when_the_trial_ends() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "early@example.com").await;
    let (status, body) = checkout(&app, &token, "monthly").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["url"], "https://stripe.test/checkout");

    let call = &stripe.calls("POST", "checkout/sessions")[0];
    let param = |name: &str| call.params.get(name).map(String::as_str);
    assert_eq!(call.version, "2025-03-31.basil");
    assert_eq!(param("mode"), Some("subscription"));
    assert_eq!(param("line_items[0][price]"), Some("price_monthly"));
    assert_eq!(param("client_reference_id"), Some(id.as_str()));
    assert_eq!(
        param("subscription_data[metadata][account_id]"),
        Some(id.as_str())
    );
    assert_eq!(param("customer_email"), Some("early@example.com"));
    assert_eq!(param("invoice_creation[enabled]"), None);
    let trial_end: i64 = param("subscription_data[trial_end]")
        .unwrap()
        .parse()
        .unwrap();
    assert!((trial_end - in_days(14)).abs() < 60);
}

#[tokio::test]
async fn after_the_trial_the_first_charge_is_immediate() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "late@example.com").await;
    // Μία μέρα πριν τη λήξη: το Stripe δεν δέχεται πρώτη χρέωση πιο κοντά από 48 ώρες.
    for days in [13, 60] {
        age_account(&state, &id, days).await;
        assert_eq!(checkout(&app, &token, "monthly").await.0, StatusCode::OK);
        let calls = stripe.calls("POST", "checkout/sessions");
        let params = &calls.last().unwrap().params;
        assert!(!params.contains_key("subscription_data[trial_end]"));
    }
}

#[tokio::test]
async fn managed_payments_drops_what_stripe_refuses_with_it() {
    let (_app, mut state, stripe, _dir) = test_app_with_billing().await;
    for enabled in [false, true] {
        state.billing.as_mut().unwrap().managed_payments = enabled;
        let app = router(state.clone());
        let (token, _) = new_account(&app, &format!("mor-{enabled}@example.com")).await;
        assert_eq!(checkout(&app, &token, "standard").await.0, StatusCode::OK);
        let calls = stripe.calls("POST", "checkout/sessions");
        let params = &calls.last().unwrap().params;
        assert_eq!(params.contains_key("managed_payments[enabled]"), enabled);
        assert_eq!(params.contains_key("invoice_creation[enabled]"), !enabled);
        assert_eq!(
            params.contains_key("custom_text[submit][message]"),
            !enabled
        );
    }
}

#[tokio::test]
async fn a_second_subscription_is_refused_and_sent_to_the_portal() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = subscriber(&app, &state, &stripe).await;
    let (status, body) = checkout(&app, &token, "monthly").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "subscription_exists");

    let (status, body) = call(&app, "POST", "/api/billing/portal", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["url"], "https://stripe.test/billing_portal");
    let portal = &stripe.calls("POST", "billing_portal/sessions")[0];
    assert_eq!(portal.params["customer"], "cus_1");

    // Αν το webhook της λήξης χάθηκε, η αγορά ρωτά το Stripe και προχωρά.
    let ended = subscription("ignored", "canceled", "paid", in_days(-1));
    stripe.set_subscription("sub_1", ended);
    assert_eq!(checkout(&app, &token, "monthly").await.0, StatusCode::OK);
    let calls = stripe.calls("POST", "checkout/sessions");
    let params = &calls.last().unwrap().params;
    assert_eq!(params["customer"], "cus_1");
    assert!(!params.contains_key("customer_email"));
}

#[tokio::test]
async fn an_unfinished_first_payment_does_not_block_another_try() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "retry@example.com").await;
    let half = subscription(&id, "incomplete", "open", in_days(30));
    stripe.set_subscription("sub_1", half);
    let kind = "customer.subscription.created";
    stripe_event(&app, "evt_1", kind, json!({ "id": "sub_1" })).await;
    assert_eq!(me(&app, &token).await["plan"], "free");
    assert_eq!(checkout(&app, &token, "monthly").await.0, StatusCode::OK);
}

#[tokio::test]
async fn lifetime_ends_the_subscription_and_blocks_further_purchases() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = subscriber(&app, &state, &stripe).await;

    // Το Stripe δεν απαντά στην ακύρωση: η πρόσβαση δίνεται, το event ξανάρχεται.
    stripe.set_down(true);
    let kind = "checkout.session.completed";
    let bought = lifetime_checkout(&id, "founding", 1499);
    let status = stripe_event(&app, "evt_life", kind, bought.clone()).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
    stripe.set_down(false);
    let status = stripe_event(&app, "evt_life", kind, bought).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 2);

    let account = me(&app, &token).await;
    assert_eq!(account["access"]["level"], "lifetime");
    assert_eq!(account["subscription"]["status"], "canceled");
    for plan in ["monthly", "standard"] {
        let (status, body) = checkout(&app, &token, plan).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "already_lifetime");
    }
    let (status, _) = call(&app, "POST", "/api/billing/portal", Some(&token), None).await;
    assert_eq!(status, StatusCode::OK, "οι αποδείξεις μένουν διαθέσιμες");
}

#[tokio::test]
async fn founding_closes_when_sold_out() {
    let (_app, mut state, _stripe, _dir) = test_app_with_billing().await;
    state.billing.as_mut().unwrap().founding_limit = 1;
    let app = router(state);
    let (_, first) = new_account(&app, "first@example.com").await;
    let (token, _) = new_account(&app, "second@example.com").await;
    let kind = "checkout.session.completed";
    let bought = lifetime_checkout(&first, "founding", 1499);
    stripe_event(&app, "evt_1", kind, bought).await;
    let (status, body) = checkout(&app, &token, "founding").await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "founding_sold_out");
    assert_eq!(checkout(&app, &token, "standard").await.0, StatusCode::OK);
    let (_, body) = checkout(&app, &token, "nonsense").await;
    assert_eq!(body["error"], "unknown_plan");
}

// ── Κύκλος ζωής συνδρομής ───────────────────────────────────────────────────

#[tokio::test]
async fn a_card_on_file_during_the_trial_shows_as_trialing() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "card@example.com").await;
    let trialing = subscription(&id, "trialing", "paid", in_days(14));
    stripe.set_subscription("sub_1", trialing);
    let mut session = subscription_checkout(&id);
    session["payment_status"] = json!("no_payment_required");
    let kind = "checkout.session.completed";
    let status = stripe_event(&app, "evt_1", kind, session).await;
    assert_eq!(status, StatusCode::OK);

    let account = me(&app, &token).await;
    assert_eq!(account["access"]["level"], "pro");
    assert_eq!(account["subscription"]["status"], "trialing");
    assert!((unix(&account["access"]["until"]) - in_days(14)).abs() < 60);
}

#[tokio::test]
async fn an_unpaid_checkout_gives_nothing() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "unpaid@example.com").await;
    let kind = "checkout.session.completed";

    let open = subscription(&id, "incomplete", "open", in_days(30));
    stripe.set_subscription("sub_1", open);
    stripe_event(&app, "evt_1", kind, subscription_checkout(&id)).await;
    let mut pending = lifetime_checkout(&id, "founding", 1499);
    pending["payment_status"] = json!("unpaid");
    let status = stripe_event(&app, "evt_2", kind, pending).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me(&app, &token).await["plan"], "free");

    // Τα χρήματα έφτασαν αργότερα (τραπεζικό έμβασμα κτλ.).
    let kind = "checkout.session.async_payment_succeeded";
    let paid = lifetime_checkout(&id, "founding", 1499);
    stripe_event(&app, "evt_3", kind, paid).await;
    assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
}

#[tokio::test]
async fn renewal_extends_access_whatever_order_the_events_arrive_in() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let updated = "customer.subscription.updated";
    let object = || json!({ "id": "sub_1" });

    // Νέα περίοδος, απλήρωτη ακόμα: δεν μετρά.
    let open = subscription(&id, "active", "draft", in_days(60));
    stripe.set_subscription("sub_1", open);
    stripe_event(&app, "evt_a", updated, object()).await;
    let until = unix(&me(&app, &token).await["access"]["until"]);
    assert!((until - in_days(30)).abs() < 60);

    let paid = subscription(&id, "active", "paid", in_days(60));
    stripe.set_subscription("sub_1", paid);
    let invoice = paid_invoice("in_2", "pi_2");
    stripe_event(&app, "evt_b", "invoice.paid", invoice).await;
    // Ένα παλιό event που άργησε δεν πειράζει τίποτα.
    stripe_event(&app, "evt_a", updated, object()).await;
    let until = unix(&me(&app, &token).await["access"]["until"]);
    assert!((until - in_days(60)).abs() < 60);
}

#[tokio::test]
async fn a_failed_renewal_has_three_days_and_then_the_wall() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let late = subscription(&id, "past_due", "open", in_days(29));
    stripe.set_subscription("sub_1", late);
    let object = json!({ "id": "sub_1" });
    let kind = "customer.subscription.updated";
    stripe_event(&app, "evt_late", kind, object).await;

    expire_plan(&state, &id, 1).await;
    let account = me(&app, &token).await;
    assert_eq!(account["access"]["allowed"], true);
    assert_eq!(account["subscription"]["status"], "past_due");
    expire_plan(&state, &id, 4).await;
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);
}

#[tokio::test]
async fn cancelling_keeps_the_paid_month_and_nothing_more() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let mut ending = subscription(&id, "active", "paid", in_days(30));
    ending["cancel_at_period_end"] = json!(true);
    stripe.set_subscription("sub_1", ending);
    let object = json!({ "id": "sub_1" });
    let kind = "customer.subscription.updated";
    stripe_event(&app, "evt_cancel", kind, object.clone()).await;
    let account = me(&app, &token).await;
    assert_eq!(account["access"]["allowed"], true);
    assert_eq!(account["subscription"]["cancel_at_period_end"], true);

    let over = subscription(&id, "canceled", "paid", in_days(0));
    stripe.set_subscription("sub_1", over);
    let kind = "customer.subscription.deleted";
    stripe_event(&app, "evt_deleted", kind, object).await;
    expire_plan(&state, &id, 0).await;
    let account = me(&app, &token).await;
    assert_eq!(
        account["access"]["allowed"], false,
        "καμία χάρη μετά την ακύρωση"
    );
    assert_eq!(account["subscription"]["status"], "canceled");
}

#[tokio::test]
async fn stripe_is_asked_to_resend_when_we_could_not_read_the_subscription() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "outage@example.com").await;
    let paid = subscription(&id, "active", "paid", in_days(30));
    stripe.set_subscription("sub_1", paid);
    let kind = "checkout.session.completed";
    stripe.set_down(true);
    let status = stripe_event(&app, "evt_1", kind, subscription_checkout(&id)).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(me(&app, &token).await["plan"], "free");
    stripe.set_down(false);
    let status = stripe_event(&app, "evt_1", kind, subscription_checkout(&id)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me(&app, &token).await["access"]["level"], "pro");
}

#[tokio::test]
async fn events_about_strangers_are_accepted_and_ignored() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let stranger = subscription("no-such-account", "active", "paid", in_days(30));
    stripe.set_subscription("sub_1", stranger);
    let invoice = paid_invoice("in_9", "pi_9");
    for (id, kind, object) in [
        (
            "e1",
            "customer.subscription.updated",
            json!({ "id": "sub_1" }),
        ),
        (
            "e2",
            "customer.subscription.updated",
            json!({ "id": "sub_gone" }),
        ),
        ("e3", "invoice.paid", invoice),
        ("e4", "charge.refunded", refund("pi_unknown", 299, 299)),
        ("e5", "payment_intent.created", json!({ "id": "pi_x" })),
        (
            "e6",
            "checkout.session.completed",
            json!({ "id": "cs_other_product", "payment_status": "paid" }),
        ),
    ] {
        assert_eq!(stripe_event(&app, id, kind, object).await, StatusCode::OK);
    }
}

// ── Επιστροφές, διαγραφή ────────────────────────────────────────────────────

#[tokio::test]
async fn a_full_refund_stops_the_subscription_and_the_access() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = subscriber(&app, &state, &stripe).await;

    let partial = refund("pi_1", 100, 299);
    stripe_event(&app, "evt_partial", "charge.refunded", partial).await;
    assert_eq!(me(&app, &token).await["access"]["level"], "pro");

    let full = refund("pi_1", 299, 299);
    let status = stripe_event(&app, "evt_full", "charge.refunded", full).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
    let account = me(&app, &token).await;
    assert_eq!(account["plan"], "free");
    assert_eq!(account["plan_source"], "refund");
    assert_eq!(account["access"]["allowed"], false);
}

#[tokio::test]
async fn only_a_lost_dispute_counts_as_a_refund() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = subscriber(&app, &state, &stripe).await;
    let dispute = |status: &str| {
        json!({ "id": "dp_1", "payment_intent": "pi_1", "status": status,
                "amount": 299, "currency": "eur" })
    };
    stripe_event(&app, "evt_won", "charge.dispute.closed", dispute("won")).await;
    assert_eq!(me(&app, &token).await["access"]["level"], "pro");
    stripe_event(&app, "evt_lost", "charge.dispute.closed", dispute("lost")).await;
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);
}

#[tokio::test]
async fn refunding_an_old_purchase_does_not_touch_a_newer_one() {
    let (app, _state, _stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "twice@example.com").await;
    let kind = "checkout.session.completed";
    let remaining = || async {
        let (_, config) = call(&app, "GET", "/api/billing/config", None, None).await;
        config["plans"][1]["remaining"].as_i64().unwrap()
    };
    let founding = lifetime_checkout(&id, "founding", 1499);
    stripe_event(&app, "evt_1", kind, founding).await;
    assert_eq!(remaining().await, 249);
    let standard = lifetime_checkout(&id, "standard", 2999);
    stripe_event(&app, "evt_2", kind, standard).await;

    let old = refund("pi_founding", 1499, 1499);
    stripe_event(&app, "evt_3", "charge.refunded", old).await;
    assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
    assert_eq!(remaining().await, 250, "η θέση ελευθερώθηκε");

    let latest = refund("pi_standard", 2999, 2999);
    stripe_event(&app, "evt_4", "charge.refunded", latest).await;
    assert_eq!(me(&app, &token).await["plan"], "free");
}

#[tokio::test]
async fn deleting_an_account_first_stops_the_charges() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = subscriber(&app, &state, &stripe).await;
    let uri = "/api/auth/delete_account";
    let confirm = || Some(json!({ "confirm_email": "subscriber@example.com" }));

    stripe.set_down(true);
    let (status, body) = call(&app, "POST", uri, Some(&token), confirm()).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(body["error"], "billing_provider_error");
    assert_eq!(me(&app, &token).await["plan"], "pro", "τίποτα δεν σβήστηκε");

    stripe.set_down(false);
    let (status, _) = call(&app, "POST", uri, Some(&token), confirm()).await;
    assert_eq!(status, StatusCode::OK);
    let world = stripe.0.lock().unwrap();
    assert_eq!(world.subscriptions["sub_1"]["status"], "canceled");
}

#[tokio::test]
async fn closing_an_account_as_admin_also_stops_the_charges() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (_, id) = subscriber(&app, &state, &stripe).await;
    let uri = format!("/api/admin/users/{id}/disable");
    let body = Some(json!({ "disabled": true }));
    let (status, _) = call(&app, "POST", &uri, Some(&admin), body).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
}

// ── Webhook ─────────────────────────────────────────────────────────────────

#[tokio::test]
async fn the_same_event_counts_once_and_forged_events_never() {
    let (app, _state, _stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "legacy@example.com").await;
    let session = json!({
        "id": "cs_legacy", "client_reference_id": id, "payment_status": "paid",
        "amount_total": 700, "currency": "eur", "metadata": { "days": "60" }
    });
    let kind = "checkout.session.completed";
    assert_eq!(
        stripe_event(&app, "evt_1", kind, session.clone()).await,
        StatusCode::OK
    );
    let first = me(&app, &token).await["plan_expires_at"].clone();
    assert!((unix(&first) - in_days(60)).abs() < 60);
    stripe_event(&app, "evt_1", kind, session).await;
    assert_eq!(me(&app, &token).await["plan_expires_at"], first);

    let forged = br#"{"id":"evt_2","type":"checkout.session.completed"}"#;
    let timestamp = now().unix_timestamp();
    let status = post_stripe_webhook(&app, timestamp, "deadbeef", forged).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_portal_needs_a_payment_first() {
    let (app, _state, _stripe, _dir) = test_app_with_billing().await;
    let (token, _) = new_account(&app, "nobody@example.com").await;
    let (status, body) = call(&app, "POST", "/api/billing/portal", Some(&token), None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"], "no_billing_account");
}
