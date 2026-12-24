use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::time::Duration;

use argon2::{Argon2, PasswordHasher};
use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use lettre::message::Mailbox;
use serde::Serialize;
use time::OffsetDateTime;
use tower_governor::governor::GovernorConfigBuilder;
use tower_governor::key_extractor::KeyExtractor;
use tower_governor::{GovernorError, GovernorLayer};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

use crate::access::AccessPolicy;
use crate::error::AppError;
use crate::{admin, auth, billing, codes, email_code, mail, oauth, social, sync, withdrawal};

/// "Sign in with Google" — παρών μόνο όταν έχουν οριστεί ΚΑΙ τα δύο env vars
/// (ANABASIS_GOOGLE_CLIENT_ID/SECRET, βλ. main.rs)· `AppState.google_oauth ==
/// None` σημαίνει το feature είναι πλήρως δορμάν (404 σε start/callback).
#[derive(Debug, Clone)]
pub struct GoogleOAuthConfig {
    pub client_id: String,
    pub client_secret: String,
    /// π.χ. `https://anabasis.axonos.dev` — base για το OAuth redirect_uri
    /// ΚΑΙ για το τελικό redirect προς τη SPA μετά το callback.
    pub public_url: String,
    /// Στα tests δείχνουν σε τοπικό ψεύτικο Google.
    pub token_url: String,
    pub userinfo_url: String,
}

impl GoogleOAuthConfig {
    pub fn new(client_id: String, client_secret: String, public_url: String) -> Self {
        Self {
            client_id,
            client_secret,
            public_url,
            token_url: "https://oauth2.googleapis.com/token".into(),
            userinfo_url: "https://openidconnect.googleapis.com/v1/userinfo".into(),
        }
    }
}

/// SMTP για κωδικούς σύνδεσης και αλλαγή κωδικού. `AppState.email == None` = ο
/// server δεν στέλνει email και οι ροές αυτές απαντούν `email_login_unavailable`.
#[derive(Debug, Clone)]
pub struct EmailConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    /// From-address (π.χ. `Anabasis <no-reply@axonos.dev>`).
    pub from: String,
    /// Base για το link στο email — ίδιο public_url με το OAuth.
    pub public_url: String,
}

impl EmailConfig {
    /// Resolve SMTP config from an env-style lookup. Accepts BOTH the canonical
    /// `ANABASIS_SMTP_*` names and the shared `SMTP_*` names used by the axonos
    /// `email.env` (Gmail app password), so a single `EnvironmentFile=` can
    /// supply either without copying secret values into this repo. Returns
    /// `None` (feature dormant) unless host + username + password are all set
    /// and non-empty. Pure over `get` so it is unit-testable without real env.
    pub fn resolve(get: impl Fn(&str) -> Option<String>) -> Option<EmailConfig> {
        let pick = |keys: &[&str]| -> Option<String> {
            keys.iter()
                .filter_map(|k| get(k))
                .map(|v| v.trim().to_string())
                .find(|v| !v.is_empty())
        };

        let host = pick(&["ANABASIS_SMTP_HOST", "SMTP_HOST"])?;
        let username = pick(&["ANABASIS_SMTP_USERNAME", "SMTP_USER"])?;
        let password = pick(&["ANABASIS_SMTP_PASSWORD", "SMTP_PASS"])?;

        let port = pick(&["ANABASIS_SMTP_PORT", "SMTP_PORT"])
            .and_then(|s| s.parse().ok())
            .unwrap_or(587);
        let public_url =
            pick(&["ANABASIS_PUBLIC_URL"]).unwrap_or_else(|| "https://anabasis.axonos.dev".into());
        // Το κοινό email.env ανήκει και σε άλλα έργα: κρατάμε μόνο τη διεύθυνση, το
        // όνομα που βλέπει ο χρήστης είναι πάντα Anabasis.
        let from = pick(&["ANABASIS_SMTP_FROM"]).unwrap_or_else(|| {
            let shared = pick(&["SMTP_FROM"]).unwrap_or_else(|| username.clone());
            let address = shared
                .parse::<Mailbox>()
                .map_or(shared, |mailbox| mailbox.email.to_string());
            format!("Anabasis <{address}>")
        });

        Some(EmailConfig {
            host,
            port,
            username,
            password,
            from,
            public_url,
        })
    }
}

#[derive(Clone)]
pub struct AppState {
    pub pool: sqlx::SqlitePool,
    pub db_path: PathBuf,
    /// Lowercase-normalized· πρώτο signup με αυτό το email παίρνει role 'admin'.
    pub admin_email: Option<String>,
    /// Μυστικός κωδικός που προάγει ΟΠΟΙΟΝΔΗΠΟΤΕ λογαριασμό σε admin
    /// (POST /api/auth/claim_admin) — συγκρίνεται μέσω sha256, όχι raw.
    pub admin_code_hash: Option<String>,
    /// Προ-υπολογισμένο valid PHC hash — verify_password πάνω σε αυτό όταν το
    /// email δεν υπάρχει, ώστε το login να έχει ίδιο timing με λάθος password
    /// (no user enumeration μέσω timing).
    pub dummy_hash: String,
    pub started_at: OffsetDateTime,
    /// Ταυτότητα αυτής της βάσης (meta.epoch) — αλλάζει σε restore/recreate,
    /// ώστε οι clients να μηδενίζουν cursors αντί να ξεσυγχρονίζονται σιωπηλά.
    pub epoch: String,
    /// Πίσω από cloudflared, το `CF-Connecting-IP` είναι αξιόπιστο μόνο όταν
    /// το API ακούει σε loopback (default). Το main.rs το κλείνει αυτόματα σε
    /// άλλο bind, εκτός αν ζητηθεί ρητά με ANABASIS_TRUST_CF_IP=1.
    pub trust_cf_ip: bool,
    pub google_oauth: Option<GoogleOAuthConfig>,
    /// SMTP· None ⇒ ο server δεν στέλνει email.
    pub email: Option<EmailConfig>,
    /// Μόνο στα tests: τα email μαζεύονται εδώ αντί να φύγουν.
    pub outbox: Option<mail::Outbox>,
    /// Ποιος μπορεί να χρησιμοποιεί την εφαρμογή (συνδρομή, δοκιμή).
    pub access: AccessPolicy,
    /// Ένα reused reqwest::Client (κρατάει connection pool/DNS cache) για Google
    /// και Stripe, με όριο χρόνου ώστε να μη μένει ποτέ κρεμασμένο αίτημα.
    pub http_client: reqwest::Client,
    /// Ανώτατο πλήθος αποθηκευμένων sync_rows ανά λογαριασμό (abusive-growth
    /// φρένο· βλ. sync::push). Override μέσω ANABASIS_MAX_ROWS_PER_ACCOUNT.
    pub max_rows_per_account: i64,
    /// Stripe checkout· None ⇒ πληρωμές δορμάν (503 στο checkout).
    pub billing: Option<billing::BillingConfig>,
}

/// Default όριο rows/λογαριασμό — γενναιόδωρο (ο βαρύτερος πραγματικός χρήστης
/// έχει λίγες χιλιάδες), αρκετά χαμηλό ώστε ένας κακόβουλος client να μη γεμίσει
/// τον δίσκο με εκατομμύρια rows.
const DEFAULT_MAX_ROWS_PER_ACCOUNT: i64 = 100_000;

/// Ανώτατο μέγεθος request body. Το axum default (2 MiB) είναι λίγο σφιχτό για
/// ένα πλήρες push βαρέος λογαριασμού· 4 MiB δίνει περιθώριο ΚΑΙ βάζει ρητό,
/// τεκμηριωμένο φράγμα (δεν βασιζόμαστε σε σιωπηρό default). Μαζί με το
/// MAX_PUSH_ROWS + το per-account quota, φράζει το write surface.
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;

pub async fn build_state(
    db_path: PathBuf,
    admin_email: Option<String>,
    admin_code: Option<String>,
    google_oauth: Option<GoogleOAuthConfig>,
    email: Option<EmailConfig>,
) -> Result<AppState, sqlx::Error> {
    let pool = crate::db::connect(&db_path).await?;
    let epoch = crate::db::get_or_create_epoch(&pool).await?;
    let dummy_hash = Argon2::default()
        .hash_password(b"anabasis-dummy-timing-password")
        .map(|h| h.to_string())
        .map_err(|e| sqlx::Error::Configuration(e.to_string().into()))?;
    let http_client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| sqlx::Error::Configuration(e.into()))?;
    let env = |key: &str| std::env::var(key).ok();
    let billing = billing::BillingConfig::resolve(env);

    Ok(AppState {
        pool,
        db_path,
        admin_email: admin_email.map(|e| e.trim().to_lowercase()),
        epoch,
        trust_cf_ip: true,
        admin_code_hash: admin_code
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty())
            .map(|c| crate::auth::sha256_hex(&c)),
        dummy_hash,
        started_at: OffsetDateTime::now_utc(),
        google_oauth,
        email,
        outbox: None,
        access: AccessPolicy::resolve(env, billing.is_some()),
        http_client,
        max_rows_per_account: std::env::var("ANABASIS_MAX_ROWS_PER_ACCOUNT")
            .ok()
            .and_then(|v| v.trim().parse::<i64>().ok())
            .filter(|n| *n > 0)
            .unwrap_or(DEFAULT_MAX_ROWS_PER_ACCOUNT),
        billing,
    })
}

const ALLOWED_ORIGINS: &[&str] = &[
    "https://anabasis.axonos.dev",
    "tauri://localhost",
    "http://tauri.localhost",
    "http://localhost:5173",
    "http://localhost:8120",
];

/// Από ποιον έρχεται ένα αίτημα, για τα όρια: `CF-Connecting-IP` πίσω από το
/// cloudflared, αλλιώς η διεύθυνση της σύνδεσης. Χωρίς καμία, κοινός κουβάς.
#[derive(Debug, Clone, Copy)]
struct ClientIp {
    trust_cf_ip: bool,
}

impl KeyExtractor for ClientIp {
    type Key = IpAddr;

    fn extract<T>(&self, req: &axum::http::Request<T>) -> Result<Self::Key, GovernorError> {
        let forwarded = || {
            let value = req.headers().get("cf-connecting-ip")?.to_str().ok()?;
            value.trim().parse::<IpAddr>().ok()
        };
        let peer = || {
            let info = req
                .extensions()
                .get::<axum::extract::ConnectInfo<SocketAddr>>()?;
            Some(info.0.ip())
        };
        let ip = self
            .trust_cf_ip
            .then(forwarded)
            .flatten()
            .or_else(peer)
            .unwrap_or(IpAddr::V4(Ipv4Addr::UNSPECIFIED));
        Ok(rate_limit_key(ip))
    }
}

/// Μία συνδρομή IPv6 έχει ολόκληρο /64: ανά διεύθυνση, κανένα όριο δεν θα έπιανε.
fn rate_limit_key(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => {
            let network = u128::from(v6) & !u128::from(u64::MAX);
            IpAddr::V6(Ipv6Addr::from(network))
        }
        v4 => v4,
    }
}

/// `$burst` αιτήματα μονομιάς ανά πελάτη και μετά ένα κάθε `$every`. Macro και όχι
/// συνάρτηση, γιατί ο τύπος του layer έχει μέσα τύπους του `governor` που δεν
/// εξάγει το `tower_governor`.
macro_rules! limit {
    ($state:expr, $burst:expr, $every:expr) => {{
        let config = GovernorConfigBuilder::default()
            .key_extractor(ClientIp {
                trust_cf_ip: $state.trust_cf_ip,
            })
            .period($every)
            .burst_size($burst)
            .finish()
            .expect("μη μηδενικό όριο");
        let limiter = config.limiter().clone();
        tokio::spawn(async move {
            // Χωρίς αυτό ο πίνακας των IP μεγαλώνει για πάντα.
            loop {
                tokio::time::sleep(LIMITER_CLEANUP).await;
                limiter.retain_recent();
            }
        });
        GovernorLayer::new(config).error_handler(rate_limited)
    }};
}

const LIMITER_CLEANUP: Duration = Duration::from_secs(600);

fn rate_limited(err: GovernorError) -> Response<Body> {
    let GovernorError::TooManyRequests { wait_time, .. } = err else {
        return AppError::internal("Αποτυχία ελέγχου ορίων.").into_response();
    };
    let mut response = AppError::rate_limited().into_response();
    response
        .headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from(wait_time.max(1)));
    response
}

pub fn router(state: AppState) -> Router {
    let secs = Duration::from_secs;

    // Κινητά δίκτυα μοιράζονται μία IP σε πολλούς: το γενικό όριο είναι χαλαρό και τον
    // κωδικό τον προστατεύει το κλείδωμα ανά λογαριασμό. Ό,τι στέλνει email ή δίνει
    // δικαιώματα έχει δικό του, σφιχτό όριο.
    let mail_routes = Router::new()
        .route("/email/start", post(email_code::start))
        .route("/email/change/start", post(email_code::change_start))
        .route(
            "/password/reset/request",
            post(auth::password_reset_request),
        )
        .layer(limit!(state, 8, secs(600)));
    let claim_routes = Router::new()
        .route("/claim_admin", post(auth::claim_admin))
        .layer(limit!(state, 5, secs(720)));
    let auth_routes = Router::new()
        .route("/signup", post(auth::signup))
        .route("/login", post(auth::login))
        .route("/logout", post(auth::logout))
        .route("/logout_others", post(auth::logout_others))
        .route("/delete_account", post(auth::delete_account))
        .route("/change_password", post(auth::change_password))
        .route("/set_password", post(auth::set_password))
        .route(
            "/password/reset/consume",
            post(auth::password_reset_consume),
        )
        .route("/redeem_code", post(codes::redeem))
        .route("/codes/{code}", get(codes::preview))
        .route("/sessions", get(auth::sessions))
        .route("/sessions/{id}/revoke", post(auth::revoke_session))
        .route("/email/verify", post(email_code::verify))
        .route("/email/change/verify", post(email_code::change_verify))
        .route("/oauth/providers", get(oauth::providers))
        .route("/oauth/google/start", get(oauth::google_start))
        .route("/oauth/google/callback", get(oauth::google_callback))
        .route("/oauth/exchange", post(oauth::exchange))
        .layer(limit!(state, 30, secs(2)))
        .merge(mail_routes)
        .merge(claim_routes);

    let sync_routes = Router::new()
        .route("/push", post(sync::push))
        .route("/pull", post(sync::pull))
        .layer(limit!(state, 120, Duration::from_millis(500)));

    // Μία λίστα φίλων ζητά πολλές εικόνες μαζί: έχουν δικό τους, χαλαρό όριο.
    let avatar_routes = Router::new()
        .route("/api/social/avatar/{token}", get(social::avatar))
        .layer(limit!(state, 300, secs(1)));

    // Το όριο εδώ κάνει ασύμφορο να ψάξει κανείς ποια ονόματα υπάρχουν.
    let social_routes = Router::new()
        .route("/me", get(social::me))
        .route("/profile", post(social::update_profile))
        .route("/stats", post(social::publish_stats))
        .route("/friends", get(social::friends))
        .route("/friends/{id}/remove", post(social::remove_friend))
        .route("/requests", post(social::send_request))
        .route("/requests/{id}/accept", post(social::accept_request))
        .route("/invite", get(social::invite))
        .route("/invite/reset", post(social::reset_invite))
        .route("/invite/{token}/accept", post(social::accept_invite))
        .route("/public/invite/{token}", get(social::invite_preview))
        .route("/blocks", get(social::blocked))
        .route("/blocks/{id}", post(social::block))
        .route("/blocks/{id}/remove", post(social::unblock))
        .route("/report", post(social::report))
        .route("/search", get(social::search))
        .route("/user/{username}", get(social::public_profile))
        .route(
            "/public/user/{username}",
            get(social::public_profile_anonymous),
        )
        .layer(limit!(state, 60, secs(1)));

    // Το Stripe στέλνει όλα τα events από λίγες IP: το webhook δεν μοιράζεται όριο
    // με τους πελάτες.
    let webhook_routes = Router::new()
        .route("/webhook", post(billing::stripe_webhook))
        .layer(limit!(state, 300, Duration::from_millis(100)));
    let withdrawal_routes = Router::new()
        .route("/withdrawal", post(withdrawal::submit))
        .layer(limit!(state, 8, secs(600)));
    let billing_routes = Router::new()
        .route("/config", get(billing::config))
        .route("/checkout", post(billing::checkout))
        .route("/portal", post(billing::portal))
        .layer(limit!(state, 30, secs(2)))
        .merge(webhook_routes)
        .merge(withdrawal_routes);

    let admin_routes = Router::new()
        .route("/users", get(admin::list_users))
        .route("/users/{id}/disable", post(admin::disable_user))
        .route("/users/{id}/reset_password", post(admin::reset_password))
        .route("/users/{id}/plan", post(admin::set_plan))
        .route("/users/{id}/rows", get(admin::user_rows))
        .route("/reports", get(admin::reports))
        .route("/reports/{id}/review", post(admin::review_report))
        .route("/withdrawals", get(withdrawal::list))
        .route("/withdrawals/{id}/done", post(withdrawal::mark_done))
        .route("/codes", get(codes::list).post(codes::create))
        .route("/codes/{id}/revoke", post(codes::revoke))
        .route("/stats", get(admin::stats))
        .route("/gc", post(admin::gc))
        .layer(limit!(state, 60, secs(1)));

    let account_routes = Router::new().route("/api/me", get(auth::me)).layer(limit!(
        state,
        120,
        Duration::from_millis(500)
    ));

    let allow_origin: Vec<HeaderValue> = ALLOWED_ORIGINS
        .iter()
        .map(|o| {
            o.parse()
                .expect("static allowlist origins είναι έγκυρα HeaderValue")
        })
        .collect();

    let cors = CorsLayer::new()
        .allow_origin(allow_origin)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE]);

    Router::new()
        .route("/api/health", get(health))
        .merge(account_routes)
        .nest("/api/auth", auth_routes)
        .nest("/api/sync", sync_routes)
        .nest("/api/social", social_routes)
        .merge(avatar_routes)
        .nest("/api/billing", billing_routes)
        .nest("/api/admin", admin_routes)
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        // Ρητό φράγμα σώματος (αντί για το σιωπηρό axum default) — defense in depth.
        .layer(axum::extract::DefaultBodyLimit::max(MAX_BODY_BYTES))
        .with_state(state)
}

#[derive(Serialize)]
struct HealthResponse {
    ok: bool,
    version: &'static str,
    epoch: String,
}

/// «Ζει» σημαίνει ότι απαντά και η βάση, όχι μόνο ότι τρέχει η διεργασία.
async fn health(State(state): State<AppState>) -> impl IntoResponse {
    let ok = sqlx::query_scalar::<_, i64>("SELECT 1 FROM meta WHERE key = 'epoch'")
        .fetch_one(&state.pool)
        .await
        .is_ok();
    let status = if ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    let body = HealthResponse {
        ok,
        version: env!("CARGO_PKG_VERSION"),
        epoch: state.epoch,
    };
    (status, Json(body))
}

/// Βοηθητικό για main.rs: default path όταν δεν έχει οριστεί `ANABASIS_DB_PATH`.
pub fn default_db_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    Path::new(&home).join(".local/share/anabasis-server/anabasis.db")
}

#[cfg(test)]
mod email_config_tests {
    use super::EmailConfig;
    use std::collections::HashMap;

    fn lookup(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k: &str| map.get(k).cloned()
    }

    #[test]
    fn dormant_when_nothing_set() {
        assert!(EmailConfig::resolve(lookup(&[])).is_none());
    }

    #[test]
    fn dormant_when_password_missing() {
        let cfg = EmailConfig::resolve(lookup(&[
            ("ANABASIS_SMTP_HOST", "smtp.gmail.com"),
            ("ANABASIS_SMTP_USERNAME", "a@b.com"),
        ]));
        assert!(cfg.is_none());
    }

    #[test]
    fn empty_values_are_treated_as_unset() {
        let cfg = EmailConfig::resolve(lookup(&[
            ("ANABASIS_SMTP_HOST", "  "),
            ("ANABASIS_SMTP_USERNAME", "a@b.com"),
            ("ANABASIS_SMTP_PASSWORD", "pw"),
        ]));
        assert!(cfg.is_none());
    }

    #[test]
    fn canonical_anabasis_vars_resolve() {
        let cfg = EmailConfig::resolve(lookup(&[
            ("ANABASIS_SMTP_HOST", "smtp.gmail.com"),
            ("ANABASIS_SMTP_USERNAME", "user@gmail.com"),
            ("ANABASIS_SMTP_PASSWORD", "secretpw"),
            ("ANABASIS_SMTP_PORT", "2525"),
            ("ANABASIS_SMTP_FROM", "Anabasis <no-reply@axonos.dev>"),
        ]))
        .expect("should resolve");
        assert_eq!(cfg.host, "smtp.gmail.com");
        assert_eq!(cfg.username, "user@gmail.com");
        assert_eq!(cfg.password, "secretpw");
        assert_eq!(cfg.port, 2525);
        assert_eq!(cfg.from, "Anabasis <no-reply@axonos.dev>");
    }

    #[test]
    fn shared_smtp_vars_keep_the_address_but_never_the_other_projects_name() {
        // The axonos email.env shape: SMTP_* names, display name of another project.
        let cfg = EmailConfig::resolve(lookup(&[
            ("SMTP_HOST", "smtp.gmail.com"),
            ("SMTP_USER", "axonos@gmail.com"),
            ("SMTP_PASS", "apppassword16ch"),
            ("SMTP_FROM", "Someone Else <no-reply@axonos.dev>"),
            ("SMTP_FROM_NAME", "Someone Else"),
        ]))
        .expect("should resolve from shared vars");
        assert_eq!(cfg.host, "smtp.gmail.com");
        assert_eq!(cfg.username, "axonos@gmail.com");
        assert_eq!(cfg.port, 587, "defaults to 587 when no port given");
        assert_eq!(cfg.from, "Anabasis <no-reply@axonos.dev>");
    }

    #[test]
    fn canonical_vars_win_over_shared() {
        let cfg = EmailConfig::resolve(lookup(&[
            ("ANABASIS_SMTP_HOST", "canonical.example"),
            ("SMTP_HOST", "shared.example"),
            ("SMTP_USER", "u@e.com"),
            ("SMTP_PASS", "pw"),
        ]))
        .expect("resolves");
        assert_eq!(cfg.host, "canonical.example");
    }

    #[test]
    fn from_falls_back_to_username_when_absent() {
        let cfg = EmailConfig::resolve(lookup(&[
            ("SMTP_HOST", "smtp.gmail.com"),
            ("SMTP_USER", "solo@gmail.com"),
            ("SMTP_PASS", "pw"),
        ]))
        .expect("resolves");
        assert_eq!(cfg.from, "Anabasis <solo@gmail.com>");
    }
}

#[cfg(test)]
mod rate_limit_tests {
    use super::rate_limit_key;

    #[test]
    fn one_ipv6_network_is_one_client() {
        let key = |ip: &str| rate_limit_key(ip.parse().unwrap()).to_string();
        assert_eq!(key("2a02:587:1:2:aaaa::1"), key("2a02:587:1:2:bbbb::9"));
        assert_ne!(key("2a02:587:1:2::1"), key("2a02:587:1:3::1"));
        assert_eq!(key("203.0.113.7"), "203.0.113.7");
        assert_eq!(key("::ffff:203.0.113.7"), "203.0.113.7");
    }
}
