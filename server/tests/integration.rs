mod common;

use anabasis_api::app::{build_state, router, AppState};
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use common::*;
use serde_json::{json, Value};
use tower::ServiceExt;

#[tokio::test]
async fn signup_login_me_happy_path() {
    let (app, _state, _dir) = test_app(None).await;

    let (status, body) = signup(&app, "Athlete@Example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::OK);
    let token = body["token"].as_str().unwrap().to_string();
    assert_eq!(body["account"]["email"], "athlete@example.com");
    assert_eq!(body["account"]["role"], "user");

    let (status, body) = login(&app, "athlete@example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::OK);
    let login_token = body["token"].as_str().unwrap().to_string();
    assert_ne!(login_token, token, "κάθε login παίρνει νέο session token");

    let (status, body) = call(&app, "GET", "/api/me", Some(&login_token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["email"], "athlete@example.com");
    assert_eq!(body["role"], "user");
    assert!(body["last_sync_at"].is_null());
}

#[tokio::test]
async fn delete_account_requires_email_and_removes_all_owned_server_data() {
    let (app, state, _dir) = test_app(None).await;
    let (_, body) = signup(&app, "delete-me@example.com", "correcthorsebattery").await;
    let token = body["token"].as_str().unwrap().to_string();
    let account_id = body["account"]["id"].as_str().unwrap().to_string();

    sqlx::query(
        "INSERT INTO sync_rows (account_id, tbl, row_id, payload, seq, deleted, server_updated_at)
         VALUES (?, 'workouts', 'row-1', '{}', 1, 0, '2026-01-01T00:00:00Z')",
    )
    .bind(&account_id)
    .execute(&state.pool)
    .await
    .unwrap();

    // Ίχνος GC (gc_graveyard) ανήκει κι αυτό στον χρήστη — η διαγραφή πρέπει να το
    // σβήσει (GDPR: τίποτα δεν μένει μετά τη διαγραφή). Δες server/src/auth.rs.
    sqlx::query(
        "INSERT INTO gc_graveyard (account_id, tbl, row_id, gc_at)
         VALUES (?, 'workouts', 'row-dead', '2026-01-02T00:00:00Z')",
    )
    .bind(&account_id)
    .execute(&state.pool)
    .await
    .unwrap();

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/delete_account",
        Some(&token),
        Some(json!({ "confirm_email": "wrong@example.com" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "confirmation_mismatch");

    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/delete_account",
        Some(&token),
        Some(json!({ "confirm_email": " DELETE-ME@EXAMPLE.COM " })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let accounts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM accounts WHERE id = ?")
        .bind(&account_id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sync_rows WHERE account_id = ?")
        .bind(&account_id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE account_id = ?")
        .bind(&account_id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    let graveyard: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM gc_graveyard WHERE account_id = ?")
            .bind(&account_id)
            .fetch_one(&state.pool)
            .await
            .unwrap();
    assert_eq!((accounts, rows, sessions, graveyard), (0, 0, 0, 0));

    let (status, _) = call(&app, "GET", "/api/me", Some(&token), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn wrong_password_and_unknown_email_return_identical_body() {
    let (app, _state, _dir) = test_app(None).await;
    signup(&app, "real@example.com", "correcthorsebattery").await;

    let (status_wrong, body_wrong) =
        login(&app, "real@example.com", "totally-wrong-password").await;
    let (status_unknown, body_unknown) =
        login(&app, "ghost@example.com", "whatever-password").await;

    assert_eq!(status_wrong, StatusCode::UNAUTHORIZED);
    assert_eq!(status_unknown, StatusCode::UNAUTHORIZED);
    assert_eq!(
        body_wrong, body_unknown,
        "no user enumeration: ίδιο body σε λάθος pass vs άγνωστο email"
    );
    assert_eq!(body_wrong["error"], "bad_credentials");
}

#[tokio::test]
async fn five_failures_trigger_lockout() {
    let (app, _state, _dir) = test_app(None).await;
    signup(&app, "lockme@example.com", "correcthorsebattery").await;

    for attempt in 1..=5 {
        let (status, _) = login(&app, "lockme@example.com", "wrong-password").await;
        assert_eq!(
            status,
            StatusCode::UNAUTHORIZED,
            "attempt {attempt} πριν το lockout"
        );
    }

    // Λάθος password πάνω σε locked account δεν αποκαλύπτει το lockout·
    // μόνο σωστό password φτάνει στο 423.
    let (status, body) = login(&app, "lockme@example.com", "wrong-password").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"], "bad_credentials");

    // Ακόμα και με ΣΩΣΤΟ password, το lockout μπλοκάρει μετά το verify.
    let (status, body) = login(&app, "lockme@example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::LOCKED);
    assert_eq!(body["error"], "locked");
}

#[tokio::test]
async fn disabled_account_needs_correct_password_to_reveal_state() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (_, admin_body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = admin_body["token"].as_str().unwrap().to_string();
    let (_, user_body) = signup(&app, "disabled@example.com", "correcthorsebattery").await;
    let user_id = user_body["account"]["id"].as_str().unwrap().to_string();

    let (status, _) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/disable"),
        Some(&admin_token),
        Some(json!({ "disabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = login(&app, "disabled@example.com", "wrong-password").await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"], "bad_credentials");

    let (status, body) = login(&app, "disabled@example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "disabled");
}

#[tokio::test]
async fn auth_rate_limit_is_per_ip() {
    let (app, _state, _dir) = test_app(None).await;

    // Ο auth governor: burst 30, refill 1/2s, κλειδί CF-Connecting-IP.
    // Από μία IP τα πρώτα 30 (burst) περνούν το όριο· το επόμενο γρήγορο = 429.
    // (empty body → 400 parse error στα πρώτα 30, ποτέ 429 — επιβεβαιώνει ότι
    // ο governor αφήνει το burst να φτάσει στον handler.)
    let ip_a = "198.51.100.10";
    for i in 1..=30 {
        let status = call_ip(&app, "POST", "/api/auth/login", ip_a).await;
        assert_ne!(
            status,
            StatusCode::TOO_MANY_REQUESTS,
            "request {i}/30 από την ίδια IP πρέπει να μένει εντός burst (30)"
        );
    }
    let status = call_ip(&app, "POST", "/api/auth/login", ip_a).await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "το 31ο γρήγορο request από την ίδια IP πρέπει να πάρει 429"
    );

    // Το bucket είναι per-IP: μια διαφορετική IP δεν επηρεάζεται από το όριο
    // της πρώτης — αλλιώς ένας επιτιθέμενος θα έκλεινε όλους τους χρήστες έξω.
    let ip_b = "198.51.100.20";
    let status = call_ip(&app, "POST", "/api/auth/login", ip_b).await;
    assert_ne!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "άλλη IP έχει δικό της bucket — δεν πρέπει να επηρεάζεται"
    );
}

#[tokio::test]
async fn auth_rate_limit_ignores_cf_header_when_trust_is_disabled() {
    let (_app, mut state, _dir) = test_app(None).await;
    state.trust_cf_ip = false;
    let app = router(state);

    for i in 0..30 {
        let status = call_ip(&app, "POST", "/api/auth/login", &format!("198.51.100.{i}")).await;
        assert_ne!(
            status,
            StatusCode::TOO_MANY_REQUESTS,
            "request {i}/30 πρέπει να μείνει εντός burst"
        );
    }

    let status = call_ip(&app, "POST", "/api/auth/login", "203.0.113.99").await;
    assert_eq!(
        status,
        StatusCode::TOO_MANY_REQUESTS,
        "με trust_cf_ip=false όλες οι IP headers πέφτουν στο ίδιο fallback bucket"
    );
}

#[tokio::test]
async fn admin_role_via_env_and_non_admin_forbidden() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (status, body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["account"]["role"], "admin");
    let admin_token = body["token"].as_str().unwrap().to_string();

    let (status, body) = signup(&app, "regular@example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["account"]["role"], "user");
    let user_token = body["token"].as_str().unwrap().to_string();

    let (status, _) = call(&app, "GET", "/api/admin/users", Some(&user_token), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, body) = call(&app, "GET", "/api/admin/users", Some(&admin_token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn disable_user_kills_session() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (_, admin_body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = admin_body["token"].as_str().unwrap().to_string();

    let (_, user_body) = signup(&app, "target@example.com", "correcthorsebattery").await;
    let user_token = user_body["token"].as_str().unwrap().to_string();
    let user_id = user_body["account"]["id"].as_str().unwrap().to_string();

    let (status, me_before) = call(&app, "GET", "/api/me", Some(&user_token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me_before["email"], "target@example.com");

    let (status, _) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/disable"),
        Some(&admin_token),
        Some(json!({ "disabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = call(&app, "GET", "/api/me", Some(&user_token), None).await;
    assert!(
        status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN,
        "μετά το disable το παλιό token πρέπει να είναι άκυρο, πήρα {status}"
    );
}

/// Item #4 του backlog: auth/admin hardening. Ένας admin δεν πρέπει να
/// μπορεί να απενεργοποιήσει τον ΔΙΚΟ ΤΟΥ λογαριασμό — αυτό θα τον
/// αποσύνδεε άμεσα (disable σκοτώνει sessions), χωρίς κανέναν να το
/// αναστρέψει αν έτυχε να είναι ο μοναδικός admin.
#[tokio::test]
async fn disable_user_rejects_self_disable() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (_, admin_body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = admin_body["token"].as_str().unwrap().to_string();
    let admin_id = admin_body["account"]["id"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{admin_id}/disable"),
        Some(&admin_token),
        Some(json!({ "disabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "self_disable");

    // Το δικό του token μένει έγκυρο — τίποτα δεν άλλαξε.
    let (status, _) = call(&app, "GET", "/api/me", Some(&admin_token), None).await;
    assert_eq!(status, StatusCode::OK);
}

/// Με 2 admins επιτρέπεται ο ένας να απενεργοποιήσει τον άλλον (ο ενεργών
/// admin μένει πάντα ενεργός μετά — δεν αδειάζει ποτέ). Μόλις μείνει ΜΟΝΟΣ,
/// ο ίδιος self-disable guard τον εμποδίζει να απενεργοποιήσει τον εαυτό
/// του — στην πράξη ο self-disable guard ήδη καλύπτει το "last admin"
/// invariant (κανένα endpoint δεν αφαιρεί admin χωρίς disable_user, κι ο
/// ενεργών είναι πάντα ο ίδιος ο admin), το last_admin check στο admin.rs
/// μένει ως defense-in-depth για μελλοντικά admin-management endpoints.
#[tokio::test]
async fn disable_user_rejects_disabling_last_active_admin() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (_, admin_body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_id = admin_body["account"]["id"].as_str().unwrap().to_string();

    let (_, second_body) = signup(&app, "second@example.com", "correcthorsebattery").await;
    let second_token = second_body["token"].as_str().unwrap().to_string();
    let second_id = second_body["account"]["id"].as_str().unwrap().to_string();

    // Ο second γίνεται ΚΙ αυτός admin (claim_admin) ώστε να υπάρχουν δύο.
    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/claim_admin",
        Some(&second_token),
        Some(json!({ "code": "test-admin-code" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Ο second (τώρα admin) απενεργοποιεί τον πρώτο — δύο admins, επιτρέπεται.
    let (status, _) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{admin_id}/disable"),
        Some(&second_token),
        Some(json!({ "disabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "με 2 admins επιτρέπεται");

    // Τώρα ο second είναι ο ΜΟΝΑΔΙΚΟΣ ενεργός admin — δεν επιτρέπεται να
    // απενεργοποιήσει τον εαυτό του (self_disable) ΟΥΤΕ, θεωρητικά, κάποιον
    // άλλον admin (δεν υπάρχει άλλος admin πια να δοκιμάσουμε, αλλά ο
    // self_disable guard ήδη το καλύπτει).
    let (status, body) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{second_id}/disable"),
        Some(&second_token),
        Some(json!({ "disabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "self_disable");
}

async fn signed_in_user(app: &Router) -> (String, String) {
    let (_, body) = signup(app, "syncuser@example.com", "correcthorsebattery").await;
    let token = body["token"].as_str().unwrap().to_string();
    let user_id = body["account"]["id"].as_str().unwrap().to_string();
    (token, user_id)
}

/// Σώμα που δεν περνά από το `serde_json` του test.
async fn push_text(app: &Router, token: &str, body: String) -> (StatusCode, Value) {
    let request = Request::post("/api/sync/push")
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn push_pull_round_trip_returns_higher_cursor() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let row =
        json!({ "id": "goal-1", "user_id": user_id, "title": "Handstand", "deleted_at": null });
    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ row ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let cursor = body["cursor"].as_i64().unwrap();
    assert!(cursor > 0);

    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["cursor"].as_i64().unwrap(), cursor);
    assert_eq!(body["has_more"], false);

    let changes = body["changes"].as_array().unwrap();
    let goals_change = changes
        .iter()
        .find(|c| c["tbl"] == "goals")
        .expect("goals change present");
    let rows = goals_change["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], "goal-1");
}

#[tokio::test]
async fn pull_with_cursor_skips_already_seen_rows() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let row_a = json!({ "id": "row-a", "user_id": user_id, "v": 1 });
    let (_, body_a) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ row_a ] } ] })),
    )
    .await;
    let cursor_a = body_a["cursor"].as_i64().unwrap();

    let row_b = json!({ "id": "row-b", "user_id": user_id, "v": 2 });
    let (_, body_b) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ row_b ] } ] })),
    )
    .await;
    let cursor_b = body_b["cursor"].as_i64().unwrap();
    assert!(cursor_b > cursor_a);

    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": cursor_a })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let changes = body["changes"].as_array().unwrap();
    let goals_change = changes
        .iter()
        .find(|c| c["tbl"] == "goals")
        .expect("goals change present");
    let rows = goals_change["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1, "μόνο το row μετά το cursor");
    assert_eq!(rows[0]["id"], "row-b");
}

/// Item #3 του backlog: server real LWW. Πριν, το push ήταν last-ARRIVAL-
/// wins (blind overwrite) — ένα stale push (π.χ. offline συσκευή που
/// ξαναβγαίνει online αργότερα) θα μπορούσε να διαγράψει σιωπηλά μια
/// νεότερη αλλαγή από άλλη συσκευή. Τώρα συγκρίνεται το `updated_at`.
#[tokio::test]
async fn push_stale_updated_at_does_not_clobber_newer_row() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    // Device B: πιο πρόσφατη αλλαγή, φτάνει ΠΡΩΤΗ.
    let newer = json!({
        "id": "goal-lww", "user_id": user_id, "title": "from device B",
        "updated_at": "2026-08-30T10:05:00.000Z", "deleted_at": null,
    });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ newer ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Device A: παλιότερη αλλαγή (offline τη στιγμή του edit), φτάνει ΔΕΥΤΕΡΗ.
    let stale = json!({
        "id": "goal-lww", "user_id": user_id, "title": "from device A (stale)",
        "updated_at": "2026-08-30T10:00:00.000Z", "deleted_at": null,
    });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ stale ] } ] })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "stale push γίνεται δεκτό — απλώς δεν κλέβει"
    );

    let stored_payload: String = sqlx::query_scalar(
        "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'goal-lww'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    let stored: Value = serde_json::from_str(&stored_payload).unwrap();
    assert_eq!(
        stored["title"], "from device B",
        "η νεότερη αλλαγή ΔΕΝ διαγράφεται από stale push"
    );
}

/// `.950Z` (950ms) is later than `.9Z` (900ms) but sorts earlier as text
/// because `'5' < 'Z'`. The stored form is always millisecond precision.
#[tokio::test]
async fn push_later_millis_beats_shorter_rfc3339_fraction() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let earlier = json!({
        "id": "goal-frac", "user_id": user_id, "title": "short fraction",
        "updated_at": "2026-11-22T10:00:05.9Z",
    });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ earlier ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let later = json!({
        "id": "goal-frac", "user_id": user_id, "title": "millis",
        "updated_at": "2026-11-22T10:00:05.950Z",
    });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ later ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let stored_payload: String = sqlx::query_scalar(
        "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'goal-frac'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    let stored: Value = serde_json::from_str(&stored_payload).unwrap();
    assert_eq!(stored["title"], "millis");
    assert_eq!(stored["updated_at"], "2026-11-22T10:00:05.950Z");
}

/// Ισοπαλία στο updated_at → κρατάμε ό,τι υπάρχει ήδη (deterministic, ίδιο
/// σε κάθε retry· δεν υπάρχει έννοια «id tiebreak» εδώ αφού το row_id είναι
/// το ίδιο και στις δύο πλευρές).
#[tokio::test]
async fn push_identical_updated_at_keeps_existing() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let same_ts = "2026-08-30T10:00:00.000Z";
    let first =
        json!({ "id": "goal-tie", "user_id": user_id, "title": "first", "updated_at": same_ts });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ first ] } ] })),
    )
    .await;

    let second =
        json!({ "id": "goal-tie", "user_id": user_id, "title": "second", "updated_at": same_ts });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ second ] } ] })),
    )
    .await;

    let stored_payload: String = sqlx::query_scalar(
        "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'goal-tie'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    let stored: Value = serde_json::from_str(&stored_payload).unwrap();
    assert_eq!(stored["title"], "first");
}

/// Ένα push που ΑΠΟΤΕΛΕΙΤΑΙ ΜΟΝΟ από LWW losers δεν πρέπει να επιστρέφει
/// cursor 0 — αλλιώς ο caller θα νόμιζε ότι ο λογαριασμός ξαναγύρισε πίσω.
#[tokio::test]
async fn push_cursor_reflects_current_seq_even_when_every_row_loses() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let newer = json!({
        "id": "goal-cursor", "user_id": user_id, "title": "newer",
        "updated_at": "2026-08-30T10:05:00.000Z",
    });
    let (_, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ newer ] } ] })),
    )
    .await;
    let cursor_after_first_push = body["cursor"].as_i64().unwrap();
    assert!(cursor_after_first_push > 0);

    let stale = json!({
        "id": "goal-cursor", "user_id": user_id, "title": "stale",
        "updated_at": "2026-08-30T10:00:00.000Z",
    });
    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ stale ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["cursor"].as_i64().unwrap(),
        cursor_after_first_push,
        "cursor μένει στο τρέχον last_seq, όχι 0",
    );
}

#[tokio::test]
async fn push_with_wrong_user_id_rejected() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, _user_id) = signed_in_user(&app).await;

    let row = json!({ "id": "row-x", "user_id": "someone-elses-account-id", "v": 1 });
    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ row ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "wrong_user");
}

/// RUSTSEC-2026-0650: κάθε στρώση είναι κείμενο μέσα σε κείμενο, οπότε το όριο βάθους του
/// serde_json δεν τη μετρούσε και η στοίβα τελείωνε μαζί με τη διεργασία.
#[tokio::test]
async fn a_push_nested_without_end_is_refused_and_the_server_lives() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    let mut nested = "1".to_string();
    for _ in 0..400 {
        let text = format!("{}{nested}{}", "[".repeat(120), "]".repeat(120))
            .replace('\\', "\\u005c")
            .replace('"', "\\u0022");
        nested = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
    }
    let row = format!(r#"{{"id":"g1","user_id":"{user_id}","x":{nested}}}"#);
    for body in [
        format!(r#"{{"changes":[{{"tbl":"goals","rows":[{row}]}}]}}"#),
        format!(r#"{{"changes":{nested}}}"#),
        nested,
    ] {
        let (status, _) = push_text(&app, &token, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, _) = call(&app, "GET", "/api/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn unknown_table_rejected() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let row = json!({ "id": "row-y", "user_id": user_id, "v": 1 });
    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "not_a_real_table", "rows": [ row ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "unknown_table");
}

#[tokio::test]
async fn tombstone_round_trips_and_marks_deleted() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let row = json!({ "id": "row-gone", "user_id": user_id, "deleted_at": "2026-08-28T00:00:00Z" });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [ { "tbl": "goals", "rows": [ row ] } ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let stored_deleted: i64 =
        sqlx::query_scalar("SELECT deleted FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'row-gone'")
            .bind(&user_id)
            .fetch_one(&state.pool)
            .await
            .unwrap();
    assert_eq!(stored_deleted, 1);

    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let changes = body["changes"].as_array().unwrap();
    let goals_change = changes
        .iter()
        .find(|c| c["tbl"] == "goals")
        .expect("goals change present");
    let rows = goals_change["rows"].as_array().unwrap();
    let tombstone = rows
        .iter()
        .find(|r| r["id"] == "row-gone")
        .expect("tombstone present στο pull");
    assert!(!tombstone["deleted_at"].is_null());
}

#[tokio::test]
async fn health_check_needs_no_auth() {
    let (app, _state, _dir) = test_app(None).await;
    let (status, body) = call(&app, "GET", "/api/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["ok"], true);
}

#[tokio::test]
async fn logout_kills_the_session() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, _user_id) = signed_in_user(&app).await;

    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/logout",
        Some(&token),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = call(&app, "GET", "/api/me", Some(&token), None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn change_password_invalidates_other_sessions_only() {
    let (app, _state, _dir) = test_app(None).await;
    let (_, signup_body) = signup(&app, "twofactor@example.com", "correcthorsebattery").await;
    let token_a = signup_body["token"].as_str().unwrap().to_string();

    let (_, login_body) = login(&app, "twofactor@example.com", "correcthorsebattery").await;
    let token_b = login_body["token"].as_str().unwrap().to_string();

    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/change_password",
        Some(&token_b),
        Some(
            json!({ "current_password": "correcthorsebattery", "new_password": "newpassword123" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = call(&app, "GET", "/api/me", Some(&token_b), None).await;
    assert_eq!(
        status,
        StatusCode::OK,
        "το session που έκανε το change_password μένει ζωντανό"
    );

    let (status, _) = call(&app, "GET", "/api/me", Some(&token_a), None).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "τα ΑΛΛΑ sessions ακυρώνονται"
    );
}

#[tokio::test]
async fn logout_others_keeps_current_session_only() {
    let (app, state, _dir) = test_app(None).await;
    let (_, signup_body) = signup(&app, "devices@example.com", "correcthorsebattery").await;
    let token_a = signup_body["token"].as_str().unwrap().to_string();
    let account_id = signup_body["account"]["id"].as_str().unwrap().to_string();
    let (_, login_body) = login(&app, "devices@example.com", "correcthorsebattery").await;
    let token_b = login_body["token"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/logout_others",
        Some(&token_b),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["revoked"], 1);

    let (status, _) = call(&app, "GET", "/api/me", Some(&token_b), None).await;
    assert_eq!(status, StatusCode::OK, "η τρέχουσα συσκευή μένει μέσα");
    let (status, _) = call(&app, "GET", "/api/me", Some(&token_a), None).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "οι άλλες συσκευές βγαίνουν"
    );

    let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE account_id = ?")
        .bind(&account_id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(sessions, 1);
}

/* ─────────── claim_admin (κωδικός προαγωγής σε admin) ─────────── */

#[tokio::test]
async fn claim_admin_with_correct_code_promotes() {
    let (app, _state, _dir) = test_app(None).await;
    let (_, signup) = call(
        &app,
        "POST",
        "/api/auth/signup",
        None,
        Some(json!({"email": "user@x.gr", "password": "password123"})),
    )
    .await;
    let token = signup["token"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/claim_admin",
        Some(&token),
        Some(json!({"code": "test-admin-code"})),
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(body["role"], "admin");

    // Ο ρόλος ισχύει αμέσως: /me τον δείχνει και τα admin endpoints ανοίγουν.
    let (_, me) = call(&app, "GET", "/api/me", Some(&token), None).await;
    assert_eq!(me["role"], "admin");
    let (status, _) = call(&app, "GET", "/api/admin/stats", Some(&token), None).await;
    assert_eq!(status, 200);
}

#[tokio::test]
async fn claim_admin_wrong_code_is_403_and_role_unchanged() {
    let (app, _state, _dir) = test_app(None).await;
    let (_, signup) = call(
        &app,
        "POST",
        "/api/auth/signup",
        None,
        Some(json!({"email": "user2@x.gr", "password": "password123"})),
    )
    .await;
    let token = signup["token"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/claim_admin",
        Some(&token),
        Some(json!({"code": "wrong"})),
    )
    .await;
    assert_eq!(status, 403);
    assert_eq!(body["error"], "bad_code");
    let (_, me) = call(&app, "GET", "/api/me", Some(&token), None).await;
    assert_eq!(me["role"], "user");
}

#[tokio::test]
async fn claim_admin_without_configured_code_is_403() {
    let (app, _state, _dir) = test_app_full(None, None).await;
    let (_, signup) = call(
        &app,
        "POST",
        "/api/auth/signup",
        None,
        Some(json!({"email": "user3@x.gr", "password": "password123"})),
    )
    .await;
    let token = signup["token"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/claim_admin",
        Some(&token),
        Some(json!({"code": "anything"})),
    )
    .await;
    assert_eq!(status, 403);
    assert_eq!(body["error"], "admin_code_not_set");
}

/// Η επιστροφή σε παλιότερο server και ξανά μπροστά δεν χάνει τον λογαριασμό.
#[tokio::test]
async fn migrations_roll_back_one_by_one_and_forward_again() {
    let (app, state, dir) = test_app(None).await;
    let (token, _) = new_account(&app, "rollback@example.com").await;
    let (_, other) = new_account(&app, "blocked@example.com").await;
    let block = format!("/api/social/blocks/{other}");
    call(&app, "POST", &block, Some(&token), Some(json!({}))).await;
    let steps = [
        (20, include_str!("../rollback/0022_block_names.sql")),
        (19, include_str!("../rollback/0020_codes.sql")),
        (18, include_str!("../rollback/0019_profiles.sql")),
        (17, include_str!("../rollback/0018_access.sql")),
    ];
    for (left, script) in steps {
        sqlx::raw_sql(script)
            .execute(&state.pool)
            .await
            .expect("rollback");
        let latest: i64 = sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(&state.pool)
            .await
            .unwrap();
        assert_eq!(latest, left);
        if left >= 19 {
            let blocks: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM blocks")
                .fetch_one(&state.pool)
                .await
                .unwrap();
            assert_eq!(blocks, 1, "οι αποκλεισμοί μένουν");
        }
    }

    let db_path = dir.path().join("anabasis-test.db");
    let again = build_state(db_path, None, None, None, None)
        .await
        .expect("ξανά μπροστά");
    let (status, _) = login(&router(again), "rollback@example.com", PASSWORD).await;
    assert_eq!(status, StatusCode::OK);
}

/// Όσοι αποκλεισμοί υπήρχαν κρατούν το όνομα που έδειχνε η λίστα.
#[tokio::test]
async fn older_blocks_keep_the_name_they_showed() {
    let (_app, state, dir) = test_app(None).await;
    for script in [
        include_str!("../rollback/0022_block_names.sql"),
        "INSERT INTO accounts (id, email, password_hash, created_at, username, display_name)
         VALUES ('a', 'a', '', '', 'anna', 'Άννα'), ('b', 'b', '', '', NULL, 'Βασίλης'),
                ('c', 'c', '', '', 'chris', NULL);
         INSERT INTO blocks VALUES ('a', 'b', ''), ('c', 'a', ''), ('b', 'c', ''), ('c', 'b', '');",
    ] {
        sqlx::raw_sql(script).execute(&state.pool).await.unwrap();
    }
    let db_path = dir.path().join("anabasis-test.db");
    let again = build_state(db_path, None, None, None, None).await.unwrap();
    let names: Vec<(String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT blocker_id || blocked_id, username, display_name FROM blocks ORDER BY 1",
    )
    .fetch_all(&again.pool)
    .await
    .unwrap();
    let row = |pair: &str, username: Option<&str>, name: Option<&str>| {
        (pair.into(), username.map(Into::into), name.map(Into::into))
    };
    let expected = [
        row("ab", None, Some("Βασίλης")),
        row("bc", None, None),
        row("ca", Some("anna"), None),
        row("cb", None, None),
    ];
    assert_eq!(names, expected);
}

/* ─────────── epoch (προστασία από restore-desync) ─────────── */

#[tokio::test]
async fn epoch_present_and_stable_across_restarts() {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("epoch-test.db");
    let s1 = build_state(db_path.clone(), None, None, None, None)
        .await
        .expect("s1");
    let s2 = build_state(db_path, None, None, None, None)
        .await
        .expect("s2");
    // Ίδιο αρχείο βάσης = ίδιο epoch· νέο αρχείο θα έδινε νέο.
    assert_eq!(s1.epoch, s2.epoch);
    assert!(!s1.epoch.is_empty());

    let app = router(s1.clone());
    let (status, health) = call(&app, "GET", "/api/health", None, None).await;
    assert_eq!(status, 200);
    assert_eq!(health["epoch"], s1.epoch.as_str());
}

/// Το `db_size_bytes` ήταν `metadata(main).unwrap_or(0)` ενώ η βάση τρέχει σε
/// WAL mode: το σκέτο main αρχείο υποτιμά, και το `unwrap_or(0)` έλεγε ψέματα
/// («0 bytes») όταν το αρχείο δεν διαβαζόταν. Τώρα αθροίζει τα sidecars και
/// γυρνά `null` αντί για ψεύτικο μηδέν.
#[tokio::test]
async fn admin_stats_reports_account_breakdown_and_real_db_size() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (_, admin_body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = admin_body["token"].as_str().unwrap().to_string();

    let (_, user_body) = signup(&app, "target@example.com", "correcthorsebattery").await;
    let user_id = user_body["account"]["id"].as_str().unwrap().to_string();

    let (status, body) = call(&app, "GET", "/api/admin/stats", Some(&admin_token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["accounts"], 2);
    assert_eq!(body["active_accounts"], 2);
    assert_eq!(body["disabled_accounts"], 0);
    assert_eq!(body["admins"], 1);
    // Δύο signups = δύο ενεργά sessions.
    assert_eq!(body["sessions"], 2);
    assert!(
        body["db_size_bytes"].as_i64().unwrap() > 0,
        "το μέγεθος της βάσης πρέπει να είναι πραγματικός αριθμός, πήρα {}",
        body["db_size_bytes"]
    );

    // Μετά το disable μετακινείται από active σε disabled, και το session του
    // χρήστη έχει σκοτωθεί.
    let (status, _) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/disable"),
        Some(&admin_token),
        Some(json!({ "disabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (_, body) = call(&app, "GET", "/api/admin/stats", Some(&admin_token), None).await;
    assert_eq!(body["accounts"], 2);
    assert_eq!(body["active_accounts"], 1);
    assert_eq!(body["disabled_accounts"], 1);
    assert_eq!(body["sessions"], 1);
}

/// Η λίστα λέει «πόσες εγγραφές»· αυτό λέει «τι εγγραφές». Χωρίς το breakdown
/// ένας admin δεν μπορεί να δει ότι λείπει ολόκληρη κατηγορία από το sync ενός
/// χρήστη.
#[tokio::test]
async fn admin_user_rows_breaks_down_by_table() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;

    let (_, admin_body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = admin_body["token"].as_str().unwrap().to_string();

    let (_, user_body) = signup(&app, "target@example.com", "correcthorsebattery").await;
    let user_token = user_body["token"].as_str().unwrap().to_string();
    let user_id = user_body["account"]["id"].as_str().unwrap().to_string();

    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&user_token),
        Some(json!({
            "changes": [
                { "tbl": "goals", "rows": [
                    { "id": "g1", "user_id": user_id, "v": 1 },
                    { "id": "g2", "user_id": user_id, "v": 1, "deleted_at": "2026-01-01T00:00:00Z" }
                ] },
                { "tbl": "workouts", "rows": [
                    { "id": "w1", "user_id": user_id, "v": 1 }
                ] }
            ]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = call(
        &app,
        "GET",
        &format!("/api/admin/users/{user_id}/rows"),
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let rows = body.as_array().unwrap();
    // Ταξινομημένα φθίνουσα κατά πλήθος → goals (2) πριν από workouts (1).
    assert_eq!(rows[0]["tbl"], "goals");
    assert_eq!(rows[0]["row_count"], 2);
    assert_eq!(rows[0]["deleted_count"], 1);
    assert_eq!(rows[1]["tbl"], "workouts");
    assert_eq!(rows[1]["row_count"], 1);
    assert_eq!(rows[1]["deleted_count"], 0);

    // Άγνωστο id = 404, ΟΧΙ «άδειος χρήστης».
    let (status, _) = call(
        &app,
        "GET",
        "/api/admin/users/does-not-exist/rows",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Μη-admin δεν το βλέπει καθόλου.
    let (status, _) = call(
        &app,
        "GET",
        &format!("/api/admin/users/{user_id}/rows"),
        Some(&user_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

/// Οι ΜΕΡΕΣ του προγράμματος έλειπαν από το ALLOWED_TABLES ενώ οι ασκήσεις τους
/// περνούσαν κανονικά: σε δεύτερη συσκευή τα program_exercises κατέληγαν με
/// `program_day_id` που έδειχνε σε μέρα που δεν είχε φτάσει ποτέ.
#[tokio::test]
async fn sync_accepts_program_days_alongside_their_exercises() {
    let (app, _state, _dir) = test_app(None).await;

    let (_, body) = signup(&app, "days@example.com", "correcthorsebattery").await;
    let token = body["token"].as_str().unwrap().to_string();
    let user_id = body["account"]["id"].as_str().unwrap().to_string();

    let day = json!({
        "id": "day-1", "user_id": user_id, "program_id": "prog-1",
        "name": "Upper", "position": 0,
        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z"
    });
    let exercise = json!({
        "id": "pe-1", "user_id": user_id, "program_id": "prog-1",
        "program_day_id": "day-1", "exercise_id": "ex-1", "position": 0,
        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z"
    });

    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [
            { "tbl": "program_days", "rows": [day] },
            { "tbl": "program_exercises", "rows": [exercise] }
        ]})),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "τα program_days πρέπει να γίνονται δεκτά"
    );

    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let changes = body["changes"].as_array().unwrap();
    let days = changes
        .iter()
        .find(|c| c["tbl"] == "program_days")
        .expect("η δεύτερη συσκευή πρέπει να κατεβάζει τις μέρες");
    assert_eq!(days["rows"][0]["name"], "Upper");

    // Και η άσκηση δείχνει στη μέρα που όντως ταξίδεψε μαζί της.
    let exercises = changes
        .iter()
        .find(|c| c["tbl"] == "program_exercises")
        .unwrap();
    assert_eq!(exercises["rows"][0]["program_day_id"], "day-1");
}

/// Ο guard `wrong_user` ισχύει και για τον νέο πίνακα — μια μέρα με ξένο
/// user_id δεν πρέπει να μπορεί να γραφτεί στον λογαριασμό μου.
#[tokio::test]
async fn sync_rejects_program_day_of_another_user() {
    let (app, _state, _dir) = test_app(None).await;

    let (_, body) = signup(&app, "owner@example.com", "correcthorsebattery").await;
    let token = body["token"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "program_days", "rows": [{
            "id": "day-x", "user_id": "somebody-else", "program_id": "prog-1",
            "name": "Upper", "position": 0,
            "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z"
        }]}]})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "wrong_user");
}

/// v19 planner: το `scheduled_sessions` πρέπει να περνά την allowlist και να
/// κάνει round-trip στο pull — αλλιώς οι προγραμματισμένες προπονήσεις θα
/// έμεναν μόνο στη συσκευή που τις δημιούργησε.
#[tokio::test]
async fn sync_accepts_scheduled_sessions() {
    let (app, _state, _dir) = test_app(None).await;

    let (_, body) = signup(&app, "planner@example.com", "correcthorsebattery").await;
    let token = body["token"].as_str().unwrap().to_string();
    let user_id = body["account"]["id"].as_str().unwrap().to_string();

    let scheduled = json!({
        "id": "sched-1", "user_id": user_id, "date": "2026-11-21",
        "time": "18:30", "title": "Upper", "program_id": null,
        "program_day_id": null, "activity_kind": "strength", "notes": null,
        "status": "planned", "workout_id": null,
        "created_at": "2026-11-21T10:00:00Z", "updated_at": "2026-11-21T10:00:00Z",
        "deleted_at": null
    });

    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "scheduled_sessions", "rows": [scheduled] }] })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "το scheduled_sessions πρέπει να γίνεται δεκτό"
    );

    let (_, pulled) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    let changes = pulled["changes"].as_array().unwrap();
    let rows = changes
        .iter()
        .find(|c| c["tbl"] == "scheduled_sessions")
        .expect("η δεύτερη συσκευή πρέπει να κατεβάζει το planned session");
    assert_eq!(rows["rows"][0]["title"], "Upper");
    assert_eq!(rows["rows"][0]["date"], "2026-11-21");
}

/* ═══════════════ Sync durability: tombstones, in-batch LWW, program round-trips ═══════════════ */

/// Ρητή περίπτωση που η παλιά suite δεν κάλυπτε: μια διαγραφή ΠΡΕΠΕΙ να μείνει
/// διαγραφή όταν φτάνει αργότερα ένα stale (παλιότερο) push που «αναστήνει» το
/// row. Χωρίς σωστό LWW-over-delete, μια offline συσκευή θα ξανάφερνε στη ζωή
/// ένα σβησμένο workout.
#[tokio::test]
async fn tombstone_stays_deleted_against_stale_resurrect() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    // create @ 10:00
    let create = json!({ "id": "r1", "user_id": user_id, "title": "live", "updated_at": "2026-08-30T10:00:00.000Z", "deleted_at": null });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [create] }] })),
    )
    .await;

    // delete @ 10:10 (νεότερο) — tombstone
    let delete = json!({ "id": "r1", "user_id": user_id, "title": "live", "updated_at": "2026-08-30T10:10:00.000Z", "deleted_at": "2026-08-30T10:10:00.000Z" });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [delete] }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // stale resurrect @ 10:05 (< 10:10) — LWW loser, δεν πρέπει να αναστήσει.
    let resurrect = json!({ "id": "r1", "user_id": user_id, "title": "back", "updated_at": "2026-08-30T10:05:00.000Z", "deleted_at": null });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [resurrect] }] })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "stale resurrect γίνεται δεκτό — απλώς χάνει"
    );

    let (deleted, payload): (i64, String) = sqlx::query_as(
        "SELECT deleted, payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'r1'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    assert_eq!(deleted, 1, "παραμένει tombstone");
    let stored: Value = serde_json::from_str(&payload).unwrap();
    assert_eq!(stored["title"], "live", "το stale 'back' ΔΕΝ κέρδισε");
    assert!(!stored["deleted_at"].is_null(), "το deleted_at παραμένει");
}

/// Το αντίστροφο: μια ΓΝΗΣΙΑ νεότερη επεξεργασία μετά τη διαγραφή ΠΡΕΠΕΙ να
/// επαναφέρει το row (η διαγραφή δεν είναι μόνιμο κλείδωμα — απλό LWW).
#[tokio::test]
async fn tombstone_resurrects_when_newer_edit_arrives() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let delete = json!({ "id": "r2", "user_id": user_id, "updated_at": "2026-08-30T10:10:00.000Z", "deleted_at": "2026-08-30T10:10:00.000Z" });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [delete] }] })),
    )
    .await;

    let revive = json!({ "id": "r2", "user_id": user_id, "title": "revived", "updated_at": "2026-08-30T10:20:00.000Z", "deleted_at": null });
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [revive] }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let deleted: i64 = sqlx::query_scalar(
        "SELECT deleted FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'r2'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    assert_eq!(deleted, 0, "νεότερη επεξεργασία επαναφέρει το row");
}

/// Δύο εκδοχές του ΙΔΙΟΥ row μέσα σε ΕΝΑ push (π.χ. batched offline edits που
/// έφτασαν εκτός σειράς): πρέπει να επικρατεί το νεότερο ακόμα κι αν φτάνει
/// ΠΡΩΤΟ στο array — ελέγχει το intra-transaction read visibility.
#[tokio::test]
async fn same_row_twice_in_one_push_resolves_by_lww_within_batch() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let (status, body) = call(&app, "POST", "/api/sync/push", Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [
            { "id": "rb", "user_id": &user_id, "title": "new", "updated_at": "2026-08-30T10:10:00.000Z" },
            { "id": "rb", "user_id": &user_id, "title": "old", "updated_at": "2026-08-30T10:00:00.000Z" },
        ] }] }))).await;
    assert_eq!(status, StatusCode::OK);
    // Ένα μόνο write κατανάλωσε seq (το δεύτερο έχασε).
    assert_eq!(body["cursor"].as_i64().unwrap(), 1);

    let payload: String = sqlx::query_scalar(
        "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'rb'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    let stored: Value = serde_json::from_str(&payload).unwrap();
    assert_eq!(
        stored["title"], "new",
        "το νεότερο κέρδισε παρότι ήρθε πρώτο"
    );
}

/// Πλήρες cross-device round-trip για programs: update (LWW) + soft-delete
/// ταξιδεύουν σωστά στο pull (πέρα από το γενικό accepts-test).
#[tokio::test]
async fn program_day_update_then_soft_delete_round_trips() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    let v1 = json!({ "id": "d1", "user_id": &user_id, "program_id": "p1", "name": "Upper", "position": 0, "updated_at": "2026-01-01T00:00:00.000Z" });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "program_days", "rows": [v1] }] })),
    )
    .await;

    // update @ νεότερο → όνομα αλλάζει
    let v2 = json!({ "id": "d1", "user_id": &user_id, "program_id": "p1", "name": "Lower", "position": 0, "updated_at": "2026-01-02T00:00:00.000Z" });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "program_days", "rows": [v2] }] })),
    )
    .await;

    let (_, body) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    let days = body["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["tbl"] == "program_days")
        .unwrap();
    assert_eq!(
        days["rows"][0]["name"], "Lower",
        "device B κατεβάζει την ενημερωμένη μέρα"
    );

    // soft-delete → tombstone ταξιδεύει
    let del = json!({ "id": "d1", "user_id": &user_id, "program_id": "p1", "name": "Lower", "position": 0, "updated_at": "2026-01-03T00:00:00.000Z", "deleted_at": "2026-01-03T00:00:00.000Z" });
    call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "program_days", "rows": [del] }] })),
    )
    .await;

    let (_, body) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    let days = body["changes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["tbl"] == "program_days")
        .unwrap();
    assert!(
        !days["rows"][0]["deleted_at"].is_null(),
        "η διαγραφή της μέρας ταξιδεύει cross-device"
    );
}

/* ═══════════════ Per-account row quota (abusive-growth guard) ═══════════════ */

async fn test_app_with_quota(quota: i64) -> (Router, AppState, tempfile::TempDir) {
    let dir = tempfile::tempdir().expect("tempdir");
    let db_path = dir.path().join("anabasis-test.db");
    let mut state = build_state(db_path, None, None, None, None)
        .await
        .expect("build_state");
    state.max_rows_per_account = quota;
    let app = router(state.clone());
    (app, state, dir)
}

#[tokio::test]
async fn push_rejects_new_rows_beyond_account_quota() {
    let (app, state, _dir) = test_app_with_quota(2).await;
    let (token, user_id) = signed_in_user(&app).await;

    // 2 νέα rows → φτάνουμε ΑΚΡΙΒΩΣ στο cap.
    let (status, _) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [
            { "id": "g1", "user_id": &user_id, "updated_at": "2026-01-01T00:00:00Z" },
            { "id": "g2", "user_id": &user_id, "updated_at": "2026-01-01T00:00:00Z" },
        ] }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 3ο ΝΕΟ row → quota_exceeded (507), τίποτα δεν γράφεται (rollback).
    let (status, body) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [
            { "id": "g3", "user_id": &user_id, "updated_at": "2026-01-01T00:00:00Z" },
        ] }] })),
    )
    .await;
    assert_eq!(status, StatusCode::INSUFFICIENT_STORAGE);
    assert_eq!(body["error"], "quota_exceeded");

    let g3_present: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM sync_rows WHERE account_id = ? AND row_id = 'g3'")
            .bind(&user_id)
            .fetch_optional(&state.pool)
            .await
            .unwrap();
    assert!(g3_present.is_none(), "το απορριφθέν row δεν γράφτηκε");

    // Στο cap, UPDATE υπαρκτού row (δεν αυξάνει πλήθος) → επιτρέπεται.
    let (status, _) = call(&app, "POST", "/api/sync/push", Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [
            { "id": "g1", "user_id": &user_id, "title": "updated", "updated_at": "2026-06-01T00:00:00Z" },
        ] }] }))).await;
    assert_eq!(status, StatusCode::OK, "updates επιτρέπονται ακόμα στο cap");

    // Στο cap, DELETE υπαρκτού row → επιτρέπεται (soft-delete = update).
    let (status, _) = call(&app, "POST", "/api/sync/push", Some(&token),
        Some(json!({ "changes": [{ "tbl": "goals", "rows": [
            { "id": "g2", "user_id": &user_id, "updated_at": "2026-06-02T00:00:00Z", "deleted_at": "2026-06-02T00:00:00Z" },
        ] }] }))).await;
    assert_eq!(status, StatusCode::OK, "deletes επιτρέπονται ακόμα στο cap");
}

/* ═══════════════ Όρια σε bytes ═══════════════ */

async fn push_rows(app: &Router, token: &str, rows: Vec<Value>) -> (StatusCode, Value) {
    let body = json!({ "changes": [{ "tbl": "goals", "rows": rows }] });
    call(app, "POST", "/api/sync/push", Some(token), Some(body)).await
}

async fn pull_from(app: &Router, token: &str, cursor: i64) -> Value {
    let body = json!({ "cursor": cursor, "limit": 2000 });
    let (status, page) = call(app, "POST", "/api/sync/pull", Some(token), Some(body)).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    page
}

fn goal(user_id: &str, id: &str, title: &str, at: &str) -> Value {
    json!({ "id": id, "user_id": user_id, "title": title, "updated_at": at, "deleted_at": null })
}

/// Αποθηκευμένα rows με ids `<prefix>0`, `<prefix>1`…, χωρίς να περάσουν από push.
async fn store_rows(state: &AppState, user_id: &str, prefix: &str, count: i64, bytes: i64) {
    sqlx::query(
        "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i + 1 < ?3)
         INSERT INTO sync_rows (account_id, tbl, row_id, payload, seq, server_updated_at)
         SELECT ?1, 'goals', ?2 || i,
                json_object('id', ?2 || i, 'user_id', ?1, 'title', printf('%.*c', ?4, 'x'),
                            'updated_at', '2026-01-01T00:00:00.000Z', 'deleted_at', NULL),
                (SELECT last_seq FROM accounts WHERE id = ?1) + i + 1, '2026-01-01T00:00:00Z'
         FROM n",
    )
    .bind(user_id)
    .bind(prefix)
    .bind(count)
    .bind(bytes)
    .execute(&state.pool)
    .await
    .unwrap();
    sqlx::query("UPDATE accounts SET last_seq = last_seq + ? WHERE id = ?")
        .bind(count)
        .bind(user_id)
        .execute(&state.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn an_oversized_row_or_request_is_refused_whole() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    let at = "2026-01-01T00:00:00.000Z";
    let small = goal(&user_id, "small", "x", at);

    let large = goal(&user_id, "large", &"x".repeat(65 * 1024), at);
    let (status, body) = push_rows(&app, &token, vec![small.clone(), large]).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(body["error"], "row_too_large");

    let many = (0..80)
        .map(|i| goal(&user_id, &format!("m{i}"), &"x".repeat(60_000), at))
        .collect();
    let (status, body) = push_rows(&app, &token, many).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(
        body["error"], "payload_too_large",
        "αυτό περνά σε μικρότερα"
    );
    assert_eq!(pull_from(&app, &token, 0).await["changes"], json!([]));

    let fits = goal(&user_id, "fits", &"x".repeat(63 * 1024), at);
    let (status, _) = push_rows(&app, &token, vec![small, fits]).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn large_rows_come_down_in_pages_that_fit_in_memory() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    store_rows(&state, &user_id, "a", 100, 60_000).await;
    // Από πριν υπάρξει όριο: μεγαλύτερο από μια σελίδα, άρα έρχεται μόνο του.
    store_rows(&state, &user_id, "old", 1, 3_000_000).await;
    store_rows(&state, &user_id, "b", 3, 10).await;

    let mut seen = Vec::new();
    let mut cursor = 0;
    loop {
        let page = pull_from(&app, &token, cursor).await;
        let rows = page["changes"][0]["rows"].as_array().unwrap();
        assert!(page.to_string().len() < 2_200_000 || rows.len() == 1);
        seen.extend(rows.iter().map(|r| r["id"].as_str().unwrap().to_string()));
        cursor = page["cursor"].as_i64().unwrap();
        if page["has_more"] == false {
            break;
        }
    }
    let expected: Vec<String> = (0..100)
        .map(|i| format!("a{i}"))
        .chain(["old0", "b0", "b1", "b2"].map(String::from))
        .collect();
    assert_eq!(seen, expected, "όλα, μία φορά, με τη σειρά τους");
    assert_eq!(cursor, 104);
}

#[tokio::test]
async fn a_full_account_can_still_edit_and_delete() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    let mb = 1024 * 1024;
    store_rows(&state, &user_id, "g", 837, 62_500).await;
    let stored = async || -> i64 {
        sqlx::query_scalar("SELECT SUM(octet_length(payload)) FROM sync_rows")
            .fetch_one(&state.pool)
            .await
            .unwrap()
    };
    assert!((49 * mb..50 * mb).contains(&stored().await));
    let later = "2026-02-01T00:00:00.000Z";
    let big = "x".repeat(63_000);

    // Το πρώτο θα χωρούσε, τα δύο μαζί όχι: δεν γράφεται κανένα.
    let new = |id: &str, title: &str| goal(&user_id, id, title, later);
    let (status, body) = push_rows(&app, &token, vec![new("new1", "x"), new("new2", &big)]).await;
    assert_eq!(status, StatusCode::INSUFFICIENT_STORAGE);
    assert_eq!(body["error"], "quota_exceeded");
    let page = pull_from(&app, &token, 837).await;
    assert_eq!(page["changes"], json!([]));

    let edits = (0..60).map(|i| new(&format!("g{i}"), &big)).collect();
    assert_eq!(push_rows(&app, &token, edits).await.0, StatusCode::OK);
    store_rows(&state, &user_id, "more", 3, 62_500).await;
    assert!(stored().await > 50 * mb);
    let mut gone = new("g1", &big);
    gone["updated_at"] = json!("2026-03-01T00:00:00.000Z");
    gone["deleted_at"] = json!("2026-03-01T00:00:00.000Z");
    assert_eq!(push_rows(&app, &token, vec![gone]).await.0, StatusCode::OK);
    let (status, _) = push_rows(&app, &token, vec![new("new1", "x")]).await;
    assert_eq!(status, StatusCode::INSUFFICIENT_STORAGE);

    // Πολλές μικρές γραμμές που μεγαλώνουν μετά δεν παρακάμπτουν το όριο.
    store_rows(&state, &user_id, "tiny", 60, 1).await;
    store_rows(&state, &user_id, "past", 60, 62_500).await;
    let grown = (0..60).map(|i| new(&format!("tiny{i}"), &big)).collect();
    let (status, _) = push_rows(&app, &token, grown).await;
    assert_eq!(status, StatusCode::INSUFFICIENT_STORAGE);
    let smaller = (0..60).map(|i| new(&format!("past{i}"), "x")).collect();
    assert_eq!(push_rows(&app, &token, smaller).await.0, StatusCode::OK);
}

#[tokio::test]
async fn a_full_size_push_keeps_order_and_counts_only_what_it_wrote() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    let batch = |title: &str, at: &dyn Fn(usize) -> &'static str| {
        (0..5000)
            .map(|i| goal(&user_id, &format!("g{i}"), title, at(i)))
            .collect::<Vec<_>>()
    };
    let (status, body) = push_rows(
        &app,
        &token,
        batch("first", &|_| "2026-01-02T00:00:00.000Z"),
    )
    .await;
    assert_eq!((status, &body["cursor"]), (StatusCode::OK, &json!(5000)));

    // Μόνο τα ζυγά είναι νεότερα.
    let halves = |i: usize| ["2026-01-03T00:00:00.000Z", "2026-01-01T00:00:00.000Z"][i % 2];
    let (_, body) = push_rows(&app, &token, batch("second", &halves)).await;
    assert_eq!(body["cursor"], 7500);

    let page = pull_from(&app, &token, 0).await;
    let rows = page["changes"][0]["rows"].as_array().unwrap();
    assert_eq!((rows.len(), &page["has_more"]), (2000, &json!(true)));
    assert_eq!(
        (&rows[0]["id"], &rows[0]["title"]),
        (&json!("g1"), &json!("first"))
    );
    let page = pull_from(&app, &token, 5000).await;
    let rows = page["changes"][0]["rows"].as_array().unwrap();
    for (i, row) in rows.iter().enumerate() {
        assert_eq!(row["id"], format!("g{}", i * 2));
        assert_eq!(row["title"], "second");
    }
}

/* ═══════════════ Tombstone GC (admin-gated) ═══════════════ */

#[tokio::test]
async fn admin_gc_prunes_old_tombstones_keeps_recent_and_live() {
    let (app, state, _dir) = test_app(Some("admin@example.com")).await;
    let (_, body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = body["token"].as_str().unwrap().to_string();
    let admin_id = body["account"]["id"].as_str().unwrap().to_string();

    // Άμεση εισαγωγή τριών rows με ελεγχόμενο server_updated_at:
    //  - live (deleted=0)                    → ΠΟΤΕ δεν κόβεται
    //  - παλιό tombstone (200 μέρες πριν)     → κόβεται σε horizon 90
    //  - πρόσφατο tombstone (τώρα)            → μένει
    for (rid, seq, deleted, sua) in [
        ("r-live", 1, 0, anabasis_api::util::now_iso()),
        ("r-old", 2, 1, anabasis_api::util::iso_days_ago(200)),
        ("r-recent", 3, 1, anabasis_api::util::now_iso()),
    ] {
        sqlx::query(
            "INSERT INTO sync_rows (account_id, tbl, row_id, payload, seq, deleted, server_updated_at)
             VALUES (?, 'goals', ?, '{}', ?, ?, ?)",
        )
        .bind(&admin_id)
        .bind(rid)
        .bind(seq as i64)
        .bind(deleted as i64)
        .bind(sua)
        .execute(&state.pool)
        .await
        .unwrap();
    }

    let (status, body) = call(
        &app,
        "POST",
        "/api/admin/gc?horizon_days=90",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["pruned"].as_u64().unwrap(),
        1,
        "μόνο το παλιό tombstone κόβεται"
    );
    assert_eq!(body["horizon_days"].as_i64().unwrap(), 90);

    let remaining: Vec<String> =
        sqlx::query_scalar("SELECT row_id FROM sync_rows WHERE account_id = ? ORDER BY row_id")
            .bind(&admin_id)
            .fetch_all(&state.pool)
            .await
            .unwrap();
    assert_eq!(
        remaining,
        vec!["r-live".to_string(), "r-recent".to_string()]
    );
}

#[tokio::test]
async fn admin_gc_clamps_horizon_to_safe_minimum() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;
    let (_, body) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = body["token"].as_str().unwrap().to_string();

    // Ζητάμε επικίνδυνα μικρό horizon (0) → clamp στο ελάχιστο ασφαλές (7).
    let (status, body) = call(
        &app,
        "POST",
        "/api/admin/gc?horizon_days=0",
        Some(&admin_token),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["horizon_days"].as_i64().unwrap(),
        7,
        "horizon clamped στο ελάχιστο"
    );
}

#[tokio::test]
async fn admin_gc_requires_admin() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, _user_id) = signed_in_user(&app).await;
    let (status, _) = call(&app, "POST", "/api/admin/gc", Some(&token), None).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

/* ═══════════════ Password/email length DoS caps ═══════════════ */

#[tokio::test]
async fn signup_rejects_overlong_password() {
    let (app, _state, _dir) = test_app(None).await;
    let long = "a".repeat(2000);
    let (status, body) = signup(&app, "big@example.com", &long).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "weak_password");
}

#[tokio::test]
async fn login_overlong_password_is_bad_credentials_without_enumeration() {
    let (app, _state, _dir) = test_app(None).await;
    let (status, _) = signup(&app, "real@example.com", "correcthorsebattery").await;
    assert_eq!(status, StatusCode::OK);

    let long = "a".repeat(2000);
    // Υπαρκτό email + over-length pass → 401 bad_credentials (χωρίς ακριβό hash).
    let (status_known, body_known) = login(&app, "real@example.com", &long).await;
    // Άγνωστο email + over-length pass → ΙΔΙΟ αποτέλεσμα (no enumeration).
    let (status_unknown, body_unknown) = login(&app, "ghost@example.com", &long).await;
    assert_eq!(status_known, StatusCode::UNAUTHORIZED);
    assert_eq!(status_unknown, StatusCode::UNAUTHORIZED);
    assert_eq!(body_known, body_unknown);
    assert_eq!(body_known["error"], "bad_credentials");
}

/* ─────────── Blocker 4: GC-floor reset guard + clock-skew LWW ─────────── */

/// Codex audit §3: μετά το tombstone GC, μια συσκευή που είχε συγχρονίσει ΠΡΙΝ
/// τη διαγραφή (cursor κάτω από το gc_floor) δεν μπορεί πια να μάθει για τη
/// διαγραφή — ο server της ζητά reset αντί να την αφήσει να αναστήσει ghost row.
#[tokio::test]
async fn pull_below_gc_floor_demands_reset() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    async fn push_cursor(app: &Router, token: &str, tbl: &str, row: Value) -> i64 {
        let (status, body) = call(
            app,
            "POST",
            "/api/sync/push",
            Some(token),
            Some(json!({ "changes": [ { "tbl": tbl, "rows": [ row ] } ] })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        body["cursor"].as_i64().unwrap()
    }

    // Συσκευή συγχρονίζει ένα live goal (cursor c1 = ΠΡΙΝ τη διαγραφή).
    let c1 = push_cursor(
        &app,
        &token,
        "goals",
        json!({ "id": "g-del", "user_id": user_id, "title": "live", "updated_at": "2026-01-01T00:00:00Z", "deleted_at": null }),
    )
    .await;

    // Η ίδια γραμμή διαγράφεται (tombstone, seq = c2) και μετά έρχεται κι άλλη.
    let c2 = push_cursor(
        &app,
        &token,
        "goals",
        json!({ "id": "g-del", "user_id": user_id, "title": "live", "updated_at": "2026-02-01T00:00:00Z", "deleted_at": "2026-02-01T00:00:00Z" }),
    )
    .await;
    let c3 = push_cursor(
        &app,
        &token,
        "goals",
        json!({ "id": "g-keep", "user_id": user_id, "title": "keep", "updated_at": "2026-03-01T00:00:00Z", "deleted_at": null }),
    )
    .await;
    assert!(
        c1 < c2 && c2 <= c3,
        "seq πρέπει να προχωρά ({c1} < {c2} <= {c3})"
    );

    // GC με horizon 0 → κόβει το tombstone και ανεβάζει το gc_floor στο c2.
    let pruned = anabasis_api::sync::prune_tombstones(&state.pool, 0)
        .await
        .unwrap();
    assert_eq!(pruned, 1, "το tombstone κόπηκε");
    let gc_floor: i64 = sqlx::query_scalar("SELECT gc_floor FROM accounts WHERE id = ?")
        .bind(&user_id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(gc_floor, c2, "gc_floor = ο seq του κομμένου tombstone");

    // Συσκευή πίσω από το floor (cursor c1) → reset_required.
    let (_, behind) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": c1 })),
    )
    .await;
    assert_eq!(
        behind["reset_required"], true,
        "πίσω από το gc_floor → reset"
    );

    // Φρέσκο pull (cursor 0) και ενημερωμένη συσκευή (cursor c3) → κανένα reset.
    let (_, fresh) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    assert_eq!(
        fresh["reset_required"], false,
        "cursor 0 κατεβάζει όλο το ζωντανό σύνολο"
    );
    let (_, caught_up) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": c3 })),
    )
    .await;
    assert_eq!(
        caught_up["reset_required"], false,
        "ενημερωμένη συσκευή δεν χρειάζεται reset"
    );
}

/// Grok QA5 probe (γύρος 3): ο client σπρώχνει ΠΡΙΝ τραβήξει (sync/index.ts),
/// οπότε μια συσκευή ΠΙΣΩ από το gc_floor έγραφε στον server πριν δει το
/// reset_required του pull — ανασταίνοντας GC-αρισμένο row ("το id στάλθηκε και
/// έμεινε"). Διόρθωση πρωτοκόλλου: το push κουβαλά τον pull cursor· κάτω από το
/// gc_floor ο server απορρίπτει (reset_required, ΜΗΔΕΝ write). Γνήσιο push (cursor
/// πάνω από το floor, 0, ή παλιός client χωρίς cursor) περνά κανονικά.
#[tokio::test]
async fn push_below_gc_floor_rejected_no_resurrection() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    async fn push(app: &Router, token: &str, body: Value) -> Value {
        let (status, body) = call(app, "POST", "/api/sync/push", Some(token), Some(body)).await;
        assert_eq!(status, StatusCode::OK);
        body
    }

    async fn row_count(state: &AppState, user_id: &str) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM sync_rows WHERE account_id = ?")
            .bind(user_id)
            .fetch_one(&state.pool)
            .await
            .unwrap()
    }

    async fn goal_payload(state: &AppState, user_id: &str, id: &str) -> Option<String> {
        sqlx::query_scalar(
            "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = ?",
        )
        .bind(user_id)
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap()
    }

    // Live goal (c1), μετά tombstone της ίδιας γραμμής (c2), μετά άλλο live (c3).
    let c1 = push(&app, &token, json!({ "cursor": 0, "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-del", "user_id": user_id, "title": "live", "updated_at": "2026-01-01T00:00:00Z", "deleted_at": null } ] } ] }))
        .await["cursor"].as_i64().unwrap();
    push(&app, &token, json!({ "cursor": c1, "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-del", "user_id": user_id, "title": "live", "updated_at": "2026-02-01T00:00:00Z", "deleted_at": "2026-02-01T00:00:00Z" } ] } ] })).await;
    let c3 = push(&app, &token, json!({ "cursor": c1, "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-keep", "user_id": user_id, "title": "keep", "updated_at": "2026-03-01T00:00:00Z", "deleted_at": null } ] } ] }))
        .await["cursor"].as_i64().unwrap();

    // GC horizon 0 → κόβει το tombstone του g-del και ανεβάζει το gc_floor.
    anabasis_api::sync::prune_tombstones(&state.pool, 0)
        .await
        .unwrap();
    let gc_floor: i64 = sqlx::query_scalar("SELECT gc_floor FROM accounts WHERE id = ?")
        .bind(&user_id)
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert!(
        gc_floor > c1,
        "gc_floor πάνω από τον cursor c1 της πίσω συσκευής"
    );
    assert!(
        goal_payload(&state, &user_id, "g-del").await.is_none(),
        "το g-del κόπηκε στο GC"
    );

    let rows_before = row_count(&state, &user_id).await;

    // Συσκευή ΠΙΣΩ από το floor (cursor c1) προσπαθεί να αναστήσει το g-del ως live.
    let stale = push(&app, &token, json!({ "cursor": c1, "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-del", "user_id": user_id, "title": "resurrected!", "updated_at": "2026-04-01T00:00:00Z", "deleted_at": null } ] } ] })).await;
    assert_eq!(
        stale["reset_required"], true,
        "push κάτω από gc_floor → reset_required"
    );

    // ΤΙΠΟΤΑ δεν γράφτηκε — το GC-αρισμένο g-del ΔΕΝ αναστήθηκε.
    assert_eq!(
        row_count(&state, &user_id).await,
        rows_before,
        "stale push δεν έγραψε κανένα row"
    );
    assert!(
        goal_payload(&state, &user_id, "g-del").await.is_none(),
        "το g-del δεν ανασταίνεται"
    );

    // Γνήσιες αλλαγές ΔΕΝ χάνονται: ίδια συσκευή με φρέσκο cursor (πάνω από το floor).
    let ok = push(&app, &token, json!({ "cursor": c3, "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-new", "user_id": user_id, "title": "genuine", "updated_at": "2026-05-01T00:00:00Z", "deleted_at": null } ] } ] })).await;
    assert_eq!(
        ok["reset_required"], false,
        "ενημερωμένη συσκευή γράφει κανονικά"
    );
    assert!(
        goal_payload(&state, &user_id, "g-new").await.is_some(),
        "γνήσιο νέο row γράφτηκε"
    );

    // Παλιός client (χωρίς πεδίο cursor): ΓΝΗΣΙΟ νέο row (id που δεν ζει στο
    // graveyard) περνά κανονικά — ο legacy client πρέπει να μπορεί να δημιουργεί.
    let legacy = push(&app, &token, json!({ "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-legacy", "user_id": user_id, "title": "legacy", "updated_at": "2026-06-01T00:00:00Z", "deleted_at": null } ] } ] })).await;
    assert_eq!(
        legacy["reset_required"], false,
        "legacy: γνήσιο νέο id περνά"
    );
    assert!(
        goal_payload(&state, &user_id, "g-legacy").await.is_some(),
        "legacy νέο row γράφτηκε"
    );

    // Codex QA6 bypass: ο ΙΔΙΟΣ legacy client (χωρίς cursor — όπως το live bundle)
    // προσπαθεί να αναστήσει το GC-αρισμένο g-del. Ο A6 gc_floor guard ΔΕΝ τον
    // πιάνει (δεν στέλνει cursor), ΑΛΛΑ το push-side graveyard guard ΑΠΟΡΡΙΠΤΕΙ:
    // reset_required, ΜΗΔΕΝ write — ανεξάρτητα από τον client.
    let rows_pre_legacy = row_count(&state, &user_id).await;
    let legacy_ghost = push(&app, &token, json!({ "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-del", "user_id": user_id, "title": "legacy resurrection!", "updated_at": "2026-07-01T00:00:00Z", "deleted_at": null } ] } ] })).await;
    assert_eq!(
        legacy_ghost["reset_required"], true,
        "legacy resurrection graveyard id → reset_required"
    );
    assert_eq!(
        row_count(&state, &user_id).await,
        rows_pre_legacy,
        "legacy resurrection δεν έγραψε row"
    );
    assert!(
        goal_payload(&state, &user_id, "g-del").await.is_none(),
        "g-del δεν ανασταίνεται από legacy client"
    );
}

/// Codex QA6 (γύρος 4): το live bundle (/assets/index-p6EiHEk-.js) καλεί
/// `syncPush({changes})` ΧΩΡΙΣ cursor και αγνοεί την απάντηση. Ο A6 gc_floor guard
/// (`if let Some(cursor)`) παρακάμπτεται για τέτοιο client, οπότε ένα GC-αρισμένο
/// row ανασταινόταν ως νέα γραμμή. Ο server πρέπει να μπλοκάρει την ανάσταση
/// ΜΟΝΟΣ του (gc_graveyard), ανεξάρτητα από το αν ο client στέλνει cursor.
#[tokio::test]
async fn legacy_push_without_cursor_cannot_resurrect_gc_graveyard_row() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    async fn push(app: &Router, token: &str, body: Value) -> Value {
        let (status, body) = call(app, "POST", "/api/sync/push", Some(token), Some(body)).await;
        assert_eq!(status, StatusCode::OK);
        body
    }
    async fn goal_payload(state: &AppState, user_id: &str, id: &str) -> Option<String> {
        sqlx::query_scalar(
            "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = ?",
        )
        .bind(user_id)
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .unwrap()
    }

    // Live row → tombstone της ίδιας γραμμής. ΟΛΑ ΧΩΡΙΣ cursor, όπως το live bundle.
    let c1 = push(&app, &token, json!({ "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-ghost", "user_id": user_id, "title": "live", "updated_at": "2026-01-01T00:00:00Z", "deleted_at": null } ] } ] }))
        .await["cursor"].as_i64().unwrap();
    push(&app, &token, json!({ "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-ghost", "user_id": user_id, "title": "live", "updated_at": "2026-02-01T00:00:00Z", "deleted_at": "2026-02-01T00:00:00Z" } ] } ] })).await;
    assert!(c1 > 0);

    // GC κόβει το tombstone και γράφει το g-ghost στο gc_graveyard.
    anabasis_api::sync::prune_tombstones(&state.pool, 0)
        .await
        .unwrap();
    assert!(
        goal_payload(&state, &user_id, "g-ghost").await.is_none(),
        "το g-ghost κόπηκε στο GC"
    );

    // Το cached live bundle ξανασπρώχνει το τοπικά-edited ghost ΧΩΡΙΣ cursor.
    let resurrect = push(&app, &token, json!({ "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-ghost", "user_id": user_id, "title": "back from the dead", "updated_at": "2026-03-01T00:00:00Z", "deleted_at": null } ] } ] })).await;
    assert_eq!(
        resurrect["reset_required"], true,
        "graveyard id χωρίς cursor → reset_required"
    );
    assert!(
        goal_payload(&state, &user_id, "g-ghost").await.is_none(),
        "ο server ΔΕΝ ανάστησε το g-ghost ανεξάρτητα από cursor"
    );

    // Το ίδιο batch με ΓΝΗΣΙΟ νέο row + graveyard id: το γνήσιο row δεν χάνεται
    // (δεν κάνουμε whole-push reject — ο legacy client αγνοεί το reset_required
    // και δεν θα ξανάστελνε), το ghost κόβεται.
    let mixed = push(&app, &token, json!({ "changes": [ { "tbl": "goals", "rows": [
        { "id": "g-ghost", "user_id": user_id, "title": "ghost again", "updated_at": "2026-04-01T00:00:00Z", "deleted_at": null },
        { "id": "g-fresh", "user_id": user_id, "title": "genuine", "updated_at": "2026-04-02T00:00:00Z", "deleted_at": null } ] } ] })).await;
    assert_eq!(
        mixed["reset_required"], true,
        "μικτό batch με graveyard id → reset_required"
    );
    assert!(
        goal_payload(&state, &user_id, "g-ghost").await.is_none(),
        "ghost στο μικτό batch κόπηκε"
    );
    assert!(
        goal_payload(&state, &user_id, "g-fresh").await.is_some(),
        "γνήσιο row στο ίδιο batch ΔΕΝ χάθηκε"
    );
}

/// Τα έτοιμα σκαλιά των skills τα φυτεύει κάθε νέα συσκευή μόνη της. Αν ο
/// καθαρισμός έσβηνε το tombstone τους, ένα σκαλί που διέγραψε ο χρήστης θα
/// ξαναγύριζε εκεί, και κάθε επόμενη αλλαγή του θα έπεφτε στο gc_graveyard.
#[tokio::test]
async fn gc_keeps_the_deletion_of_a_built_in_step() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    let built_in = "ss-0002-0000-4000-8000-000000000003";
    let own = "5b0c2f5e-3c1c-4c43-9d8c-0b6f4a1f8f11";
    let step = |id: &str, day: &str, deleted: bool| {
        let at = format!("2026-{day}T00:00:00Z");
        json!({ "changes": [ { "tbl": "skill_steps", "rows": [
            { "id": id, "user_id": user_id, "updated_at": at, "deleted_at": deleted.then_some(at) } ] } ] })
    };
    for id in [built_in, own] {
        let (status, _) = call(
            &app,
            "POST",
            "/api/sync/push",
            Some(&token),
            Some(step(id, "02-01", true)),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }

    let pruned = anabasis_api::sync::prune_tombstones(&state.pool, 0)
        .await
        .unwrap();
    assert_eq!(pruned, 1, "κόβεται μόνο το σκαλί που έφτιαξε ο χρήστης");

    let (_, fresh) = call(
        &app,
        "POST",
        "/api/sync/pull",
        Some(&token),
        Some(json!({ "cursor": 0 })),
    )
    .await;
    let rows = fresh["changes"][0]["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], built_in);
    assert!(!rows[0]["deleted_at"].is_null());

    // Ο χρήστης το επαναφέρει αργότερα («διαγραφή όλων»): γράφεται κανονικά.
    let (_, restored) = call(
        &app,
        "POST",
        "/api/sync/push",
        Some(&token),
        Some(step(built_in, "03-01", false)),
    )
    .await;
    assert_eq!(restored["reset_required"], false);
}

/// Codex audit §3: το LWW συγκρίνει client `updated_at`. Μια συσκευή με μπροστά
/// ρολόι δεν πρέπει να «κλειδώνει» τη γραμμή με μελλοντικό timestamp — ο server
/// κόβει (clamp) ό,τι είναι μπροστά από το δικό του ρολόι, ώστε μια μεταγενέστερη
/// (πραγματική) αλλαγή να μπορεί ακόμα να κερδίσει.
#[tokio::test]
async fn future_dated_push_is_clamped_so_later_edit_still_wins() {
    let (app, state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;

    async fn push(app: &Router, token: &str, row: Value) {
        let (status, _) = call(
            app,
            "POST",
            "/api/sync/push",
            Some(token),
            Some(json!({ "changes": [ { "tbl": "goals", "rows": [ row ] } ] })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
    }

    // Συσκευή με μπροστά ρολόι: γράφει με timestamp πολύ στο μέλλον.
    push(
        &app,
        &token,
        json!({ "id": "g-skew", "user_id": user_id, "title": "fast clock", "updated_at": "2999-01-01T00:00:00Z", "deleted_at": null }),
    )
    .await;

    let payload: String = sqlx::query_scalar(
        "SELECT payload FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'g-skew'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    assert!(
        !payload.contains("2999"),
        "το μελλοντικό updated_at κόπηκε (clamp): {payload}"
    );

    // Μεταγενέστερη, πραγματική αλλαγή με ΜΙΚΡΟΤΕΡΟ raw timestamp από το 2999.
    // Χωρίς clamp θα έχανε ως «stale»· με clamp κερδίζει.
    push(
        &app,
        &token,
        json!({ "id": "g-skew", "user_id": user_id, "title": "correct later", "updated_at": "2100-01-01T00:00:00Z", "deleted_at": null }),
    )
    .await;

    let title: String = sqlx::query_scalar(
        "SELECT json_extract(payload, '$.title') FROM sync_rows WHERE account_id = ? AND tbl = 'goals' AND row_id = 'g-skew'",
    )
    .bind(&user_id)
    .fetch_one(&state.pool)
    .await
    .unwrap();
    assert_eq!(
        title, "correct later",
        "η μεταγενέστερη αλλαγή κέρδισε παρά το μικρότερο raw timestamp"
    );
}

/// Η συσκευή κρατά τη μελλοντική ώρα και ξαναστέλνει το ίδιο row σε κάθε συγχρονισμό.
#[tokio::test]
async fn a_fast_clock_resending_the_same_row_changes_nothing() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, user_id) = signed_in_user(&app).await;
    let ahead = "2999-01-01T00:00:00.000Z";
    let sent = goal(&user_id, "g1", "tablet", ahead);
    let (_, first) = push_rows(&app, &token, vec![sent.clone()]).await;
    let before = pull_from(&app, &token, 0).await;
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;

    let (status, again) = push_rows(&app, &token, vec![sent]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(again["cursor"], first["cursor"]);
    assert_eq!(pull_from(&app, &token, 0).await, before);

    let (_, edited) = push_rows(&app, &token, vec![goal(&user_id, "g1", "edit", ahead)]).await;
    assert_eq!(edited["cursor"], 2, "μια αληθινή αλλαγή γράφεται");
}

/// Passwordless accounts (Google/magic-link) add a password exactly once, then
/// must use the normal change-password flow with the current password.
#[tokio::test]
async fn passwordless_account_can_set_password_once_then_change_it() {
    let (app, state, _dir) = test_app(None).await;
    let (_, body) = signup(&app, "social@example.com", "correcthorsebattery").await;
    let token = body["token"].as_str().unwrap().to_string();
    let account_id = body["account"]["id"].as_str().unwrap().to_string();
    assert_eq!(body["account"]["password_set"], true);

    sqlx::query("UPDATE accounts SET auth_provider = 'google', password_set = 0 WHERE id = ?")
        .bind(&account_id)
        .execute(&state.pool)
        .await
        .unwrap();

    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/set_password",
        Some(&token),
        Some(json!({ "new_password": "newcorrecthorse" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, body) = call(
        &app,
        "POST",
        "/api/auth/set_password",
        Some(&token),
        Some(json!({ "new_password": "anothercorrecthorse" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "password_already_set");

    let (status, _) = call(
        &app,
        "POST",
        "/api/auth/change_password",
        Some(&token),
        Some(json!({
            "current_password": "newcorrecthorse",
            "new_password": "changedcorrecthorse"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = login(&app, "social@example.com", "changedcorrecthorse").await;
    assert_eq!(status, StatusCode::OK);
}

/// Sessions expose a public id (never the token hash), list the current device,
/// and allow revoking another device without revoking the current one.
#[tokio::test]
async fn sessions_list_and_revoke_another_device() {
    let (app, _state, _dir) = test_app(None).await;
    let (_, first) = signup(&app, "devices@example.com", "correcthorsebattery").await;
    let first_token = first["token"].as_str().unwrap().to_string();
    let (_, second) = login(&app, "devices@example.com", "correcthorsebattery").await;
    let second_token = second["token"].as_str().unwrap().to_string();

    let (status, rows) = call(&app, "GET", "/api/auth/sessions", Some(&first_token), None).await;
    assert_eq!(status, StatusCode::OK);
    let rows = rows.as_array().unwrap();
    assert_eq!(rows.len(), 2, "δύο ενεργές συσκευές");
    assert!(rows.iter().any(|s| s["current"] == true));
    assert!(rows.iter().all(|s| s.get("token_hash").is_none()));

    let other = rows.iter().find(|s| s["current"] == false).unwrap();
    let other_id = other["id"].as_str().unwrap().to_string();
    let (status, _) = call(
        &app,
        "POST",
        &format!("/api/auth/sessions/{other_id}/revoke"),
        Some(&first_token),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = call(&app, "GET", "/api/me", Some(&second_token), None).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "η άλλη συσκευή αποσυνδέθηκε"
    );

    let (status, rows) = call(&app, "GET", "/api/auth/sessions", Some(&first_token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(rows.as_array().unwrap().len(), 1);

    let current_id = rows[0]["id"].as_str().unwrap().to_string();
    let (status, body) = call(
        &app,
        "POST",
        &format!("/api/auth/sessions/{current_id}/revoke"),
        Some(&first_token),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"], "current_session");
}

/// Admin can grant/revoke Pro manually; `/api/me` reflects the active state and
/// an expired/missing plan is treated as free by the server.
#[tokio::test]
async fn admin_grants_and_revokes_pro_plan() {
    let (app, _state, _dir) = test_app(Some("admin@example.com")).await;
    let (_, admin) = signup(&app, "admin@example.com", "correcthorsebattery").await;
    let admin_token = admin["token"].as_str().unwrap().to_string();
    let (_, user) = signup(&app, "pro@example.com", "correcthorsebattery").await;
    let user_token = user["token"].as_str().unwrap().to_string();
    let user_id = user["account"]["id"].as_str().unwrap().to_string();

    let (status, body) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/plan"),
        Some(&admin_token),
        Some(json!({ "plan": "pro", "days": 60 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["plan"], "pro");
    assert_eq!(body["plan_active"], true);
    let first_expiry = body["plan_expires_at"].as_str().unwrap().to_string();

    // A second grant extends from the active expiry, not from now.
    let (status, extended) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/plan"),
        Some(&admin_token),
        Some(json!({ "plan": "pro", "days": 30 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        extended["plan_expires_at"].as_str().unwrap() > first_expiry.as_str(),
        "second grant must extend the active plan"
    );

    let (status, me) = call(&app, "GET", "/api/me", Some(&user_token), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["plan"], "pro");
    assert_eq!(me["plan_active"], true);
    assert!(me["plan_expires_at"].is_string());

    // Indefinite comp: active, no expiry, revoked explicitly.
    let (status, body) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/plan"),
        Some(&admin_token),
        Some(json!({ "plan": "pro", "indefinite": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["plan_active"], true);
    assert!(body["plan_expires_at"].is_null());

    let (status, body) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/plan"),
        Some(&admin_token),
        Some(json!({ "plan": "free" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["plan_active"], false);

    let (status, _) = call(
        &app,
        "POST",
        &format!("/api/admin/users/{user_id}/plan"),
        Some(&admin_token),
        Some(json!({ "plan": "enterprise" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}
