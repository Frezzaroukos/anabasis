//! Πληρωμές απέναντι σε ένα ψεύτικο Stripe: κανένα test δεν βγαίνει στο δίκτυο.

mod common;

use anabasis_api::access::PlansFrom;
use anabasis_api::app::router;
use anabasis_api::util::{format_iso, now, parse_iso};
use anabasis_api::{purchase_notice, trial_notice, withdrawal};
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
    let names: Vec<_> = ids
        .iter()
        .map(|plan| plan["id"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["monthly", "yearly", "founding", "standard"]);
    assert_eq!(ids[0]["kind"], "subscription");
    assert_eq!(ids[1]["kind"], "subscription");
    assert_eq!(ids[2]["remaining"], 250);
    assert_eq!(ids[3]["amount"], 2999);
    assert_eq!(config["opens_at"], Value::Null);
}

/// Η εφαρμογή δεν γράφει ποτέ άλλο ποσό από αυτό που θα χρεωθεί.
#[tokio::test]
async fn amounts_come_from_stripe_and_wrong_prices_are_not_sold() {
    let (_, state, stripe, _dir) = test_app_with_billing().await;
    let price = |amount: i64, interval: Option<&str>| {
        let recurring = interval.map(|interval| json!({ "interval": interval }));
        json!({ "active": true, "currency": "eur", "unit_amount": amount, "recurring": recurring })
    };
    let check = || async {
        let mut billing = state.billing.clone().unwrap();
        billing.check_prices(&state).await;
        let plans = billing.plans.into_iter();
        plans.map(|p| (p.id, p.amount)).collect::<Vec<_>>()
    };
    let set = |name: &str, value: Value| {
        let mut world = stripe.0.lock().unwrap();
        world.prices.insert(format!("price_{name}"), value);
    };
    set("monthly", price(499, Some("month")));
    set("yearly", price(2999, Some("year")));
    set("founding", price(4999, None));
    let expected = [("monthly", 499), ("yearly", 2999), ("founding", 4999)];
    let expected = expected.map(|(id, amount)| (id.to_string(), amount));
    assert_eq!(
        check().await,
        expected,
        "το standard δεν υπάρχει στο Stripe"
    );

    let mut dollars = price(499, Some("month"));
    dollars["currency"] = json!("usd");
    let mut archived = price(499, Some("month"));
    archived["active"] = json!(false);
    for wrong in [
        dollars,
        archived,
        price(499, Some("year")),
        price(499, None),
    ] {
        set("monthly", wrong);
        assert_eq!(check().await, expected[1..]);
    }

    stripe.set_down(true);
    let kept = check().await;
    assert_eq!(kept.len(), 4, "χωρίς απάντηση κρατά ό,τι ορίστηκε");
    assert_eq!(kept[0].1, 299);
}

#[tokio::test]
async fn nothing_is_sold_before_the_plans_open() {
    let (_, mut state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = {
        let app = router(state.clone());
        new_account(&app, "early@example.com").await
    };
    age_account(&state, &id, 200).await;
    // Στο Stripe υπάρχει ακόμα μόνο ένα παλιό, ακριβότερο μηνιαίο.
    let billing = state.billing.as_mut().unwrap();
    let sold = billing.plans.clone();
    billing.plans.retain(|plan| plan.id == "monthly");
    billing.plans[0].amount = 1099;

    let opening = now() + time::Duration::days(10);
    for (plans_from, opens_at) in [
        (PlansFrom::Date(opening), json!(format_iso(opening))),
        (PlansFrom::Later, Value::Null),
    ] {
        state.access.plans_from = plans_from;
        let app = router(state.clone());
        let (_, config) = call(&app, "GET", "/api/billing/config", None, None).await;
        assert_eq!(config["enabled"], false);
        assert_eq!(config["opens_at"], opens_at);
        let shown = config["plans"].as_array().unwrap().iter();
        let shown: Vec<_> = shown.map(|p| (&p["id"], &p["amount"])).collect();
        assert_eq!(
            shown,
            [
                (&json!("monthly"), &json!(499)),
                (&json!("yearly"), &json!(2999)),
                (&json!("founding"), &json!(4999)),
                (&json!("standard"), &json!(9999)),
            ],
            "οι τιμές που ανακοινώσαμε, όχι οι παλιές του Stripe"
        );
        let (status, body) = checkout(&app, &token, "yearly").await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], "payments_closed");
        assert_eq!(me(&app, &token).await["access"]["level"], "open");
    }
    assert!(stripe.calls("POST", "checkout/sessions").is_empty());

    // Τη μέρα που ανοίγουν αρχίζει η δοκιμή και για τους παλιούς.
    state.billing.as_mut().unwrap().plans = sold;
    state.access.plans_from = PlansFrom::Date(now() - time::Duration::days(1));
    let app = router(state.clone());
    let access = me(&app, &token).await["access"].clone();
    assert_eq!(access["level"], "trial");
    let left = unix(&access["until"]) - now().unix_timestamp();
    assert!((12 * DAY..=13 * DAY).contains(&left), "{left}");
    assert_eq!(checkout(&app, &token, "yearly").await.0, StatusCode::OK);
}

/// Ποιο πακέτο έχει το ξέρει η τιμή, ακόμα κι αν άλλαξε μέσα από τη σελίδα του Stripe.
#[tokio::test]
async fn the_yearly_plan_is_recognised_from_its_price() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    assert_eq!(me(&app, &token).await["subscription"]["plan"], "monthly");

    let mut changed = subscription(&id, "active", "paid", in_days(365));
    changed["metadata"]["plan"] = json!("monthly");
    changed["items"]["data"][0]["price"] = json!({ "id": "price_yearly" });
    stripe.set_subscription("sub_1", changed);
    let invoice = paid_invoice("in_2", "pi_2");
    stripe_event(&app, "evt_paid_2", "invoice.paid", invoice).await;
    let account = me(&app, &token).await;
    assert_eq!(account["subscription"]["plan"], "yearly");
    assert!(unix(&account["plan_expires_at"]) > in_days(360));
    let booked: Vec<String> = sqlx::query_scalar(
        "SELECT plan FROM billing_events WHERE payment_intent IS NOT NULL ORDER BY created_at, rowid",
    )
    .fetch_all(&state.pool)
    .await
    .unwrap();
    assert_eq!(booked, ["monthly", "yearly"]);

    // Χωρίς γνωστή τιμή μετρά το όνομα της αγοράς, αλλιώς το μηνιαίο.
    for (metadata, expected) in [(json!("yearly"), "yearly"), (json!("gone"), "monthly")] {
        let mut other = subscription(&id, "active", "paid", in_days(365));
        other["metadata"]["plan"] = metadata;
        stripe.set_subscription("sub_1", other);
        let event = json!({ "id": "sub_1" });
        let kind = "customer.subscription.updated";
        stripe_event(&app, &format!("evt_{expected}"), kind, event).await;
        assert_eq!(me(&app, &token).await["subscription"]["plan"], expected);
    }
}

#[tokio::test]
async fn the_trial_reminder_is_sent_once_and_only_when_it_helps() {
    let (app, mut state, _stripe, _dir) = test_app_with_billing().await;
    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    // Μέρες από την εγγραφή → δοκιμή 14 ημερών, ειδοποίηση στις 3 τελευταίες.
    for (name, days) in [
        ("fresh", 5),
        ("ending", 12),
        ("over", 20),
        ("payer", 12),
        ("gone", 12),
    ] {
        let (token, id) = new_account(&app, &format!("{name}@example.com")).await;
        age_account(&state, &id, days).await;
        call_in(&app, "GET", "/api/me", Some(&token), Some("el"), None).await;
    }
    for change in [
        "UPDATE accounts SET plan = 'pro', plan_expires_at = NULL WHERE email = 'payer@example.com'",
        "UPDATE accounts SET disabled = 1 WHERE email = 'gone@example.com'",
        "UPDATE accounts SET email_verified_at = created_at",
    ] {
        sqlx::query(change).execute(&state.pool).await.unwrap();
    }

    assert_eq!(trial_notice::send_due(&state).await.unwrap(), 1);
    let mail = sent_mail(&state).pop().unwrap();
    assert_eq!(mail.to, "ending@example.com");
    assert!(
        mail.subject
            .starts_with("Οι δωρεάν μέρες σου τελειώνουν στις"),
        "{}",
        mail.subject
    );
    assert!(mail.text.contains("https://anabasis.axonos.dev/plans"));
    assert_eq!(trial_notice::send_due(&state).await.unwrap(), 0, "μία φορά");

    sqlx::query("UPDATE accounts SET trial_notice_at = NULL")
        .execute(&state.pool)
        .await
        .unwrap();
    let mut quiet = state.clone();
    quiet.access.plans_from = PlansFrom::Later;
    assert_eq!(trial_notice::send_due(&quiet).await.unwrap(), 0);
    let mut open = state.clone();
    open.access.require_plan = false;
    assert_eq!(trial_notice::send_due(&open).await.unwrap(), 0);

    // Αν το email δεν φύγει, ξαναδοκιμάζει την επόμενη ώρα.
    let mut broken = state.clone();
    broken.outbox = None;
    assert_eq!(trial_notice::send_due(&broken).await.unwrap(), 0);
    assert_eq!(trial_notice::send_due(&state).await.unwrap(), 1);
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
        config["plans"][2]["remaining"].as_i64().unwrap()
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

/// Δύο σελίδες πληρωμής ανοιχτές μαζί, επιστροφή του «για πάντα»: έμενε «για πάντα» με την
/// τιμή ενός μήνα.
#[tokio::test]
async fn a_refunded_lifetime_is_gone_even_with_a_newer_payment() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "two-tabs@example.com").await;
    age_account(&state, &id, 60).await;
    let kind = "checkout.session.completed";
    stripe_event(&app, "e1", kind, lifetime_checkout(&id, "standard", 2999)).await;
    stripe.set_subscription("sub_1", subscription(&id, "active", "paid", in_days(30)));
    stripe_event(&app, "e2", kind, subscription_checkout(&id)).await;
    stripe_event(&app, "e3", "invoice.paid", paid_invoice("in_1", "pi_1")).await;
    assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
    assert_eq!(
        stripe.calls("DELETE", "subscriptions/sub_1").len(),
        1,
        "δεν χρεώνεται ξανά"
    );

    stripe_event(
        &app,
        "e4",
        "charge.refunded",
        refund("pi_standard", 2999, 2999),
    )
    .await;
    let access = me(&app, &token).await["access"].clone();
    assert_eq!(access["level"], "pro", "μένει ο μήνας που πλήρωσε");
    assert!(unix(&access["until"]) <= in_days(30));
    stripe_event(&app, "e5", "charge.refunded", refund("pi_1", 299, 299)).await;
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);
}

#[tokio::test]
async fn a_refund_takes_back_what_it_paid_for_and_leaves_the_gift() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let mut ending = subscription(&id, "active", "paid", in_days(30));
    ending["cancel_at_period_end"] = json!(true);
    stripe.set_subscription("sub_1", ending);
    stripe_event(
        &app,
        "e1",
        "customer.subscription.updated",
        json!({ "id": "sub_1" }),
    )
    .await;
    let code = new_code(
        &app,
        &admin,
        json!({ "offer": { "kind": "days", "days": 5 } }),
    )
    .await;
    assert_eq!(redeem(&app, &token, &code).await.0, StatusCode::OK);
    let until = unix(&me(&app, &token).await["access"]["until"]);
    assert!((until - in_days(35)).abs() < DAY);

    stripe_event(&app, "e2", "charge.refunded", refund("pi_1", 299, 299)).await;
    let account = me(&app, &token).await;
    assert_eq!(account["access"]["gift"], true);
    assert_eq!(account["plan_source"], "admin");
}

#[tokio::test]
async fn returning_the_lifetime_gives_back_the_year_that_was_paid() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let kind = "checkout.session.completed";
    stripe_event(&app, "e1", kind, lifetime_checkout(&id, "founding", 1499)).await;
    assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
    stripe_event(
        &app,
        "e2",
        "charge.refunded",
        refund("pi_founding", 1499, 1499),
    )
    .await;
    let access = me(&app, &token).await["access"].clone();
    assert_eq!(access["level"], "pro");
    assert!((unix(&access["until"]) - in_days(30)).abs() < DAY);
}

#[tokio::test]
async fn a_refund_that_arrives_before_its_purchase_still_counts() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "backwards@example.com").await;
    age_account(&state, &id, 60).await;
    stripe_event(
        &app,
        "e1",
        "charge.refunded",
        refund("pi_founding", 1499, 1499),
    )
    .await;
    let kind = "checkout.session.completed";
    stripe_event(&app, "e2", kind, lifetime_checkout(&id, "founding", 1499)).await;
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);
    let (_, config) = call(&app, "GET", "/api/billing/config", None, None).await;
    assert_eq!(config["plans"][2]["remaining"], 250);
}

#[tokio::test]
async fn refunding_an_old_month_leaves_the_running_subscription_alone() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = subscriber(&app, &state, &stripe).await;
    stripe_event(&app, "e1", "invoice.paid", paid_invoice("in_2", "pi_2")).await;
    stripe_event(&app, "e2", "charge.refunded", refund("pi_1", 299, 299)).await;
    assert!(stripe.calls("DELETE", "subscriptions/sub_1").is_empty());
    assert_eq!(me(&app, &token).await["access"]["level"], "pro");
}

/// Ο υπολογιστής ήταν κλειστός και το Stripe σταμάτησε να ξαναπροσπαθεί.
#[tokio::test]
async fn a_payment_whose_webhook_never_came_is_found_anyway() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "unlucky@example.com").await;
    age_account(&state, &id, 60).await;
    stripe.set_subscription("sub_1", subscription(&id, "active", "paid", in_days(30)));
    let kind = "checkout.session.completed";
    stripe.missed_event("evt_a", kind, subscription_checkout(&id));
    stripe.missed_event("evt_b", "invoice.paid", paid_invoice("in_1", "pi_1"));
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);

    // Πατά ξανά «πληρωμή»: δεν ανοίγει δεύτερη χρέωση, ανοίγει η εφαρμογή.
    let (status, body) = checkout(&app, &token, "monthly").await;
    assert_eq!(
        (status, &body["error"]),
        (StatusCode::CONFLICT, &json!("subscription_exists"))
    );
    assert_eq!(me(&app, &token).await["access"]["level"], "pro");

    // Το webhook που φτάνει αργά δεν μετρά δεύτερη φορά.
    stripe_event(&app, "evt_b", "invoice.paid", paid_invoice("in_1", "pi_1")).await;
    let paid: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM billing_events")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(paid, 1);

    // Ανανέωση που δεν μάθαμε: τη ρωτάμε μόλις περάσει η ημερομηνία.
    let late = format_iso(now() - time::Duration::days(4));
    for change in [
        "UPDATE billing_subscriptions SET current_period_end = ?, paid_through = current_period_end",
        "UPDATE accounts SET plan_expires_at = ?",
    ] {
        sqlx::query(change).bind(&late).execute(&state.pool).await.unwrap();
    }
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);
    anabasis_api::billing::refresh_overdue(&state)
        .await
        .unwrap();
    assert_eq!(me(&app, &token).await["access"]["level"], "pro");
}

#[tokio::test]
async fn deleting_an_account_stops_even_a_subscription_we_never_heard_of() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "leaving@example.com").await;
    stripe.set_subscription("sub_1", subscription(&id, "active", "paid", in_days(30)));
    stripe.missed_event(
        "evt_a",
        "checkout.session.completed",
        subscription_checkout(&id),
    );
    let body = json!({ "confirm_email": "leaving@example.com", "proof": { "password": PASSWORD } });
    let uri = "/api/auth/delete_account";
    assert_eq!(
        call(&app, "POST", uri, Some(&token), Some(body)).await.0,
        StatusCode::OK
    );
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
}

#[tokio::test]
async fn nobody_pays_two_subscriptions_or_one_without_an_account() {
    let (app, mut state, stripe, _dir) = test_app_with_billing().await;
    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    let mailing = router(state.clone());
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let mut yearly = subscription(&id, "active", "paid", in_days(365));
    yearly["items"]["data"][0]["price"] = json!({ "id": "price_yearly" });
    stripe.set_subscription("sub_2", yearly);
    let updated = "customer.subscription.updated";
    stripe_event(&mailing, "e1", updated, json!({ "id": "sub_2" })).await;
    assert_eq!(
        stripe.calls("DELETE", "subscriptions/sub_1").len(),
        1,
        "μένει η μεγαλύτερη"
    );
    assert!(stripe.calls("DELETE", "subscriptions/sub_2").is_empty());
    assert_eq!(me(&app, &token).await["subscription"]["plan"], "yearly");
    let mail = sent_mail(&state).pop().unwrap();
    assert_eq!(mail.to, "admin@example.com");
    assert!(mail.text.contains("sub_1"));

    let orphan = subscription("a-deleted-account", "active", "paid", in_days(30));
    stripe.set_subscription("sub_3", orphan);
    stripe_event(&mailing, "e2", updated, json!({ "id": "sub_3" })).await;
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_3").len(), 1);
    assert!(sent_mail(&state).pop().unwrap().text.contains("sub_3"));
}

/// Κάτι άλλο που πουλιέται από τον ίδιο λογαριασμό Stripe δεν ανοίγει το Anabasis.
#[tokio::test]
async fn a_subscription_to_something_else_gives_nothing() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, id) = new_account(&app, "clever@example.com").await;
    age_account(&state, &id, 60).await;
    let mut other = subscription(&id, "active", "paid", in_days(30));
    other["metadata"] = json!({});
    other["items"]["data"][0]["price"] = json!({ "id": "price_newsletter" });
    stripe.set_subscription("sub_1", other);
    let kind = "checkout.session.completed";
    stripe_event(&app, "e1", kind, subscription_checkout(&id)).await;
    assert_eq!(me(&app, &token).await["access"]["allowed"], false);
}

#[tokio::test]
async fn a_payment_page_closes_after_half_an_hour() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = new_account(&app, "slow@example.com").await;
    checkout(&app, &token, "founding").await;
    let session = stripe
        .calls("POST", "checkout/sessions")
        .pop()
        .unwrap()
        .params;
    let left = session["expires_at"].parse::<i64>().unwrap() - now().unix_timestamp();
    assert!((30 * 60..=33 * 60).contains(&left), "{left}");
}

/// Με δώρο που λήγει θα πλήρωνε κάθε μήνα κάτι που του χαρίστηκε.
#[tokio::test]
async fn a_subscriber_gets_a_gift_only_for_good() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (token, id) = subscriber(&app, &state, &stripe).await;
    let uri = format!("/api/admin/users/{id}/plan");
    let give = |body: Value| call(&app, "POST", &uri, Some(&admin), Some(body));
    let (status, err) = give(json!({ "plan": "pro", "days": 30 })).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(err["error"], "subscription_active");
    assert_eq!(me(&app, &token).await["access"]["gift"], false);
    assert!(stripe.calls("DELETE", "subscriptions/sub_1").is_empty());

    let (status, _) = give(json!({ "plan": "pro", "indefinite": true })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
    assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
}

#[tokio::test]
async fn deleting_an_account_first_stops_the_charges() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (token, _) = subscriber(&app, &state, &stripe).await;
    let uri = "/api/auth/delete_account";
    let confirm = || {
        let proof = json!({ "password": PASSWORD });
        Some(json!({ "confirm_email": "subscriber@example.com", "proof": proof }))
    };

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
    let (token, id) = new_account(&app, "once@example.com").await;
    let kind = "checkout.session.completed";
    let sold = || async {
        let (_, config) = call(&app, "GET", "/api/billing/config", None, None).await;
        250 - config["plans"][2]["remaining"].as_i64().unwrap()
    };

    // Κάτι άλλο που πουλιέται από τον ίδιο λογαριασμό Stripe δεν δίνει πρόσβαση.
    let other = lifetime_checkout(&id, "poster", 700);
    let status = stripe_event(&app, "evt_0", kind, other).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me(&app, &token).await["plan"], "free");

    for _ in 0..2 {
        let bought = lifetime_checkout(&id, "founding", 1499);
        let status = stripe_event(&app, "evt_1", kind, bought).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(me(&app, &token).await["access"]["level"], "lifetime");
        assert_eq!(sold().await, 1);
    }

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

/* ─────────── Υπαναχώρηση και επιβεβαίωση αγοράς ─────────── */

struct Shop {
    /// Με email που μαζεύονται στο `outbox`.
    app: Router,
    /// Ίδια βάση χωρίς email: μόνο εκεί γίνεται εγγραφή με σκέτο κωδικό.
    door: Router,
    state: anabasis_api::app::AppState,
    stripe: FakeStripe,
    _dir: tempfile::TempDir,
}

async fn shop() -> Shop {
    let (door, mut state, stripe, _dir) = test_app_with_billing().await;
    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    let app = router(state.clone());
    Shop {
        app,
        door,
        state,
        stripe,
        _dir,
    }
}

/// Γράφτηκε μέσα στη δοκιμή: η κάρτα δεν έχει χρεωθεί ακόμα.
async fn trial_subscriber(door: &Router, app: &Router, stripe: &FakeStripe) -> (String, String) {
    let (token, id) = new_account(door, "early@example.com").await;
    let trialing = subscription(&id, "trialing", "paid", in_days(14));
    stripe.set_subscription("sub_1", trialing);
    let mut session = subscription_checkout(&id);
    session["payment_status"] = json!("no_payment_required");
    session["amount_total"] = json!(0);
    let status = stripe_event(app, "evt_1", "checkout.session.completed", session).await;
    assert_eq!(status, StatusCode::OK);
    (token, id)
}

fn statement(email: &str) -> Value {
    json!({ "name": "Άννα Παπά", "email": email, "plan": "monthly", "lang": "el" })
}

#[tokio::test]
async fn withdrawing_in_the_trial_means_no_charge_at_its_end() {
    let shop = shop().await;
    let (app, state, stripe) = (&shop.app, &shop.state, &shop.stripe);
    let (token, _) = trial_subscriber(&shop.door, app, stripe).await;

    let body = Some(statement("early@example.com"));
    let (status, receipt) = call(
        app,
        "POST",
        "/api/billing/withdrawal",
        Some(&token),
        body.clone(),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{receipt}");
    assert_eq!(receipt["subscription_stopped"], true);
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
    let account = me(app, &token).await;
    assert_eq!(account["subscription"]["status"], "canceled");
    assert_eq!(account["access"]["allowed"], true, "οι δωρεάν μέρες μένουν");
    let mail = sent_mail(state);
    let to_customer = mail
        .iter()
        .find(|m| m.subject.contains("υπαναχώρησή"))
        .unwrap();
    assert!(to_customer.text.contains("δεν θα σε χρεώσει ξανά"));
    assert!(!to_customer.text.contains("κάποιος άλλος"));

    let (_, again) = call(app, "POST", "/api/billing/withdrawal", Some(&token), body).await;
    assert_eq!(again["id"], receipt["id"]);
    assert_eq!(again["subscription_stopped"], true);
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
}

/// Χωρίς σύνδεση δεν ξέρουμε ποιος το έστειλε: κόβεται μόνο ό,τι μπορεί να γυρίσει πίσω.
#[tokio::test]
async fn a_statement_without_signing_in_only_stops_the_renewal() {
    let shop = shop().await;
    let (app, state, stripe) = (&shop.app, &shop.state, &shop.stripe);
    let (token, _) = subscriber(&shop.door, state, stripe).await;

    let (status, receipt) = post(
        app,
        "/api/billing/withdrawal",
        statement("subscriber@example.com"),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{receipt}");
    assert_eq!(receipt["subscription_stopped"], true);
    assert!(stripe.calls("DELETE", "subscriptions/sub_1").is_empty());
    let call = &stripe.calls("POST", "subscriptions/sub_1")[0];
    assert_eq!(call.params["cancel_at_period_end"], "true");
    let account = me(app, &token).await;
    assert_eq!(account["subscription"]["cancel_at_period_end"], true);
    assert_eq!(account["access"]["allowed"], true);
    let mail = sent_mail(state);
    assert!(mail.iter().any(|m| m.text.contains("κάποιος άλλος")));
}

#[tokio::test]
async fn a_statement_for_an_address_without_a_subscription_says_nothing_about_one() {
    let shop = shop().await;
    let (app, stripe) = (&shop.app, &shop.stripe);
    let (_, receipt) = post(
        app,
        "/api/billing/withdrawal",
        statement("nobody@example.com"),
    )
    .await;
    assert_eq!(receipt["subscription_stopped"], false);
    assert_eq!(receipt["emailed"], true);
    assert!(stripe.calls("GET", "events").is_empty());
}

#[tokio::test]
async fn when_stripe_does_not_answer_the_statement_counts_and_the_charge_stops_later() {
    let shop = shop().await;
    let (app, state, stripe) = (&shop.app, &shop.state, &shop.stripe);
    let (token, _) = trial_subscriber(&shop.door, app, stripe).await;
    stripe.set_down(true);
    let body = Some(statement("early@example.com"));
    let (status, receipt) = call(app, "POST", "/api/billing/withdrawal", Some(&token), body).await;
    assert_eq!(status, StatusCode::OK, "{receipt}");
    assert_eq!(receipt["subscription_stopped"], false);

    withdrawal::retry_stopping(state).await.unwrap();
    assert_eq!(me(app, &token).await["subscription"]["status"], "trialing");
    stripe.set_down(false);
    withdrawal::retry_stopping(state).await.unwrap();
    assert_eq!(me(app, &token).await["subscription"]["status"], "canceled");
    withdrawal::retry_stopping(state).await.unwrap();
    assert_eq!(stripe.calls("DELETE", "subscriptions/sub_1").len(), 1);
}

#[tokio::test]
async fn every_purchase_is_confirmed_once_with_all_it_needs() {
    let shop = shop().await;
    let (app, state, stripe) = (&shop.app, &shop.state, &shop.stripe);
    // Όποιος αγοράζει έχει ήδη διαλέξει γλώσσα στην εφαρμογή.
    sqlx::query("CREATE TRIGGER greek AFTER INSERT ON accounts BEGIN UPDATE accounts SET lang = 'el' WHERE id = NEW.id; END")
        .execute(&state.pool)
        .await
        .unwrap();
    trial_subscriber(&shop.door, app, stripe).await;
    let confirmations = || -> Vec<_> {
        let all = sent_mail(state);
        all.into_iter()
            .filter(|m| m.subject == "Η αγορά σου στο Anabasis" || m.subject.contains("purchase"))
            .collect()
    };
    let mail = confirmations();
    assert_eq!(mail.len(), 1);
    let first =
        anabasis_api::util::parse_iso(&format_iso(now() + time::Duration::days(14))).unwrap();
    let day = format!(
        "{}/{}/{}",
        first.day(),
        u8::from(first.month()),
        first.year()
    );
    for needed in [
        "2,99 € τον μήνα, τελική, με κάθε φόρο",
        "Πλήρωσες τώρα: 0,00 €",
        &format!("Πρώτη χρέωση: {day}"),
        "ανανεώνεται μέχρι να την ακυρώσεις",
        "https://anabasis.axonos.dev/withdraw",
        "Δοκιμή Πωλητής, Οδός Δοκιμής 1, 74100 Ρέθυμνο",
        "ΑΦΜ 123456783",
        "αρ. ΓΕΜΗ 000000000000",
        "εγγύηση",
    ] {
        assert!(
            mail[0].text.contains(needed),
            "λείπει: {needed}\n{}",
            mail[0].text
        );
        assert!(
            mail[0].html.contains(needed.rsplit(": ").next().unwrap()),
            "λείπει από το html: {needed}"
        );
    }

    // Το ίδιο checkout ξανάρχεται με άλλο event, και ο ωριαίος έλεγχος ξανατρέχει.
    let id = account_id(state, "early@example.com").await;
    let mut session = subscription_checkout(&id);
    session["amount_total"] = json!(0);
    stripe_event(app, "evt_again", "checkout.session.completed", session).await;
    purchase_notice::send_due(state).await.unwrap();
    assert_eq!(confirmations().len(), 1);

    let mut forever = lifetime_checkout(&id, "founding", 1499);
    forever["created"] = json!(now().unix_timestamp());
    stripe_event(app, "evt_forever", "checkout.session.completed", forever).await;
    let mail = confirmations();
    assert_eq!(mail.len(), 2);
    assert!(mail[1].text.contains("Πλήρωσες τώρα: 14,99 €"));
    assert!(mail[1].text.contains("Δεν ανανεώνεται τίποτα"));
    assert!(!mail[1].text.contains("Επόμενη χρέωση"));
}

async fn account_id(state: &anabasis_api::app::AppState, email: &str) -> String {
    sqlx::query_scalar("SELECT id FROM accounts WHERE email = ?")
        .bind(email)
        .fetch_one(&state.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_confirmation_that_could_not_leave_waits_and_an_old_purchase_stays_quiet() {
    let (_, mut state, stripe, _dir) = test_app_with_billing().await;
    let app = router(state.clone());
    let (_, id) = trial_subscriber(&app, &app, &stripe).await;
    let mut old = lifetime_checkout(&id, "founding", 1499);
    old["created"] = json!(in_days(-10));
    stripe_event(&app, "evt_old", "checkout.session.completed", old).await;

    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    assert_eq!(purchase_notice::send_due(&state).await.unwrap(), 1);
    assert_eq!(purchase_notice::send_due(&state).await.unwrap(), 0);
}

#[tokio::test]
async fn nothing_is_sold_without_saying_who_sells() {
    let (_, mut state, stripe, _dir) = test_app_with_billing().await;
    let (_, config) = call(
        &router(state.clone()),
        "GET",
        "/api/billing/config",
        None,
        None,
    )
    .await;
    assert_eq!(config["enabled"], true);
    assert_eq!(config["seller"]["vat"], "123456783");

    state.seller = None;
    let app = router(state);
    let (_, config) = call(&app, "GET", "/api/billing/config", None, None).await;
    assert_eq!(config["enabled"], false);
    assert_eq!(config["seller"], Value::Null);
    let (token, _) = new_account(&app, "buyer@example.com").await;
    let (status, body) = checkout(&app, &token, "monthly").await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert!(stripe.calls("POST", "checkout/sessions").is_empty());
}
