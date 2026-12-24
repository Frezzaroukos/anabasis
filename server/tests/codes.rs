//! Κωδικοί του διαχειριστή: τι δίνουν, σε ποιον, και τι δεν πρέπει να γίνεται ποτέ.

mod common;

use anabasis_api::access::PlansFrom;
use anabasis_api::app::{router, AppState};
use anabasis_api::trial_notice;
use anabasis_api::util::{format_iso, iso_days_ago, now, parse_iso};
use axum::http::StatusCode;
use axum::Router;
use common::*;
use serde_json::{json, Value};

const DAY: i64 = 86_400;

fn in_days(days: i64) -> String {
    (now() + time::Duration::days(days)).date().to_string()
}

fn days_left(until: &Value) -> i64 {
    let until = parse_iso(until.as_str().expect("ημερομηνία")).unwrap();
    (until - now()).whole_days()
}

async fn invite(app: &Router, state: &AppState, name: &str) -> (String, String) {
    let (token, id) = new_account(app, &format!("{name}@example.com")).await;
    age_account(state, &id, 60).await;
    (token, id)
}

async fn set_plan(app: &Router, admin: &str, id: &str, body: Value) -> (StatusCode, Value) {
    let uri = format!("/api/admin/users/{id}/plan");
    call(app, "POST", &uri, Some(admin), Some(body)).await
}

async fn codes(app: &Router, admin: &str) -> Value {
    call(app, "GET", "/api/admin/codes", Some(admin), None)
        .await
        .1
}

#[tokio::test]
async fn free_until_the_admin_says_otherwise() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, user_id) = invite(&app, &state, "friend").await;
    assert_eq!(me(&app, &user).await["access"]["allowed"], false);

    let code = new_code(
        &app,
        &admin,
        json!({ "offer": { "kind": "open" }, "note": "Φίλος" }),
    )
    .await;
    let uri = format!("/api/auth/codes/{}", code["code"].as_str().unwrap());
    let (status, seen) = call(&app, "GET", &uri, None, None).await;
    assert_eq!((status, seen), (StatusCode::OK, json!({ "kind": "open" })));

    let (_, account) = redeem(&app, &user, &code).await;
    assert_eq!(account["access"]["level"], "lifetime");
    assert_eq!(account["plan_source"], "admin");

    // Τελειώνει σε μια μέρα που διαλέγει ο διαχειριστής…
    let (status, _) = set_plan(
        &app,
        &admin,
        &user_id,
        json!({ "plan": "pro", "until": in_days(7) }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let access = me(&app, &user).await["access"].clone();
    assert_eq!(access["level"], "pro");
    assert!((6..=7).contains(&days_left(&access["until"])));

    // …ή αμέσως, και τότε δεν συνεχίζει κανείς χωρίς να πληρώσει.
    set_plan(&app, &admin, &user_id, json!({ "plan": "free" })).await;
    assert_eq!(me(&app, &user).await["access"]["level"], "expired");
    let (status, body) = call(&app, "GET", "/api/social/friends", Some(&user), None).await;
    assert_eq!(status, StatusCode::PAYMENT_REQUIRED, "{body}");
    let (_, again) = redeem(&app, &user, &code).await;
    assert_eq!(
        again["access"]["level"], "expired",
        "ο ίδιος κωδικός δεν την ξανανοίγει"
    );
}

#[tokio::test]
async fn free_until_a_date_covers_that_whole_day() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, user_id) = invite(&app, &state, "dated").await;
    let day = in_days(20);
    let offer = json!({ "offer": { "kind": "until", "until": day } });
    let code = new_code(&app, &admin, offer.clone()).await;
    let (_, account) = redeem(&app, &user, &code).await;
    assert_eq!(
        account["access"]["until"],
        json!(format!("{day}T20:59:59Z"))
    );

    sqlx::query("UPDATE accounts SET plan_expires_at = ? WHERE id = ?")
        .bind(iso_days_ago(1))
        .bind(&user_id)
        .execute(&state.pool)
        .await
        .unwrap();
    assert_eq!(me(&app, &user).await["access"]["allowed"], false);
}

#[tokio::test]
async fn gift_days_are_not_lost_before_the_plans_open_nor_during_the_trial() {
    let (_, mut state, _stripe, _dir) = test_app_with_billing().await;
    let gift = json!({ "offer": { "kind": "days", "days": 30 }, "max_uses": 5 });
    state.access.plans_from = PlansFrom::Later;
    let app = router(state.clone());
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (early, _) = new_account(&app, "early@example.com").await;
    let code = new_code(&app, &admin, gift).await;
    let (_, account) = redeem(&app, &early, &code).await;
    assert_eq!(account["access"]["level"], "open");

    // Ανοίγουν σήμερα: 14 μέρες δοκιμή και 30 δώρο.
    state.access.plans_from = PlansFrom::Date(now());
    let app = router(state.clone());
    let access = me(&app, &early).await["access"].clone();
    assert_eq!(access["level"], "trial");
    assert!((43..=44).contains(&days_left(&access["until"])), "{access}");

    // Μέσα στη δοκιμή, το δώρο αρχίζει όταν εκείνη τελειώσει.
    let (fresh, _) = new_account(&app, "fresh@example.com").await;
    let (_, account) = redeem(&app, &fresh, &code).await;
    assert_eq!(account["access"]["level"], "pro");
    assert!((43..=44).contains(&days_left(&account["access"]["until"])));
}

#[tokio::test]
async fn a_code_that_gives_nothing_is_not_spent() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let offer = json!({ "offer": { "kind": "until", "until": in_days(10) } });
    let code = new_code(&app, &admin, offer).await;

    let (covered, covered_id) = invite(&app, &state, "covered").await;
    set_plan(
        &app,
        &admin,
        &covered_id,
        json!({ "plan": "pro", "until": in_days(40) }),
    )
    .await;
    let (forever, forever_id) = invite(&app, &state, "forever").await;
    set_plan(
        &app,
        &admin,
        &forever_id,
        json!({ "plan": "pro", "indefinite": true }),
    )
    .await;
    let (payer, payer_id) = invite(&app, &state, "payer").await;
    stripe.set_subscription(
        "sub_1",
        json!({
            "status": "active", "customer": "cus_1", "metadata": { "account_id": payer_id },
            "items": { "data": [{ "current_period_end": now().unix_timestamp() + 5 * DAY }] },
            "latest_invoice": { "status": "paid" }
        }),
    );
    let event = json!({ "id": "sub_1" });
    stripe_event(&app, "evt_1", "customer.subscription.updated", event).await;

    for (token, error) in [
        (&covered, "already_covered"),
        (&forever, "already_lifetime"),
        (&payer, "subscription_active"),
    ] {
        let (status, body) = redeem(&app, token, &code).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"], error);
    }
    assert_eq!(codes(&app, &admin).await[0]["uses"], 0);

    let (user, _) = invite(&app, &state, "user").await;
    assert_eq!(redeem(&app, &user, &code).await.0, StatusCode::OK);
}

#[tokio::test]
async fn one_use_is_one_person_even_at_the_same_moment() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let code = new_code(&app, &admin, json!({ "offer": { "kind": "open" } })).await;
    let mut people = Vec::new();
    for i in 0..4 {
        people.push(invite(&app, &state, &format!("racer{i}")).await.0);
    }
    let (a, b, c, d) = tokio::join!(
        redeem(&app, &people[0], &code),
        redeem(&app, &people[1], &code),
        redeem(&app, &people[2], &code),
        redeem(&app, &people[3], &code),
    );
    let mut results = [a.0, b.0, c.0, d.0];
    results.sort();
    assert_eq!(results[0], StatusCode::OK);
    assert!(results[1..].iter().all(|s| *s == StatusCode::BAD_REQUEST));

    let list = codes(&app, &admin).await;
    assert_eq!(list[0]["uses"], 1);
    assert_eq!(list[0]["used_by"].as_array().unwrap().len(), 1);
    assert_eq!(list[0]["live"], false);
}

#[tokio::test]
async fn wrong_old_and_revoked_codes_all_look_the_same() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, _) = invite(&app, &state, "user").await;
    let offer = json!({ "kind": "open" });
    let revoked = new_code(&app, &admin, json!({ "offer": offer })).await;
    let uri = format!(
        "/api/admin/codes/{}/revoke",
        revoked["id"].as_str().unwrap()
    );
    assert_eq!(
        call(&app, "POST", &uri, Some(&admin), None).await.0,
        StatusCode::OK
    );
    let late = new_code(
        &app,
        &admin,
        json!({ "offer": offer, "redeem_by": in_days(3) }),
    )
    .await;
    sqlx::query("UPDATE comp_codes SET redeem_by = ? WHERE id = ?")
        .bind(iso_days_ago(1))
        .bind(late["id"].as_str())
        .execute(&state.pool)
        .await
        .unwrap();

    for code in [
        &revoked,
        &late,
        &json!({ "code": "ANB-00000-00000" }),
        &json!({ "code": "x" }),
    ] {
        let (status, body) = redeem(&app, &user, code).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "invalid_code");
        let uri = format!("/api/auth/codes/{}", code["code"].as_str().unwrap());
        assert_eq!(
            call(&app, "GET", &uri, None, None).await.1["error"],
            "invalid_code"
        );
    }
    assert_eq!(me(&app, &user).await["access"]["allowed"], false);
}

#[tokio::test]
async fn a_code_works_however_it_is_typed_and_old_ones_still_do() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, admin_id) = new_account(&app, "admin@example.com").await;
    let (user, _) = invite(&app, &state, "typist").await;
    let code = new_code(
        &app,
        &admin,
        json!({ "offer": { "kind": "days", "days": 5 } }),
    )
    .await;
    let spoken = code["code"]
        .as_str()
        .unwrap()
        .to_lowercase()
        .replace('-', " ")
        .replace('0', "o");
    let (status, _) = redeem(&app, &user, &json!({ "code": spoken })).await;
    assert_eq!(status, StatusCode::OK);

    // Κωδικός από την προηγούμενη έκδοση: μεγάλος, με πεζά και κεφαλαία.
    let old = "ANB-aZ3_kLmN0pQrStUvWxYz012345678901234567890-x";
    sqlx::query(
        "INSERT INTO comp_codes (id, code_hash, code_prefix, days, created_by, created_at)
         VALUES ('old', ?, 'ANB-aZ3_', 60, ?, ?)",
    )
    .bind(anabasis_api::auth::sha256_hex(old))
    .bind(&admin_id)
    .bind(iso_days_ago(3))
    .execute(&state.pool)
    .await
    .unwrap();
    let (other, _) = invite(&app, &state, "old").await;
    let (status, account) = redeem(&app, &other, &json!({ "code": old })).await;
    assert_eq!(status, StatusCode::OK);
    assert!((59..=60).contains(&days_left(&account["access"]["until"])));
}

#[tokio::test]
async fn only_the_admin_makes_sees_and_stops_codes() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, _) = invite(&app, &state, "curious").await;
    let body = json!({ "offer": { "kind": "open" } });
    let code = new_code(&app, &admin, body.clone()).await;
    let revoke = format!("/api/admin/codes/{}/revoke", code["id"].as_str().unwrap());
    for (method, uri) in [
        ("GET", "/api/admin/codes"),
        ("POST", "/api/admin/codes"),
        ("POST", &revoke),
    ] {
        assert_eq!(
            call(&app, method, uri, None, Some(body.clone())).await.0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            call(&app, method, uri, Some(&user), Some(body.clone()))
                .await
                .0,
            StatusCode::FORBIDDEN
        );
    }
    // Ο κωδικός δεν ξαναφαίνεται, ούτε στον διαχειριστή.
    let list = codes(&app, &admin).await;
    assert_eq!(list[0]["code"], Value::Null);
    assert_eq!(list[0]["prefix"], code["code"].as_str().unwrap()[..9]);
}

#[tokio::test]
async fn a_discount_reaches_stripe_and_is_spent_once() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, user_id) = invite(&app, &state, "saver").await;
    let discount = |percent: i64, every: bool| json!({ "offer": { "kind": "discount", "percent": percent, "every_payment": every } });
    let first = new_code(&app, &admin, discount(30, false)).await;
    let (status, account) = redeem(&app, &user, &first).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        account["discount"],
        json!({ "percent": 30, "every_payment": false })
    );
    assert_eq!(
        account["access"]["allowed"], false,
        "η έκπτωση δεν ανοίγει την εφαρμογή"
    );

    let checkout = |plan: &str| {
        let body = Some(json!({ "plan": plan }));
        call(&app, "POST", "/api/billing/checkout", Some(&user), body)
    };
    let last = |path: &str| stripe.calls("POST", path).pop().unwrap().params;
    assert_eq!(checkout("yearly").await.0, StatusCode::OK);
    let coupon = last("coupons");
    assert_eq!(coupon["percent_off"], "30");
    assert_eq!(coupon["duration"], "once");
    let session = last("checkout/sessions");
    assert_eq!(session["discounts[0][coupon]"], coupon["id"]);
    assert_eq!(session["metadata[code_id]"], first["id"].as_str().unwrap());

    // Γύρισε χωρίς να πληρώσει: το ίδιο κουπόνι ξανά, όχι λάθος.
    assert_eq!(checkout("yearly").await.0, StatusCode::OK);
    assert_eq!(
        last("checkout/sessions")["discounts[0][coupon]"],
        coupon["id"]
    );

    // Δεύτερος κωδικός, για κάθε πληρωμή: μετρά η μεγαλύτερη έκπτωση.
    let always = new_code(&app, &admin, discount(50, true)).await;
    redeem(&app, &user, &always).await;
    checkout("monthly").await;
    assert_eq!(last("coupons")["duration"], "forever");
    checkout("founding").await;
    assert_eq!(
        last("coupons")["duration"],
        "once",
        "μία πληρωμή είναι όλη κι όλη"
    );

    let paid = json!({
        "id": "cs_1", "mode": "payment", "payment_status": "paid", "client_reference_id": user_id,
        "customer": "cus_1", "amount_total": 2499, "currency": "eur", "payment_intent": "pi_1",
        "metadata": { "account_id": user_id, "plan": "founding", "code_id": always["id"] }
    });
    stripe_event(&app, "evt_1", "checkout.session.completed", paid).await;
    let account = me(&app, &user).await;
    assert_eq!(account["access"]["level"], "lifetime");
    assert_eq!(
        account["discount"]["percent"], 30,
        "μένει μόνο αυτή που δεν ξοδεύτηκε"
    );
    let list = codes(&app, &admin).await;
    assert_eq!(list[0]["used_by"][0]["spent"], true);
}

/// Με δωρεάν μέρες μπροστά, «μόνο στην πρώτη πληρωμή» φτάνει ως εκείνη και όχι πιο πέρα.
#[tokio::test]
async fn a_first_payment_discount_waits_for_the_trial_to_end() {
    let (app, _state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, _) = new_account(&app, "early@example.com").await;
    let offer = json!({ "offer": { "kind": "discount", "percent": 20, "every_payment": false } });
    let code = new_code(&app, &admin, offer).await;
    redeem(&app, &user, &code).await;
    let body = Some(json!({ "plan": "monthly" }));
    call(&app, "POST", "/api/billing/checkout", Some(&user), body).await;
    let coupon = stripe.calls("POST", "coupons").pop().unwrap().params;
    assert_eq!(coupon["duration"], "repeating");
    assert_eq!(coupon["duration_in_months"], "1");
}

#[tokio::test]
async fn a_revoked_discount_is_gone_but_given_access_stays() {
    let (app, state, stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, _) = invite(&app, &state, "user").await;
    let gift = new_code(
        &app,
        &admin,
        json!({ "offer": { "kind": "days", "days": 9 } }),
    )
    .await;
    let offer = json!({ "offer": { "kind": "discount", "percent": 40, "every_payment": true } });
    let discount = new_code(&app, &admin, offer).await;
    for code in [&gift, &discount] {
        assert_eq!(redeem(&app, &user, code).await.0, StatusCode::OK);
        let uri = format!("/api/admin/codes/{}/revoke", code["id"].as_str().unwrap());
        call(&app, "POST", &uri, Some(&admin), None).await;
    }
    let account = me(&app, &user).await;
    assert_eq!(account["discount"], Value::Null);
    assert_eq!(account["access"]["level"], "pro");
    let body = Some(json!({ "plan": "founding" }));
    call(&app, "POST", "/api/billing/checkout", Some(&user), body).await;
    assert!(stripe.calls("POST", "coupons").is_empty());
}

/// Ό,τι πλήρωσε κάποιος δεν κλείνει με ένα κουμπί.
#[tokio::test]
async fn the_admin_cannot_cut_what_was_paid() {
    let (app, state, _stripe, _dir) = test_app_with_billing().await;
    let (admin, _) = new_account(&app, "admin@example.com").await;
    let (user, id) = invite(&app, &state, "payer").await;
    let paid = |expires: Option<String>| {
        sqlx::query("UPDATE accounts SET plan = 'pro', plan_source = 'stripe', plan_expires_at = ? WHERE id = ?")
            .bind(expires)
            .bind(id.clone())
            .execute(&state.pool)
    };
    paid(None).await.unwrap();
    for body in [
        json!({ "plan": "free" }),
        json!({ "plan": "pro", "until": in_days(5) }),
    ] {
        let (status, answer) = set_plan(&app, &admin, &id, body).await;
        assert_eq!(
            (status, &answer["error"]),
            (StatusCode::CONFLICT, &json!("paid_plan"))
        );
    }
    assert_eq!(me(&app, &user).await["access"]["level"], "lifetime");

    let ahead = format_iso(now() + time::Duration::days(20));
    paid(Some(ahead)).await.unwrap();
    let shorter = json!({ "plan": "pro", "until": in_days(5) });
    assert_eq!(
        set_plan(&app, &admin, &id, shorter).await.0,
        StatusCode::CONFLICT
    );
    let longer = json!({ "plan": "pro", "until": in_days(50) });
    assert_eq!(set_plan(&app, &admin, &id, longer).await.0, StatusCode::OK);

    // Συνδρομή που έληξε δεν προστατεύει τίποτα.
    paid(Some(iso_days_ago(5))).await.unwrap();
    assert_eq!(
        set_plan(&app, &admin, &id, json!({ "plan": "free" }))
            .await
            .0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn whoever_has_a_gift_hears_before_it_ends() {
    let (app, mut state, _stripe, _dir) = test_app_with_billing().await;
    state.email = Some(email_config());
    state.outbox = Some(Default::default());
    let (admin, _) = new_account(&app, "admin@example.com").await;
    for (name, days) in [("soon", 2), ("later", 9)] {
        let (_, id) = invite(&app, &state, name).await;
        set_plan(
            &app,
            &admin,
            &id,
            json!({ "plan": "pro", "until": in_days(days) }),
        )
        .await;
    }
    sqlx::query("UPDATE accounts SET email_verified_at = created_at")
        .execute(&state.pool)
        .await
        .unwrap();
    assert_eq!(trial_notice::send_due(&state).await.unwrap(), 1);
    assert_eq!(sent_mail(&state)[0].to, "soon@example.com");
    assert_eq!(trial_notice::send_due(&state).await.unwrap(), 0);

    let mut closed = state.clone();
    closed.access.plans_from = PlansFrom::Later;
    sqlx::query("UPDATE accounts SET trial_notice_at = NULL")
        .execute(&state.pool)
        .await
        .unwrap();
    assert_eq!(
        trial_notice::send_due(&closed).await.unwrap(),
        0,
        "τίποτα δεν τελειώνει ακόμα"
    );
}
