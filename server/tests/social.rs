//! Προφίλ, φίλοι, προσκλήσεις, αποκλεισμός και αναφορές.

mod common;

use anabasis_api::app::AppState;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use base64::Engine;
use common::*;
use serde_json::{json, Value};
use tower::ServiceExt;

const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

struct Climber {
    token: String,
    id: String,
}

impl Climber {
    async fn get(&self, app: &Router, uri: &str) -> (StatusCode, Value) {
        call(app, "GET", uri, Some(&self.token), None).await
    }

    async fn post(&self, app: &Router, uri: &str, body: Value) -> (StatusCode, Value) {
        call(app, "POST", uri, Some(&self.token), Some(body)).await
    }

    async fn profile(&self, app: &Router, patch: Value) -> Value {
        let (status, body) = self.post(app, "/api/social/profile", patch).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn ask(&self, app: &Router, username: &str) -> (StatusCode, Value) {
        let body = json!({ "username": username });
        self.post(app, "/api/social/requests", body).await
    }

    async fn accept(&self, app: &Router, other: &Climber) -> StatusCode {
        let uri = format!("/api/social/requests/{}/accept", other.id);
        self.post(app, &uri, json!({})).await.0
    }

    async fn remove(&self, app: &Router, other: &Climber) {
        let uri = format!("/api/social/friends/{}/remove", other.id);
        assert_eq!(self.post(app, &uri, json!({})).await.0, StatusCode::OK);
    }

    /// `(username, σχέση)` για κάθε γραμμή της λίστας του.
    async fn people(&self, app: &Router) -> Vec<(String, String)> {
        let (status, body) = self.get(app, "/api/social/friends").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
        let rows = body.as_array().unwrap().iter();
        rows.map(|p| (text(&p["username"]), text(&p["friendship"])))
            .collect()
    }

    async fn invite_token(&self, app: &Router) -> String {
        let (status, body) = self.get(app, "/api/social/invite").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["token"].as_str().unwrap().to_string()
    }

    async fn open_invite(&self, app: &Router, token: &str) -> (StatusCode, Value) {
        let uri = format!("/api/social/invite/{token}/accept");
        self.post(app, &uri, json!({})).await
    }
}

async fn climber(app: &Router, username: &str) -> Climber {
    let (token, id) = new_account(app, &format!("{username}@example.com")).await;
    let climber = Climber { token, id };
    climber.profile(app, json!({ "username": username })).await;
    climber
}

async fn friends(app: &Router, a: &Climber, b: &Climber) {
    let token = a.invite_token(app).await;
    assert_eq!(b.open_invite(app, &token).await.0, StatusCode::OK);
}

fn is_not_found((status, body): (StatusCode, Value)) -> bool {
    status == StatusCode::NOT_FOUND && body["error"] == "not_found"
}

// ── Το προφίλ μου ───────────────────────────────────────────────────────────────

#[tokio::test]
async fn the_profile_is_cleaned_and_empty_fields_are_cleared() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let profile = me
        .profile(
            &app,
            json!({
                "username": " @Alpine_1 ",
                "display_name": "  Νίκη \n Παπά\t",
                "bio": "Front lever\r\nμέσα στο 2027 ".repeat(20),
            }),
        )
        .await;
    assert_eq!(profile["username"], "alpine_1");
    assert_eq!(profile["display_name"], "Νίκη Παπά");
    let bio = profile["bio"].as_str().unwrap();
    assert!(bio.starts_with("Front lever μέσα στο 2027 Front"), "{bio}");
    assert_eq!(bio.chars().count(), 160);
    assert_eq!(profile["share_profile"], false, "κλειστό από την αρχή");

    let account = common::me(&app, &me.token).await;
    assert_eq!(account["display_name"], "Νίκη Παπά");
    assert_eq!(account["username"], "alpine_1");

    let cleared = json!({ "username": "", "display_name": " ", "bio": "" });
    let profile = me.profile(&app, cleared).await;
    for field in ["username", "display_name", "bio"] {
        assert_eq!(profile[field], Value::Null, "{field}");
    }
}

#[tokio::test]
async fn a_username_belongs_to_one_person() {
    let (app, _state, _dir) = test_app(None).await;
    climber(&app, "taken").await;
    let me = climber(&app, "me_").await;
    for (name, error) in [
        ("TAKEN", "username_taken"),
        ("ab", "invalid_username"),
        ("έλληνας", "invalid_username"),
        ("has space", "invalid_username"),
        ("a_name_that_is_too_long", "invalid_username"),
    ] {
        let uri = "/api/social/profile";
        let (_, body) = me.post(&app, uri, json!({ "username": name })).await;
        assert_eq!(body["error"], error, "{name}");
    }
    assert_eq!(common::me(&app, &me.token).await["username"], "me_");
}

#[tokio::test]
async fn nobody_can_pass_for_the_app() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    for name in [
        "admin",
        "Support",
        "help",
        "moderator",
        "billing",
        "_admin_1",
        "sup_port",
        "anabasis",
        "anabasis_team",
        "the_ana_basis",
    ] {
        let uri = "/api/social/profile";
        let (status, body) = me.post(&app, uri, json!({ "username": name })).await;
        assert_eq!(status, StatusCode::CONFLICT, "{name}");
        assert_eq!(body["error"], "username_taken", "{name}");
    }
    for name in ["administer", "helpful_nikos", "maria_k", "2027"] {
        let profile = me.profile(&app, json!({ "username": name })).await;
        assert_eq!(profile["username"], name);
    }
    let owner = admin(&app, &state).await;
    let profile = owner.profile(&app, json!({ "username": "anabasis" })).await;
    assert_eq!(profile["username"], "anabasis");
}

#[tokio::test]
async fn a_name_is_what_it_looks_like() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    for name in [
        "Νίκη Παπαϊωάννου-Αΐδα",
        "ᾯδὴ Ἀθηνᾶ",
        "O'Neil",
        "Seán O’Brien",
        "Nguyễn Thị Ánh",
        "محمد",
        "李小龍",
        "ကြောင်း",
        "Άννα 👩‍👩‍👧‍👦 ❤️‍🔥 🧗🏽‍♀️",
        "🏴󠁧󠁢󠁳󠁣󠁴󠁿 🇬🇷 1️⃣",
        "🏔️",
        ":)",
    ] {
        let profile = me
            .profile(&app, json!({ "display_name": name, "bio": name }))
            .await;
        assert_eq!(profile["display_name"], name);
        assert_eq!(profile["bio"], name);
    }

    let stacked = format!("A{}", "\u{301}\u{200B}".repeat(39));
    for (raw, clean) in [
        ("\u{200B}", Value::Null),
        ("\u{3164}", Value::Null),
        ("\u{2800} \u{200D}\u{FE0F}", Value::Null),
        ("\u{301}\u{301}", Value::Null),
        ("\u{E0041}\u{E0042}", Value::Null),
        ("\u{202E}ecilA", json!("ecilA")),
        ("Al\u{200D}ice\u{2067}\u{AD}", json!("Alice")),
        ("Νι\u{301}κη", json!("Νίκη")),
        (&stacked, json!("Á\u{301}\u{301}\u{301}")),
    ] {
        let profile = me
            .profile(&app, json!({ "display_name": raw, "bio": raw }))
            .await;
        assert_eq!(profile["display_name"], clean, "{raw:?}");
        assert_eq!(profile["bio"], clean, "{raw:?}");
    }
}

#[tokio::test]
async fn the_profile_saves_everything_or_nothing() {
    let (app, _state, _dir) = test_app(None).await;
    climber(&app, "taken").await;
    let me = climber(&app, "me_").await;
    for (patch, error) in [
        (
            json!({ "username": "fresh", "bio": "x", "avatar_url": "data:text/html;base64,AAAA" }),
            "invalid_avatar",
        ),
        (
            json!({ "username": "taken", "bio": "x", "avatar_url": PNG }),
            "username_taken",
        ),
    ] {
        let (_, body) = me.post(&app, "/api/social/profile", patch).await;
        assert_eq!(body["error"], error);
        let (_, profile) = me.get(&app, "/api/social/me").await;
        assert_eq!(profile["username"], "me_");
        assert_eq!(profile["bio"], Value::Null);
        assert_eq!(profile["avatar_url"], Value::Null);
    }
}

#[tokio::test]
async fn the_picture_has_a_secret_address_that_changes() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let first = me.profile(&app, json!({ "avatar_url": PNG })).await;
    let first = first["avatar_url"].as_str().unwrap().to_string();
    assert_eq!(
        common::me(&app, &me.token).await["avatar_url"],
        first.as_str()
    );

    let fetch = |uri: String| {
        let app = app.clone();
        async move {
            let request = Request::get(uri).body(Body::empty()).unwrap();
            app.oneshot(request).await.unwrap()
        }
    };
    let image = fetch(first.clone()).await;
    assert_eq!(image.status(), StatusCode::OK);
    assert_eq!(image.headers()["content-type"], "image/png");
    assert_eq!(image.headers()["x-content-type-options"], "nosniff");

    let second = me.profile(&app, json!({ "avatar_url": PNG })).await;
    assert_ne!(second["avatar_url"], first.as_str());
    assert_eq!(fetch(first).await.status(), StatusCode::NOT_FOUND);
    let none = me.profile(&app, json!({ "avatar_url": "" })).await;
    assert_eq!(none["avatar_url"], Value::Null);
}

fn data_url(mime: &str, image: &[u8]) -> String {
    let image = base64::engine::general_purpose::STANDARD.encode(image);
    format!("data:{mime};base64,{image}")
}

/// Αντίγραφο της εικόνας με άλλα bytes στη θέση `at`.
fn patched(image: &[u8], at: usize, bytes: &[u8]) -> Vec<u8> {
    let mut image = image.to_vec();
    image[at..at + bytes.len()].copy_from_slice(bytes);
    image
}

const AVATAR_PNG: &[u8] = include_bytes!("images/avatar.png");
const AVATAR_JPG: &[u8] = include_bytes!("images/avatar.jpg");
const AVATAR_WEBP: &[u8] = include_bytes!("images/avatar.webp");
const ALPHA_WEBP: &[u8] = include_bytes!("images/alpha.webp");
const LOSSLESS_WEBP: &[u8] = include_bytes!("images/lossless.webp");

#[tokio::test]
async fn a_picture_is_a_real_image_of_a_size_everyone_can_open() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let mut url = Value::Null;
    for (mime, image) in [
        ("image/png", AVATAR_PNG),
        ("image/jpeg", AVATAR_JPG),
        ("image/jpg", AVATAR_JPG),
        ("image/webp", ALPHA_WEBP),
        ("image/webp", LOSSLESS_WEBP),
        ("image/webp", AVATAR_WEBP),
    ] {
        let patch = json!({ "avatar_url": data_url(mime, image) });
        url = me.profile(&app, patch).await["avatar_url"].clone();
    }

    let sof = AVATAR_JPG
        .windows(2)
        .position(|marker| marker == b"\xff\xc0")
        .unwrap();
    // Ένα περιττό 0xff πριν από το αληθινό μέγεθος, και ένα ψεύτικο εκεί όπου θα κατέληγε
    // όποιος το διάβαζε ως τμήμα. Οι browsers βλέπουν 9000×9000.
    let mut padded = patched(AVATAR_JPG, sof + 5, &[0x23, 0x28, 0x23, 0x28]);
    padded.insert(sof, 0xff);
    padded.resize(sof + 2 + 0xc000, 0);
    padded.extend(b"\xff\xc0\x00\x0b\x08\x01\x00\x01\x00\x01\x01\x11\x00");

    for (what, mime, image) in [
        (
            "11500 px",
            "image/png",
            &patched(AVATAR_PNG, 16, &[0, 0, 0x2c, 0xec])[..],
        ),
        (
            "513 px",
            "image/png",
            &patched(AVATAR_PNG, 20, &[0, 0, 2, 1]),
        ),
        ("0 px", "image/png", &patched(AVATAR_PNG, 16, &[0; 4])),
        (
            "9000 px",
            "image/jpeg",
            &patched(AVATAR_JPG, sof + 5, &[0x23, 0x28]),
        ),
        ("κρυμμένα 9000 px", "image/jpeg", &padded),
        (
            "16383 px",
            "image/webp",
            &patched(AVATAR_WEBP, 26, &[0xff, 0x3f]),
        ),
        (
            "16383 px",
            "image/webp",
            &patched(LOSSLESS_WEBP, 21, &[0xff, 0xff]),
        ),
        (
            "65536 px",
            "image/webp",
            &patched(ALPHA_WEBP, 24, &[0xff, 0xff]),
        ),
        ("JPEG ως PNG", "image/png", AVATAR_JPG),
        ("PNG ως WebP", "image/webp", AVATAR_PNG),
        ("κείμενο", "image/png", b"<script>alert(1)</script>"),
        ("μισή κεφαλίδα", "image/jpeg", &AVATAR_JPG[..sof + 4]),
        ("τίποτα", "image/webp", b""),
    ] {
        let patch = json!({ "avatar_url": data_url(mime, image) });
        let (status, body) = me.post(&app, "/api/social/profile", patch).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{what}");
        assert_eq!(body["error"], "invalid_avatar", "{what}");
    }
    let (_, profile) = me.get(&app, "/api/social/me").await;
    assert_eq!(profile["avatar_url"], url, "η παλιά εικόνα μένει");

    // Ό,τι είχε περάσει πριν από τον έλεγχο δεν σερβίρεται πια.
    let request = || {
        Request::get(url.as_str().unwrap())
            .body(Body::empty())
            .unwrap()
    };
    let served = app.clone().oneshot(request()).await.unwrap();
    assert_eq!(served.headers()["content-type"], "image/webp");
    sqlx::query("UPDATE accounts SET avatar_url = ?")
        .bind(data_url(
            "image/png",
            &patched(AVATAR_PNG, 16, &[0, 0, 0x2c, 0xec]),
        ))
        .execute(&state.pool)
        .await
        .unwrap();
    let served = app.clone().oneshot(request()).await.unwrap();
    assert_eq!(served.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn published_numbers_are_kept_within_reason() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let friend = climber(&app, "friend").await;
    friends(&app, &me, &friend).await;

    let (status, body) = me
        .post(
            &app,
            "/api/social/stats",
            json!({
                "xp": 18_615, "week_xp": 999_999_999, "streak_days": 3, "longest_streak_days": 1,
                "badges": ["week-streak", "first-ascent", "<script>", "week-streak"],
                "ladders": [
                    { "skill": 2, "done": 3, "total": 5 },
                    { "skill": 2, "done": 1, "total": 5 },
                    { "skill": 1, "done": 0, "total": 6 },
                    { "skill": 3, "done": 9, "total": 5 },
                    { "skill": 4, "done": 0, "total": 0 }
                ]
            }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["altitude_m"], 1861);

    let (_, list) = friend.get(&app, "/api/social/friends").await;
    let seen = &list[0];
    assert_eq!(seen["altitude_m"], 1861);
    assert_eq!(seen["week_m"], 1861, "όχι περισσότερα από το σύνολο");
    assert_eq!(seen["longest_streak_days"], 3);
    assert_eq!(seen["badges"], json!(["first-ascent", "week-streak"]));
    assert_eq!(
        seen["ladders"],
        json!([{ "skill": 1, "done": 0, "total": 6 }, { "skill": 2, "done": 3, "total": 5 }])
    );
    assert!(seen.get("email").is_none());

    let below = json!({ "xp": -5, "streak_days": -1, "longest_streak_days": -1 });
    let (_, body) = me.post(&app, "/api/social/stats", below).await;
    assert_eq!(body["altitude_m"], 0);
}

#[tokio::test]
async fn the_week_empties_when_nothing_new_arrives() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let friend = climber(&app, "friend").await;
    friends(&app, &me, &friend).await;
    let stats = json!({ "xp": 900, "week_xp": 300, "streak_days": 0, "longest_streak_days": 0 });
    me.post(&app, "/api/social/stats", stats).await;
    let (_, list) = friend.get(&app, "/api/social/friends").await;
    assert_eq!(list[0]["week_m"], 30);

    sqlx::query("UPDATE profile_stats SET week_xp_at = ?")
        .bind(anabasis_api::util::iso_days_ago(8))
        .execute(&state.pool)
        .await
        .unwrap();
    let (_, list) = friend.get(&app, "/api/social/friends").await;
    assert_eq!(list[0]["week_m"], 0);
    assert_eq!(list[0]["altitude_m"], 90);
}

// ── Φιλία ───────────────────────────────────────────────────────────────────────

#[tokio::test]
async fn a_request_becomes_a_friendship_only_when_the_other_accepts() {
    let (app, _state, _dir) = test_app(None).await;
    let a = climber(&app, "aaa").await;
    let b = climber(&app, "bbb").await;
    assert_eq!(a.ask(&app, "@BBB").await.1["status"], "pending");
    assert_eq!(
        a.ask(&app, "bbb").await.1["status"],
        "pending",
        "δεύτερο πάτημα"
    );
    assert_eq!(a.people(&app).await, [("bbb".into(), "out".into())]);
    assert_eq!(b.people(&app).await, [("aaa".into(), "in".into())]);
    assert_eq!(common::me(&app, &b.token).await["friend_requests"], 1);
    assert_eq!(common::me(&app, &a.token).await["friend_requests"], 0);

    // Όποιος ζητά φιλία φαίνεται σε αυτόν που ρωτά, όχι ανάποδα.
    assert_eq!(b.get(&app, "/api/social/user/aaa").await.0, StatusCode::OK);
    assert!(is_not_found(a.get(&app, "/api/social/user/bbb").await));

    assert_eq!(
        a.accept(&app, &b).await,
        StatusCode::NOT_FOUND,
        "δεν αποδέχεσαι το δικό σου αίτημα"
    );
    assert_eq!(b.accept(&app, &a).await, StatusCode::OK);
    assert_eq!(a.people(&app).await, [("bbb".into(), "friend".into())]);
    assert_eq!(b.people(&app).await, [("aaa".into(), "friend".into())]);
    let (_, seen) = a.get(&app, "/api/social/user/bbb").await;
    assert_eq!(seen["friendship"], "friend");
    assert_eq!(a.ask(&app, "bbb").await.1["error"], "already_friends");

    a.remove(&app, &b).await;
    assert!(a.people(&app).await.is_empty() && b.people(&app).await.is_empty());
}

#[tokio::test]
async fn asking_shows_nothing_of_the_other_until_they_accept() {
    let (app, _state, _dir) = test_app(None).await;
    let a = climber(&app, "aaa").await;
    let b = climber(&app, "bbb").await;
    for (person, name) in [(&a, "Άννα"), (&b, "Βασίλης")] {
        let profile = json!({ "display_name": name, "bio": "Κάτι δικό μου", "avatar_url": PNG });
        person.profile(&app, profile).await;
        let stats = json!({ "xp": 5000, "week_xp": 300, "streak_days": 4,
            "longest_streak_days": 9, "badges": ["first-ascent"],
            "ladders": [{ "skill": 2, "done": 1, "total": 5 }] });
        let (status, body) = person.post(&app, "/api/social/stats", stats).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    let row = async |viewer: &Climber| {
        let (_, list) = viewer.get(&app, "/api/social/friends").await;
        list[0].clone()
    };

    a.ask(&app, "bbb").await;
    let waiting = row(&a).await;
    assert_eq!(waiting["username"], "bbb", "αυτό το ήξερε ήδη");
    for hidden in ["display_name", "bio", "avatar_url"] {
        assert_eq!(waiting[hidden], Value::Null, "{hidden}");
    }
    for number in ["altitude_m", "week_m", "streak_days", "longest_streak_days"] {
        assert_eq!(waiting[number], 0, "{number}");
    }
    assert_eq!(
        (&waiting["badges"], &waiting["ladders"]),
        (&json!([]), &json!([]))
    );

    // Ο άλλος βλέπει ποιος του το ζητά, αλλιώς πώς θα αποφασίσει;
    let asking = row(&b).await;
    assert_eq!(
        (&asking["display_name"], &asking["altitude_m"]),
        (&json!("Άννα"), &json!(500))
    );

    // Με ανοιχτό προφίλ δεν υπάρχει τίποτα να κρυφτεί.
    b.profile(&app, json!({ "share_profile": true })).await;
    assert_eq!(row(&a).await["display_name"], "Βασίλης");
    b.profile(&app, json!({ "share_profile": false })).await;
    assert_eq!(row(&a).await["display_name"], Value::Null);

    b.accept(&app, &a).await;
    let friend = row(&a).await;
    assert_eq!(
        (&friend["display_name"], &friend["altitude_m"]),
        (&json!("Βασίλης"), &json!(500))
    );
    assert_eq!(friend["ladders"][0]["done"], 1);
}

#[tokio::test]
async fn asking_each_other_makes_one_friendship_even_at_the_same_moment() {
    let (app, state, _dir) = test_app(None).await;
    let a = climber(&app, "aaa").await;
    let b = climber(&app, "bbb").await;
    for round in 0..10 {
        let (first, second) = tokio::join!(a.ask(&app, "bbb"), b.ask(&app, "aaa"));
        assert_eq!(
            (first.0, second.0),
            (StatusCode::OK, StatusCode::OK),
            "{round}"
        );
        let edges: Vec<String> = sqlx::query_scalar("DELETE FROM friendships RETURNING status")
            .fetch_all(&state.pool)
            .await
            .unwrap();
        assert_eq!(edges, ["accepted"], "{round}");
    }
}

#[tokio::test]
async fn nobody_learns_who_exists() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let closed = climber(&app, "closed").await;
    climber(&app, "private").await;
    sqlx::query("UPDATE accounts SET disabled = 1 WHERE id = ?")
        .bind(&closed.id)
        .execute(&state.pool)
        .await
        .unwrap();
    for name in ["nobody", "closed", "me_", "x", "κάποιος"] {
        assert!(is_not_found(me.ask(&app, name).await), "{name}");
    }
    for name in ["nobody", "closed", "private"] {
        let uri = format!("/api/social/user/{name}");
        assert!(is_not_found(me.get(&app, &uri).await), "{name}");
        let uri = format!("/api/social/public/user/{name}");
        assert!(is_not_found(call(&app, "GET", &uri, None, None).await));
    }
}

#[tokio::test]
async fn a_closed_account_leaves_every_list_and_count() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let friend = climber(&app, "friend").await;
    let sender = climber(&app, "sender").await;
    friends(&app, &me, &friend).await;
    sender.ask(&app, "me_").await;
    assert_eq!(me.people(&app).await.len(), 2);

    sqlx::query("UPDATE accounts SET disabled = 1 WHERE id != ?")
        .bind(&me.id)
        .execute(&state.pool)
        .await
        .unwrap();
    assert!(me.people(&app).await.is_empty());
    let (_, profile) = me.get(&app, "/api/social/me").await;
    assert_eq!(profile["friends_count"], 0);
    assert_eq!(profile["incoming_count"], 0);
    assert_eq!(common::me(&app, &me.token).await["friend_requests"], 0);
}

/// `count` λογαριασμοί χωρίς κωδικό, με ids και ονόματα `crowd_1`, `crowd_2`…
async fn crowd(state: &AppState, count: i64) {
    sqlx::query(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO accounts (id, email, password_hash, created_at, username)
         SELECT 'crowd_' || i, 'crowd_' || i || '@example.com', '', '2026-01-01T00:00:00Z',
                'crowd_' || i
         FROM n",
    )
    .bind(count)
    .execute(&state.pool)
    .await
    .unwrap();
}

/// Σχέση ανάμεσα στον `id` και σε όλο το πλήθος: `received`, `sent` ή `accepted`.
async fn join_crowd(state: &AppState, id: &str, kind: &str) {
    sqlx::query(
        "INSERT INTO friendships
         SELECT CASE WHEN ?2 = 'sent' THEN ?1 ELSE id END,
                CASE WHEN ?2 = 'sent' THEN id ELSE ?1 END,
                CASE WHEN ?2 = 'accepted' THEN 'accepted' ELSE 'pending' END,
                created_at, created_at
         FROM accounts WHERE id LIKE 'crowd_%'",
    )
    .bind(id)
    .bind(kind)
    .execute(&state.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn nobody_is_buried_under_requests() {
    let (app, state, _dir) = test_app(None).await;
    let coach = climber(&app, "coach").await;
    let late = climber(&app, "late").await;
    crowd(&state, 299).await;
    join_crowd(&state, &coach.id, "received").await;
    let last = climber(&app, "last").await;
    assert_eq!(last.ask(&app, "coach").await.1["status"], "pending");

    let (status, body) = late.ask(&app, "coach").await;
    assert_eq!(
        (status, &body["error"]),
        (StatusCode::CONFLICT, &json!("too_many_received"))
    );
    assert_eq!(last.ask(&app, "coach").await.1["status"], "pending");
    assert_eq!(coach.people(&app).await.len(), 300, "τα βλέπει όλα");

    // Γεμάτος, δέχεται, ζητά και καλεί κανονικά.
    assert_eq!(coach.ask(&app, "crowd_1").await.1["status"], "accepted");
    assert_eq!(coach.ask(&app, "late").await.1["status"], "pending");
    friends(&app, &coach, &climber(&app, "guest").await).await;

    // Όσα έστειλαν λογαριασμοί που έκλεισαν δεν πιάνουν θέση.
    sqlx::query("DELETE FROM friendships WHERE requester_id = ?")
        .bind(&coach.id)
        .execute(&state.pool)
        .await
        .unwrap();
    let other = climber(&app, "other").await;
    assert_eq!(other.ask(&app, "coach").await.1["status"], "pending");
    assert_eq!(
        late.ask(&app, "coach").await.1["error"],
        "too_many_received"
    );
    sqlx::query("UPDATE accounts SET disabled = 1 WHERE id LIKE 'crowd_%'")
        .execute(&state.pool)
        .await
        .unwrap();
    assert_eq!(late.ask(&app, "coach").await.1["status"], "pending");
}

#[tokio::test]
async fn nobody_sends_requests_without_end() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    crowd(&state, 199).await;
    join_crowd(&state, &me.id, "sent").await;
    let class: Vec<_> = [climber(&app, "one").await, climber(&app, "two").await].into();
    assert_eq!(me.ask(&app, "one").await.1["status"], "pending");
    assert_eq!(me.ask(&app, "two").await.1["error"], "too_many_sent");
    me.remove(&app, &class[0]).await;
    assert_eq!(me.ask(&app, "two").await.1["status"], "pending");
}

#[tokio::test]
async fn a_very_long_list_still_shows_every_request() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    crowd(&state, 1200).await;
    join_crowd(&state, &me.id, "accepted").await;
    climber(&app, "newcomer").await.ask(&app, "me_").await;
    let people = me.people(&app).await;
    assert_eq!(people.len(), 1000);
    assert_eq!(people[0], ("newcomer".into(), "in".into()));
}

// ── Αναζήτηση ───────────────────────────────────────────────────────────────────

#[tokio::test]
async fn search_finds_only_open_profiles() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "alpine_me").await;
    let open = climber(&app, "alpine_open").await;
    climber(&app, "alpine_private").await;
    let public = json!({ "share_profile": true, "display_name": "Νίκη Βουνό" });
    open.profile(&app, public).await;
    me.profile(&app, json!({ "share_profile": true })).await;

    // νίκη, ΝΙΚΗ, νικη: όπως κι αν γραφτεί.
    let greek = [
        "%CE%BD%CE%AF%CE%BA%CE%B7",
        "%CE%9D%CE%99%CE%9A%CE%97",
        "%CE%BD%CE%B9%CE%BA%CE%B7",
    ];
    for query in ["alp", "@ALPINE_OPEN"].into_iter().chain(greek) {
        let uri = format!("/api/social/search?q={query}");
        let (status, found) = me.get(&app, &uri).await;
        assert_eq!(status, StatusCode::OK);
        let names: Vec<_> = found.as_array().unwrap().iter().collect();
        assert_eq!(names.len(), 1, "{query}");
        assert_eq!(names[0]["username"], "alpine_open");
        assert_eq!(names[0]["friendship"], Value::Null);
    }
    me.ask(&app, "alpine_open").await;
    let (_, found) = me.get(&app, "/api/social/search?q=alp").await;
    assert_eq!(found[0]["friendship"], "out");
    let (_, found) = me.get(&app, "/api/social/search?q=a").await;
    assert_eq!(found, json!([]), "ένα γράμμα δεν φτάνει");

    // Χωρίς σύνδεση: ανοιχτό προφίλ ναι, εσωτερικός αριθμός όχι.
    let uri = "/api/social/public/user/alpine_open";
    let (status, seen) = call(&app, "GET", uri, None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(seen["display_name"], "Νίκη Βουνό");
    assert_eq!(seen["account_id"], Value::Null);
    let (status, _) = call(&app, "GET", "/api/social/search?q=alp", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn invented_numbers_do_not_hide_anyone_from_search() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let public = |name: &str| json!({ "share_profile": true, "display_name": name });
    let real = climber(&app, "niki_real").await;
    real.profile(&app, public("Νίκη Π.")).await;
    let loose = climber(&app, "old_friend").await;
    loose.profile(&app, public("Η Νίκη")).await;
    sqlx::query("UPDATE accounts SET created_at = '2026-01-01T00:00:00Z' WHERE id = ?")
        .bind(&loose.id)
        .execute(&state.pool)
        .await
        .unwrap();
    let stats = json!({ "xp": 100_000_000_000_i64, "week_xp": 100_000_000_000_i64,
        "streak_days": 0, "longest_streak_days": 0 });
    for i in 0..8 {
        let fake = climber(&app, &format!("aa_{i}")).await;
        fake.profile(&app, public("Νίκη Π.")).await;
        let (_, body) = fake.post(&app, "/api/social/stats", stats.clone()).await;
        assert_eq!(body["altitude_m"], 500_000);
    }

    let (_, found) = me
        .get(&app, "/api/social/search?q=%CE%BD%CE%B9%CE%BA%CE%B7")
        .await;
    assert_eq!(found.as_array().unwrap().len(), 8);
    assert_eq!(
        found[0]["username"], "niki_real",
        "αρχίζει έτσι και ήρθε πρώτος"
    );
    assert_eq!(
        (&found[1]["altitude_m"], &found[1]["week_m"]),
        (&json!(500_000), &json!(3000))
    );
    let (_, found) = me.get(&app, "/api/social/search?q=aa_7").await;
    assert_eq!(found[0]["username"], "aa_7", "το ακριβές username πρώτο");
}

// ── Πρόσκληση ───────────────────────────────────────────────────────────────────

#[tokio::test]
async fn an_invite_link_makes_friends_without_a_username() {
    let (app, _state, _dir) = test_app(None).await;
    let (token, id) = new_account(&app, "host@example.com").await;
    let host = Climber { token, id };
    let guest = climber(&app, "guest").await;
    host.profile(&app, json!({ "display_name": "Νίκη" })).await;

    let link = host.invite_token(&app).await;
    assert_eq!(link, host.invite_token(&app).await, "ο ίδιος κάθε φορά");
    let uri = format!("/api/social/public/invite/{link}");
    let (status, preview) = call(&app, "GET", &uri, None, None).await;
    assert_eq!(status, StatusCode::OK, "ανοίγει και με κλειστό προφίλ");
    assert_eq!(
        preview,
        json!({ "username": null, "display_name": "Νίκη", "avatar_url": null, "altitude_m": 0 })
    );

    let own = host.open_invite(&app, &link).await;
    assert_eq!(own.1["error"], "own_invite", "όχι ο ίδιος");
    assert_eq!(guest.open_invite(&app, &link).await.1["status"], "accepted");
    assert_eq!(host.people(&app).await, [("guest".into(), "friend".into())]);
    assert_eq!(guest.people(&app).await, [("".into(), "friend".into())]);
    let again = guest.open_invite(&app, &link).await;
    assert_eq!(again.1["error"], "already_friends");

    // Νέος σύνδεσμος: ο παλιός σβήνει, οι φίλοι μένουν.
    let (_, fresh) = host.post(&app, "/api/social/invite/reset", json!({})).await;
    assert_ne!(fresh["token"], link.as_str());
    let (status, _) = call(&app, "GET", &uri, None, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(is_not_found(guest.open_invite(&app, &link).await));
    assert_eq!(host.people(&app).await.len(), 1);
}

#[tokio::test]
async fn a_removed_friend_cannot_return_with_the_old_link() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let former = climber(&app, "former").await;
    let stays = climber(&app, "stays").await;
    let link = me.invite_token(&app).await;
    let theirs = former.invite_token(&app).await;
    for friend in [&former, &stays] {
        assert_eq!(friend.open_invite(&app, &link).await.0, StatusCode::OK);
    }

    me.remove(&app, &former).await;
    assert!(is_not_found(former.open_invite(&app, &link).await));
    let preview = format!("/api/social/public/invite/{link}");
    assert!(is_not_found(call(&app, "GET", &preview, None, None).await));
    assert_eq!(me.people(&app).await, [("stays".into(), "friend".into())]);
    assert_eq!(former.invite_token(&app).await, theirs, "του άλλου μένει");

    let fresh = me.invite_token(&app).await;
    assert_eq!(former.open_invite(&app, &fresh).await.0, StatusCode::OK);
}

/// Ο σύνδεσμος που έχει μοιράσει δεν χαλά κάθε φορά που απορρίπτει ή ακυρώνει κάτι.
#[tokio::test]
async fn declining_or_cancelling_keeps_the_invite_link() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let other = climber(&app, "other").await;
    let link = me.invite_token(&app).await;
    other.ask(&app, "me_").await;
    me.remove(&app, &other).await;
    me.ask(&app, "other").await;
    me.remove(&app, &other).await;
    assert!(me.people(&app).await.is_empty());
    assert_eq!(me.invite_token(&app).await, link);
}

#[tokio::test]
async fn an_invite_link_answers_a_pending_request() {
    let (app, state, _dir) = test_app(None).await;
    let a = climber(&app, "aaa").await;
    let b = climber(&app, "bbb").await;
    b.ask(&app, "aaa").await;
    friends(&app, &a, &b).await;
    assert_eq!(a.people(&app).await, [("bbb".into(), "friend".into())]);
    let edges: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM friendships")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(edges, 1);
}

// ── Αποκλεισμός ─────────────────────────────────────────────────────────────────

#[tokio::test]
async fn a_block_hides_both_from_each_other_without_telling() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let other = climber(&app, "other").await;
    for who in [&me, &other] {
        who.profile(&app, json!({ "share_profile": true })).await;
    }
    friends(&app, &me, &other).await;
    other
        .profile(&app, json!({ "display_name": "Κρυφό όνομα" }))
        .await;
    let old_link = format!("/api/social/public/invite/{}", me.invite_token(&app).await);
    assert_eq!(
        call(&app, "GET", &old_link, None, None).await.0,
        StatusCode::OK
    );
    let block = format!("/api/social/blocks/{}", other.id);
    assert_eq!(me.post(&app, &block, json!({})).await.0, StatusCode::OK);
    assert!(
        is_not_found(call(&app, "GET", &old_link, None, None).await),
        "ούτε με τον σύνδεσμο που είχε, ούτε χωρίς σύνδεση"
    );
    assert_eq!(me.post(&app, &block, json!({})).await.0, StatusCode::OK);

    for (who, name) in [(&me, "other"), (&other, "me_")] {
        assert!(who.people(&app).await.is_empty(), "δεν είναι πια φίλοι");
        assert!(is_not_found(who.ask(&app, name).await));
        let uri = format!("/api/social/user/{name}");
        assert!(is_not_found(who.get(&app, &uri).await));
        let uri = format!("/api/social/search?q={name}");
        assert_eq!(who.get(&app, &uri).await.1, json!([]));
    }
    let link = me.invite_token(&app).await;
    assert!(is_not_found(other.open_invite(&app, &link).await));

    // Τη λίστα τη βλέπει μόνο όποιος απέκλεισε.
    let (_, mine) = me.get(&app, "/api/social/blocks").await;
    assert_eq!(mine[0]["username"], "other");
    assert_eq!(
        mine[0]["display_name"],
        Value::Null,
        "το όνομα δεν το ήξερε"
    );
    assert_eq!(other.get(&app, "/api/social/blocks").await.1, json!([]));

    let unblock = format!("/api/social/blocks/{}/remove", other.id);
    let reverse = format!("/api/social/blocks/{}/remove", me.id);
    other.post(&app, &reverse, json!({})).await;
    assert!(
        is_not_found(other.ask(&app, "me_").await),
        "μόνο ο ίδιος το αίρει"
    );
    me.post(&app, &unblock, json!({})).await;
    assert_eq!(other.ask(&app, "me_").await.1["status"], "pending");

    for id in [me.id.as_str(), "nobody"] {
        let uri = format!("/api/social/blocks/{id}");
        assert!(is_not_found(me.post(&app, &uri, json!({})).await));
    }
}

#[tokio::test]
async fn the_block_list_keeps_the_name_that_was_visible_then() {
    let (app, _state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let seen = async |who: &Climber| {
        let uri = format!("/api/social/blocks/{}", who.id);
        assert_eq!(me.post(&app, &uri, json!({})).await.0, StatusCode::OK);
        let (_, list) = me.get(&app, "/api/social/blocks").await;
        let rows = list.as_array().unwrap();
        let row = rows.iter().find(|r| r["account_id"] == who.id.as_str());
        let row = row.unwrap().clone();
        (row["username"].clone(), row["display_name"].clone())
    };
    let none = (Value::Null, Value::Null);

    let friend = climber(&app, "friend").await;
    friends(&app, &me, &friend).await;
    let asked = climber(&app, "asked").await;
    me.ask(&app, "asked").await;
    let open = climber(&app, "open").await;
    let public = json!({ "share_profile": true, "display_name": "Ανοιχτό" });
    open.profile(&app, public).await;
    for (who, name) in [(&friend, "friend"), (&asked, "asked"), (&open, "open")] {
        assert_eq!(seen(who).await, (json!(name), Value::Null));
        let renamed = json!({ "username": format!("{name}_new"), "display_name": "Νέο" });
        who.profile(&app, renamed).await;
        assert_eq!(seen(who).await, (json!(name), Value::Null));
        who.profile(&app, json!({ "username": "" })).await;
        assert_eq!(seen(who).await, (json!(name), Value::Null));
    }

    // Φίλος χωρίς username: φαινόταν το όνομά του.
    let named = climber(&app, "named").await;
    friends(&app, &me, &named).await;
    let patch = json!({ "username": "", "display_name": "Νίκη" });
    named.profile(&app, patch).await;
    assert_eq!(seen(&named).await, (Value::Null, json!("Νίκη")));

    // Κλειστό προφίλ, και κάποιος που με απέκλεισε πρώτος: ούτε με block, unblock, block.
    let former = climber(&app, "former").await;
    friends(&app, &me, &former).await;
    former.remove(&app, &me).await;
    let hidden = climber(&app, "hidden").await;
    hidden.profile(&app, json!({ "share_profile": true })).await;
    let block = format!("/api/social/blocks/{}", me.id);
    hidden.post(&app, &block, json!({})).await;
    for who in [&former, &hidden] {
        assert_eq!(seen(who).await, none);
        let unblock = format!("/api/social/blocks/{}/remove", who.id);
        assert_eq!(me.post(&app, &unblock, json!({})).await.0, StatusCode::OK);
        assert_eq!(seen(who).await, none);
    }
}

#[tokio::test]
async fn deleting_an_account_takes_its_friends_and_blocks_along() {
    let (app, state, _dir) = test_app(None).await;
    let me = climber(&app, "me_").await;
    let friend = climber(&app, "friend").await;
    let blocked = climber(&app, "blocked").await;
    friends(&app, &me, &friend).await;
    let uri = format!("/api/social/blocks/{}", blocked.id);
    me.post(&app, &uri, json!({})).await;
    let body = json!({ "confirm_email": "me_@example.com", "proof": { "password": PASSWORD } });
    let (status, _) = me.post(&app, "/api/auth/delete_account", body).await;
    assert_eq!(status, StatusCode::OK);
    assert!(friend.people(&app).await.is_empty());
    for table in ["blocks", "friendships"] {
        let left: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}")))
                .fetch_one(&state.pool)
                .await
                .unwrap();
        assert_eq!(left, 0, "{table}");
    }
}

// ── Μετά τη λήξη ────────────────────────────────────────────────────────────────

#[tokio::test]
async fn control_over_your_own_data_outlives_the_plan() {
    let (mut state, _dir) = test_state(None, None, None, None).await;
    state.access.require_plan = true;
    let app = anabasis_api::app::router(state.clone());
    let me = climber(&app, "me_").await;
    let friend = climber(&app, "friend").await;
    friends(&app, &me, &friend).await;
    age_account(&state, &me.id, 60).await;

    for uri in ["/api/social/friends", "/api/social/invite"] {
        let (status, _) = me.get(&app, uri).await;
        assert_eq!(status, StatusCode::PAYMENT_REQUIRED, "{uri}");
    }
    me.profile(&app, json!({ "share_profile": false, "bio": "" }))
        .await;
    let report = json!({ "account_id": friend.id, "reason": "spam" });
    for (uri, body) in [
        ("/api/social/report".to_string(), report),
        (format!("/api/social/blocks/{}", friend.id), json!({})),
        (
            format!("/api/social/friends/{}/remove", friend.id),
            json!({}),
        ),
        ("/api/social/invite/reset".to_string(), json!({})),
    ] {
        assert_eq!(me.post(&app, &uri, body).await.0, StatusCode::OK, "{uri}");
    }
}

// ── Αναφορές ────────────────────────────────────────────────────────────────────

async fn admin(app: &Router, state: &AppState) -> Climber {
    let admin = climber(app, "boss").await;
    sqlx::query("UPDATE accounts SET role = 'admin' WHERE id = ?")
        .bind(&admin.id)
        .execute(&state.pool)
        .await
        .unwrap();
    admin
}

#[tokio::test]
async fn a_report_waits_for_a_human_once() {
    let (app, state, _dir) = test_app(None).await;
    let admin = admin(&app, &state).await;
    let a = climber(&app, "aaa").await;
    let b = climber(&app, "bbb").await;
    let uri = "/api/social/report";
    let body = |id: &str, reason: &str, note: &str| json!({ "account_id": id, "reason": reason, "note": note });

    for _ in 0..2 {
        let (status, _) = a.post(&app, uri, body(&b.id, "spam", " ψεύτικο ")).await;
        assert_eq!(status, StatusCode::OK);
    }
    let long = "x".repeat(501);
    let (_, err) = a.post(&app, uri, body(&b.id, "spam", &long)).await;
    assert_eq!(err["error"], "invalid_note");
    let (_, err) = a.post(&app, uri, body(&b.id, "boring", "")).await;
    assert_eq!(err["error"], "invalid_reason");
    for id in [a.id.as_str(), "nobody"] {
        assert!(is_not_found(a.post(&app, uri, body(id, "spam", "")).await));
    }
    let (status, _) = call(&app, "POST", uri, None, Some(body(&b.id, "spam", ""))).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Το όνομα της αναφοράς μένει όπως ήταν τότε.
    b.profile(&app, json!({ "username": "renamed" })).await;
    let (_, open) = admin.get(&app, "/api/admin/reports?status=open").await;
    assert_eq!(open.as_array().unwrap().len(), 1);
    assert_eq!(open[0]["target_username"], "bbb");
    assert_eq!(open[0]["reporter_username"], "aaa");
    assert_eq!(open[0]["note"], "ψεύτικο");

    let review = format!(
        "/api/admin/reports/{}/review",
        open[0]["id"].as_str().unwrap()
    );
    let (status, _) = a.post(&app, &review, json!({})).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (_, err) = admin
        .post(&app, &review, json!({ "status": "maybe" }))
        .await;
    assert_eq!(err["error"], "invalid_status");
    let missing = admin.post(&app, "/api/admin/reports/none/review", json!({}));
    assert!(is_not_found(missing.await));
    let (status, _) = admin
        .post(&app, &review, json!({ "status": "dismissed" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, open) = admin.get(&app, "/api/admin/reports?status=open").await;
    assert_eq!(open, json!([]));
    let (_, kept) = b.get(&app, "/api/social/me").await;
    assert_eq!(
        kept["username"], "renamed",
        "η απόρριψη δεν αγγίζει το προφίλ"
    );
}

#[tokio::test]
async fn a_cleared_profile_is_told_why() {
    let (app, state, _dir) = test_app(None).await;
    let admin = admin(&app, &state).await;
    let a = climber(&app, "aaa").await;
    let b = climber(&app, "bbb").await;
    b.profile(
        &app,
        json!({ "display_name": "Κακό όνομα", "bio": "x", "avatar_url": PNG, "share_profile": true }),
    )
    .await;
    let report = json!({ "account_id": b.id, "reason": "harassment" });
    a.post(&app, "/api/social/report", report).await;
    let (_, open) = admin.get(&app, "/api/admin/reports?status=open").await;
    let review = format!(
        "/api/admin/reports/{}/review",
        open[0]["id"].as_str().unwrap()
    );

    let both = json!({ "status": "dismissed", "clear_profile": true });
    let (_, err) = admin.post(&app, &review, both).await;
    assert_eq!(err["error"], "invalid_status");
    let (status, _) = admin
        .post(&app, &review, json!({ "clear_profile": true }))
        .await;
    assert_eq!(status, StatusCode::OK);

    let (_, profile) = b.get(&app, "/api/social/me").await;
    for field in ["username", "display_name", "bio", "avatar_url"] {
        assert_eq!(profile[field], Value::Null, "{field}");
    }
    assert_eq!(profile["share_profile"], false);
    assert_eq!(profile["moderation"]["reason"], "harassment");
    assert!(profile["moderation"]["at"].is_string());

    let seen = b.profile(&app, json!({ "moderation_seen": true })).await;
    assert_eq!(seen["moderation"], Value::Null);
}
