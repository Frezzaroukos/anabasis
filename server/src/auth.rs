use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use axum::extract::{FromRequestParts, Path, State};
use axum::http::request::Parts;
use axum::http::{header, HeaderMap};
use axum::response::IntoResponse;
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use time::Duration as TimeDuration;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::access::{self, Access, AccessFacts, Cover};
use crate::app::AppState;
use crate::attempts;
use crate::billing;
use crate::codes::{self, Discount};
use crate::email_code;
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail::{self, CodeFor, Lang};
use crate::network::Network;
use crate::social::AvatarToken;
use crate::trial;
use crate::util::{format_iso, iso_in, now, now_iso, parse_iso};

const SESSION_LIFETIME: TimeDuration = TimeDuration::days(90);
const SESSION_TOUCH_INTERVAL: TimeDuration = TimeDuration::hours(1);
const MIN_PASSWORD_LEN: usize = 8;
/// Ανώτατο μήκος κωδικού. Το argon2 κάνει hash ΟΛΟΚΛΗΡΟ το input (δεν κόβει
/// στα 72 bytes όπως το bcrypt), οπότε ένας τεράστιος κωδικός = ακριβό
/// hash/verify ανά request = DoS. 1024 χαρακτήρες καλύπτουν κάθε passphrase.
const MAX_PASSWORD_LEN: usize = 1024;

/// Κάθε argon2 θέλει ~19 MiB και δεκάδες ms CPU: τρέχει εκτός των async threads
/// και λίγα μαζί, αλλιώς μερικά login παγώνουν όλο τον server.
static HASH_SLOTS: Semaphore = Semaphore::const_new(4);

async fn on_hash_thread<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, AppError> {
    let failed = |_| AppError::internal("Αποτυχία κρυπτογράφησης κωδικού.");
    let _slot = HASH_SLOTS.acquire().await.map_err(|_| failed(()))?;
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| failed(()))
}

pub(crate) async fn hash_password(password: &str) -> Result<String, AppError> {
    let password = password.to_owned();
    on_hash_thread(move || {
        Argon2::default()
            .hash_password(password.as_bytes())
            .map(|h| h.to_string())
    })
    .await?
    .map_err(|_| AppError::internal("Αποτυχία κρυπτογράφησης κωδικού."))
}

async fn verify_password(password: &str, hash: &str) -> Result<bool, AppError> {
    let (password, hash) = (password.to_owned(), hash.to_owned());
    on_hash_thread(move || {
        PasswordHash::new(&hash).is_ok_and(|parsed| {
            Argon2::default()
                .verify_password(password.as_bytes(), &parsed)
                .is_ok()
        })
    })
    .await
}

fn check_new_password(password: &str) -> Result<(), AppError> {
    if password.len() < MIN_PASSWORD_LEN {
        return Err(AppError::bad_request(
            "weak_password",
            format!("Ο κωδικός χρειάζεται τουλάχιστον {MIN_PASSWORD_LEN} χαρακτήρες."),
        ));
    }
    if password.len() > MAX_PASSWORD_LEN {
        return Err(AppError::bad_request(
            "weak_password",
            format!("Ο κωδικός δεν μπορεί να ξεπερνά τους {MAX_PASSWORD_LEN} χαρακτήρες."),
        ));
    }
    Ok(())
}

pub fn sha256_hex(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) async fn create_session(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    user_agent: Option<&str>,
) -> Result<String, AppError> {
    let token = generate_token();
    let token_hash = sha256_hex(&token);
    let created_at = now_iso();
    let expires_at = iso_in(SESSION_LIFETIME);
    let session_id = Uuid::new_v4().to_string();

    sqlx::query(
        "INSERT INTO sessions
         (session_id, token_hash, account_id, created_at, expires_at, last_used_at, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&session_id)
    .bind(&token_hash)
    .bind(account_id)
    .bind(&created_at)
    .bind(&expires_at)
    .bind(&created_at)
    .bind(user_agent)
    .execute(pool)
    .await?;

    Ok(token)
}

/// Λογαριασμός που μόλις ταυτοποιήθηκε.
pub(crate) struct SignedIn {
    pub id: String,
    pub is_new: bool,
}

/// Βρίσκει (ή δημιουργεί) λογαριασμό για email που ΜΟΛΙΣ αποδείχθηκε ότι ανήκει σε
/// όποιον συνδέεται: κωδικός στο email ή Google.
///
/// Αν ο λογαριασμός υπήρχε χωρίς απόδειξη, μπορεί να τον έφτιαξε κάποιος άλλος με
/// ξένο email και δικό του κωδικό, περιμένοντας τον πραγματικό κάτοχο. Ο παλιός
/// κωδικός και οι παλιές συνδέσεις παύουν να ισχύουν.
///
/// Το `google_sub` προηγείται του email: όποιος άλλαξε διεύθυνση στο Anabasis και πατά το
/// κουμπί της Google πρέπει να βρει τον λογαριασμό του, όχι έναν άδειο.
pub(crate) async fn verified_account(
    state: &AppState,
    email: &str,
    provider: &str,
    google_sub: Option<&str>,
) -> Result<SignedIn, AppError> {
    let unusable_password = hash_password(&generate_token()).await?;
    let role = if state.admin_email.as_deref() == Some(email) {
        "admin"
    } else {
        "user"
    };

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing: Option<(String, bool, Option<String>)> = sqlx::query_as(
        "SELECT id, disabled, email_verified_at FROM accounts
         WHERE google_sub = ?1 OR email = ?2
         ORDER BY google_sub IS ?1 DESC LIMIT 1",
    )
    .bind(google_sub)
    .bind(email)
    .fetch_optional(&mut *tx)
    .await?;

    let account = match existing {
        Some((_, true, _)) => return Err(AppError::disabled()),
        Some((id, false, verified_at)) => {
            if verified_at.is_none() {
                sqlx::query(
                    "UPDATE accounts SET email_verified_at = ?, password_hash = ?, password_set = 0
                     WHERE id = ?",
                )
                .bind(now_iso())
                .bind(&unusable_password)
                .bind(&id)
                .execute(&mut *tx)
                .await?;
                sqlx::query("DELETE FROM sessions WHERE account_id = ?")
                    .bind(&id)
                    .execute(&mut *tx)
                    .await?;
            }
            SignedIn { id, is_new: false }
        }
        None => {
            let id = Uuid::new_v4().to_string();
            let created_at = now_iso();
            let trial_from = trial::begin(state, &mut tx, email, &created_at).await?;
            sqlx::query(
                "INSERT INTO accounts
                 (id, email, password_hash, role, created_at, auth_provider, email_verified_at,
                  trial_from)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(email)
            .bind(&unusable_password)
            .bind(role)
            .bind(&created_at)
            .bind(provider)
            .bind(&created_at)
            .bind(trial_from)
            .execute(&mut *tx)
            .await?;
            SignedIn { id, is_new: true }
        }
    };
    if google_sub.is_some() {
        sqlx::query("UPDATE accounts SET google_sub = ?1 WHERE id = ?2 AND google_sub IS NOT ?1")
            .bind(google_sub)
            .bind(&account.id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(account)
}

/// Νέο session και όσα χρειάζεται ο client για να ξεκινήσει.
pub(crate) async fn issue_auth_response(
    state: &AppState,
    account: SignedIn,
    headers: &HeaderMap,
) -> Result<AuthResponse, AppError> {
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok());
    Ok(AuthResponse {
        token: create_session(&state.pool, &account.id, user_agent).await?,
        account: load_account(state, &account.id).await?,
        is_new: account.is_new,
    })
}

#[derive(Serialize)]
pub struct AuthResponse {
    token: String,
    account: AccountView,
    is_new: bool,
}

/// Ό,τι βλέπει ο ίδιος ο χρήστης για τον λογαριασμό του.
#[derive(Serialize)]
pub struct AccountView {
    id: String,
    email: String,
    username: Option<String>,
    display_name: Option<String>,
    avatar_url: Option<String>,
    /// Αιτήματα φιλίας που περιμένουν απάντηση.
    friend_requests: i64,
    role: String,
    created_at: String,
    last_sync_at: Option<String>,
    auth_provider: Option<String>,
    password_set: bool,
    /// `pro` όποιος έχει ή είχε πακέτο ή δώρο· αν ισχύει τώρα το λέει το `plan_active`.
    plan: &'static str,
    plan_expires_at: Option<String>,
    /// `stripe` = το πλήρωσε, `admin` = δώρο.
    plan_source: Option<&'static str>,
    plan_active: bool,
    pub access: Access,
    subscription: Option<SubscriptionView>,
    /// Υπάρχει πελάτης στο Stripe, άρα αποδείξεις και διαχείριση πληρωμής.
    has_billing: bool,
    /// Έκπτωση από κωδικό, για την επόμενη αγορά.
    discount: Option<Discount>,
    /// Πότε δήλωσε ότι είναι 16 και πάνω και δέχτηκε τους Όρους.
    agreed_at: Option<String>,
    /// Η ώρα του server: χωρίς σύνδεση, η συσκευή μετρά από εδώ και όχι από το ρολόι της.
    server_time: String,
}

#[derive(Serialize)]
struct SubscriptionView {
    plan: String,
    status: String,
    cancel_at_period_end: bool,
    current_period_end: Option<String>,
}

#[derive(sqlx::FromRow)]
struct AccountRow {
    id: String,
    email: String,
    username: Option<String>,
    display_name: Option<String>,
    #[sqlx(try_from = "AvatarToken")]
    avatar_url: Option<String>,
    friend_requests: i64,
    role: String,
    created_at: String,
    last_sync_at: Option<String>,
    auth_provider: Option<String>,
    password_set: bool,
    plan: String,
    plan_expires_at: Option<String>,
    gift_open: bool,
    gift_until: Option<String>,
    trial_from: Option<String>,
    stripe_customer_id: Option<String>,
    bonus_days: i64,
    sub_status: Option<String>,
    sub_plan: Option<String>,
    sub_cancels: Option<bool>,
    sub_period_end: Option<String>,
    agreed_at: Option<String>,
}

pub(crate) async fn load_account(
    state: &AppState,
    account_id: &str,
) -> Result<AccountView, AppError> {
    find_account(state, account_id)
        .await?
        .ok_or_else(AppError::unauthorized)
}

/// `None` = ο λογαριασμός δεν υπάρχει (πια).
pub(crate) async fn find_account(
    state: &AppState,
    account_id: &str,
) -> Result<Option<AccountView>, AppError> {
    let row = sqlx::query_as::<_, AccountRow>(
        "SELECT a.id, a.email, a.role, a.created_at, a.last_sync_at, a.auth_provider,
                a.password_set, a.plan, a.plan_expires_at, a.stripe_customer_id,
                a.gift_open, a.gift_until, a.trial_from, a.bonus_days, a.username, a.display_name, a.avatar_token AS avatar_url,
                a.agreed_at,
                (SELECT COUNT(*) FROM friendships f JOIN accounts r ON r.id = f.requester_id
                 WHERE f.addressee_id = a.id AND f.status = 'pending' AND r.disabled = 0)
                    AS friend_requests,
                s.status AS sub_status, s.plan AS sub_plan, s.cancel_at_period_end AS sub_cancels,
                s.current_period_end AS sub_period_end
         FROM accounts a
         LEFT JOIN billing_subscriptions s ON s.subscription_id = (
             SELECT subscription_id FROM billing_subscriptions
             WHERE account_id = a.id
             ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'trialing' THEN 0
                                  WHEN 'past_due' THEN 1 WHEN 'unpaid' THEN 2 ELSE 3 END,
                      updated_at DESC
             LIMIT 1)
         WHERE a.id = ?",
    )
    .bind(account_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        return Ok(None);
    };

    let cancels = row.sub_cancels.unwrap_or(false);
    let renews = !cancels
        && matches!(
            row.sub_status.as_deref(),
            Some("active" | "trialing" | "past_due")
        );
    let paid = Cover::paid(&row.plan, row.plan_expires_at.as_deref());
    let gift = Cover::gift(row.gift_open, row.gift_until.as_deref());
    let access = access::evaluate(
        &state.access,
        &AccessFacts {
            is_admin: row.role == "admin",
            trial_from: row.trial_from.as_deref().unwrap_or(&row.created_at),
            bonus_days: row.bonus_days,
            paid,
            gift,
            renews,
        },
        now(),
    );
    let longest = paid.max(gift);
    let had_plan = longest != Cover::Nothing;

    Ok(Some(AccountView {
        plan: if had_plan { "pro" } else { "free" },
        plan_expires_at: longest.end().map(format_iso),
        plan_source: had_plan.then_some(if gift > paid { "admin" } else { "stripe" }),
        plan_active: longest.is_live(now()),
        has_billing: row.stripe_customer_id.is_some() || row.sub_status.is_some(),
        discount: codes::waiting_discount(&state.pool, account_id).await?,
        subscription: row
            .sub_status
            .zip(row.sub_plan)
            .map(|(status, plan)| SubscriptionView {
                plan,
                status,
                cancel_at_period_end: cancels,
                current_period_end: row.sub_period_end,
            }),
        access,
        id: row.id,
        email: row.email,
        username: row.username,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
        friend_requests: row.friend_requests,
        role: row.role,
        created_at: row.created_at,
        last_sync_at: row.last_sync_at,
        auth_provider: row.auth_provider,
        password_set: row.password_set,
        agreed_at: row.agreed_at,
        server_time: now_iso(),
    }))
}

#[derive(Deserialize)]
pub struct SignupRequest {
    email: String,
    password: String,
}

/// Εγγραφή με σκέτο κωδικό, μόνο όπου ζητήθηκε ρητά και δεν υπάρχει άλλος τρόπος. Αλλιώς ο
/// καθένας θα έφτιαχνε λογαριασμό με ξένο ή ανύπαρκτο email.
pub(crate) fn password_signup_enabled(state: &AppState) -> bool {
    state.password_signup && state.email.is_none() && state.google_oauth.is_none()
}

pub async fn signup(
    State(state): State<AppState>,
    headers: HeaderMap,
    AppJson(body): AppJson<SignupRequest>,
) -> Result<Json<AuthResponse>, AppError> {
    if !password_signup_enabled(&state) {
        return Err(AppError::forbidden(
            "signup_needs_email",
            "Φτιάξε λογαριασμό με κωδικό στο email σου ή με Google.",
        ));
    }
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    check_new_password(&body.password)?;

    let password_hash = hash_password(&body.password).await?;
    let role = if state.admin_email.as_deref() == Some(email.as_str()) {
        "admin"
    } else {
        "user"
    };
    let id = Uuid::new_v4().to_string();
    let created_at = now_iso();

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let trial_from = trial::begin(&state, &mut tx, &email, &created_at).await?;
    let insert = sqlx::query(
        "INSERT INTO accounts
         (id, email, password_hash, role, created_at, auth_provider, password_set, trial_from)
         VALUES (?, ?, ?, ?, ?, 'password', 1, ?)",
    )
    .bind(&id)
    .bind(&email)
    .bind(&password_hash)
    .bind(role)
    .bind(&created_at)
    .bind(trial_from)
    .execute(&mut *tx)
    .await;

    if let Err(sqlx::Error::Database(db_err)) = &insert {
        if db_err.is_unique_violation() {
            return Err(AppError::conflict(
                "email_taken",
                "Το email χρησιμοποιείται ήδη.",
            ));
        }
    }
    insert?;
    tx.commit().await?;

    let account = SignedIn { id, is_new: true };
    Ok(Json(issue_auth_response(&state, account, &headers).await?))
}

#[derive(Deserialize)]
pub struct LoginRequest {
    email: String,
    password: String,
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    network: Network,
    AppJson(body): AppJson<LoginRequest>,
) -> Result<Json<AuthResponse>, AppError> {
    let email = body.email.trim().to_lowercase();

    // Over-length κωδικός δεν μπορεί να είναι έγκυρο credential — απόρριψη ΠΡΙΝ
    // οποιοδήποτε argon2 verify, αλλιώς ένας τεράστιος κωδικός προκαλεί ακριβό hashing.
    if body.password.len() > MAX_PASSWORD_LEN {
        return Err(AppError::bad_credentials());
    }
    attempts::check(&state, &email, &network.home).await?;

    let account: Option<(String, String, bool)> =
        sqlx::query_as("SELECT id, password_hash, disabled FROM accounts WHERE email = ?")
            .bind(&email)
            .fetch_optional(&state.pool)
            .await?;
    // Ίδιο κόστος και ίδια απάντηση για email που δεν υπάρχει: ούτε ο χρόνος το προδίδει.
    let hash = account
        .as_ref()
        .map_or(&state.dummy_hash, |(_, hash, _)| hash);
    let is_right = verify_password(&body.password, hash).await?;
    let Some((id, _, disabled)) = account.filter(|_| is_right) else {
        attempts::failed(&state, &email, &network.home).await?;
        return Err(AppError::bad_credentials());
    };
    if disabled {
        return Err(AppError::disabled());
    }
    attempts::forgive(&state, &email).await?;

    let account = SignedIn { id, is_new: false };
    Ok(Json(issue_auth_response(&state, account, &headers).await?))
}

pub async fn logout(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<impl IntoResponse, AppError> {
    sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
        .bind(&auth.token_hash)
        .execute(&state.pool)
        .await?;
    Ok(Json(serde_json::json!({})))
}

/// Ακυρώνει όλες τις άλλες ενεργές συσκευές, κρατώντας ζωντανή μόνο αυτήν από
/// την οποία έγινε η κλήση. Χρήσιμο όταν ο χρήστης έχασε/άλλαξε συσκευή ή
/// υποψιάζεται διαρροή session — δεν αλλάζει τον κωδικό.
pub async fn logout_others(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<impl IntoResponse, AppError> {
    let result = sqlx::query("DELETE FROM sessions WHERE account_id = ? AND token_hash != ?")
        .bind(&auth.account_id)
        .bind(&auth.token_hash)
        .execute(&state.pool)
        .await?;

    Ok(Json(
        serde_json::json!({ "revoked": result.rows_affected() }),
    ))
}

#[derive(Deserialize)]
pub struct AgreeRequest {
    /// Η ημερομηνία των Όρων που είδε, `YYYY-MM-DD`.
    terms: String,
}

/// Δήλωσε ότι είναι 16 και πάνω και δέχεται τους Όρους. Μια νεότερη έκδοση γράφεται πάνω στην παλιά.
pub async fn agree(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<AgreeRequest>,
) -> Result<Json<AccountView>, AppError> {
    let terms = body.terms.trim();
    if terms.len() != 10 || parse_iso(&format!("{terms}T00:00:00Z")).is_none() {
        return Err(AppError::bad_request(
            "invalid_terms",
            "Άγνωστη έκδοση των Όρων.",
        ));
    }
    sqlx::query("UPDATE accounts SET agreed_at = ?, agreed_terms = ? WHERE id = ?")
        .bind(now_iso())
        .bind(terms)
        .bind(&auth.account_id)
        .execute(&state.pool)
        .await?;
    Ok(Json(load_account(&state, &auth.account_id).await?))
}

#[derive(Deserialize)]
pub struct DeleteAccountRequest {
    confirm_email: String,
    #[serde(default)]
    proof: Proof,
}

/// Σβήνει τον λογαριασμό και κάθε γραμμή του. Το email το γράφει ο χρήστης για να μη γίνει
/// κατά λάθος, και η απόδειξη χρειάζεται για να μην το κάνει άλλος.
pub async fn delete_account(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<DeleteAccountRequest>,
) -> Result<impl IntoResponse, AppError> {
    let email: String = sqlx::query_scalar("SELECT email FROM accounts WHERE id = ?")
        .bind(&auth.account_id)
        .fetch_one(&state.pool)
        .await?;
    if body.confirm_email.trim().to_lowercase() != email {
        return Err(AppError::bad_request(
            "confirmation_mismatch",
            "Το email επιβεβαίωσης δεν ταιριάζει.",
        ));
    }

    prove(&state, &auth, &body.proof).await?;

    // Πρώτα η συνδρομή: αν το Stripe δεν την ακυρώσει, ο λογαριασμός μένει. Αλλιώς
    // κάποιος θα συνέχιζε να χρεώνεται για κάτι που δεν μπορεί πια να ανοίξει.
    if let Err(err) = billing::catch_up(&state).await {
        tracing::warn!(?err, "deleting an account without asking stripe for news");
    }
    billing::cancel_all_subscriptions(&state, &auth.account_id).await?;

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    trial::account_deleted(&state, &mut tx, &email).await?;
    sqlx::query("DELETE FROM friendships WHERE requester_id = ? OR addressee_id = ?")
        .bind(&auth.account_id)
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM profile_stats WHERE account_id = ?")
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM sync_rows WHERE account_id = ?")
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await?;
    // Το gc_graveyard είναι append-only όσο ΥΠΑΡΧΕΙ ο λογαριασμός (κρατά το ίχνος
    // «ποια ids πέθαναν» ώστε να μην ανασταθούν — δες sync.rs). Η διαγραφή του
    // ΙΔΙΟΥ του λογαριασμού είναι η μόνη νόμιμη αφαίρεση: δεν υπάρχει πια client
    // να προστατεύσουμε, και η πολιτική GDPR απαιτεί να μη μείνει ΚΑΜΙΑ γραμμή.
    sqlx::query("DELETE FROM gc_graveyard WHERE account_id = ?")
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM sessions WHERE account_id = ?")
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await?;
    for by_email in [
        "DELETE FROM email_codes WHERE email = ?",
        "DELETE FROM sent_mail WHERE recipient = ?",
        "DELETE FROM login_failures WHERE who = ?",
    ] {
        sqlx::query(by_email).bind(&email).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM accounts WHERE id = ?")
        .bind(&auth.account_id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;

    Ok(Json(serde_json::json!({})))
}

// ── Password reset (email link) ───────────────────────────────────────────────

#[derive(Deserialize)]
pub struct PasswordResetRequest {
    email: String,
    #[serde(default)]
    lang: Lang,
}

#[derive(Deserialize)]
pub struct PasswordResetConsume {
    token: String,
    password: String,
}

/// POST /api/auth/password/reset/request — η απάντηση φεύγει πριν κοιτάξουμε αν υπάρχει το
/// email: ούτε το περιεχόμενο ούτε ο χρόνος της το λένε.
pub async fn password_reset_request(
    State(state): State<AppState>,
    AppJson(body): AppJson<PasswordResetRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    if state.email.is_none() {
        return Err(AppError::email_unavailable());
    }
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;
    tokio::spawn(async move {
        if let Err(err) = send_reset_link(&state, &email, body.lang).await {
            tracing::warn!(?err, "password reset link not sent");
        }
    });
    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Το πολύ ένας σύνδεσμος το λεπτό, και ο νέος ακυρώνει τον προηγούμενο.
async fn send_reset_link(state: &AppState, email: &str, lang: Lang) -> Result<(), AppError> {
    let Some(cfg) = state.email.as_ref() else {
        return Ok(());
    };
    let token = generate_token();
    let token_hash = sha256_hex(&token);
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let found: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT a.id, MAX(t.created_at) FROM accounts a
         LEFT JOIN password_reset_tokens t ON t.account_id = a.id
         WHERE a.email = ? AND a.disabled = 0 GROUP BY a.id",
    )
    .bind(email)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((account_id, last)) = found else {
        return Ok(());
    };
    let just_sent = last
        .as_deref()
        .and_then(parse_iso)
        .is_some_and(|sent| now() - sent < TimeDuration::seconds(60));
    if just_sent {
        return Ok(());
    }
    sqlx::query("DELETE FROM password_reset_tokens WHERE account_id = ?")
        .bind(&account_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "INSERT INTO password_reset_tokens (token_hash, account_id, email, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&token_hash)
    .bind(&account_id)
    .bind(email)
    .bind(now_iso())
    .bind(iso_in(TimeDuration::minutes(30)))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let sent = mail::send(state, cfg, mail::password_reset(cfg, email, &token, lang)).await;
    if sent.is_err() {
        sqlx::query("DELETE FROM password_reset_tokens WHERE token_hash = ?")
            .bind(&token_hash)
            .execute(&state.pool)
            .await?;
    }
    sent
}

/// POST /api/auth/password/reset/consume — atomic single-use token, updates
/// the hash and revokes every existing session. No session is issued here;
/// the user signs in with the new password.
pub async fn password_reset_consume(
    State(state): State<AppState>,
    AppJson(body): AppJson<PasswordResetConsume>,
) -> Result<Json<serde_json::Value>, AppError> {
    if state.email.is_none() {
        return Err(AppError::email_unavailable());
    }
    let token = body.token.trim();
    if token.is_empty() {
        return Err(AppError::bad_request(
            "invalid_reset",
            "Ο σύνδεσμος δεν είναι έγκυρος.",
        ));
    }
    check_new_password(&body.password)?;

    // Hash before consuming the token; a failed hash must not burn the link.
    let password_hash = hash_password(&body.password).await?;
    let token_hash = sha256_hex(token);
    // Σύνδεσμος που στάλθηκε στην παλιά διεύθυνση δεν ανοίγει τίποτα μετά την αλλαγή της.
    let account_id: Option<String> = sqlx::query_scalar(
        "DELETE FROM password_reset_tokens
         WHERE token_hash = ? AND expires_at > ?
           AND email = (SELECT email FROM accounts WHERE id = account_id)
         RETURNING account_id",
    )
    .bind(&token_hash)
    .bind(now_iso())
    .fetch_optional(&state.pool)
    .await?;
    let Some(account_id) = account_id else {
        return Err(AppError::bad_request(
            "invalid_reset",
            "Ο σύνδεσμος έληξε ή έχει ήδη χρησιμοποιηθεί.",
        ));
    };

    // Ο σύνδεσμος ήρθε στο email του, άρα αποδεικνύει και ότι είναι δικό του.
    sqlx::query(
        "UPDATE accounts SET email_verified_at = COALESCE(email_verified_at, ?)
         WHERE id = ? AND disabled = 0",
    )
    .bind(now_iso())
    .bind(&account_id)
    .execute(&state.pool)
    .await?;
    store_password(&state, &account_id, &password_hash, None).await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

/// Η εφαρμογή το ζητά σε κάθε άνοιγμα, άρα εδώ μαθαίνουμε και τη γλώσσα της.
pub async fn me(
    State(state): State<AppState>,
    auth: AuthUser,
    headers: HeaderMap,
) -> Result<Json<AccountView>, AppError> {
    let language = headers
        .get(header::ACCEPT_LANGUAGE)
        .and_then(|value| value.to_str().ok())
        .filter(|language| matches!(*language, "el" | "en"));
    if let Some(language) = language {
        sqlx::query("UPDATE accounts SET lang = ?1 WHERE id = ?2 AND lang IS NOT ?1")
            .bind(language)
            .bind(&auth.account_id)
            .execute(&state.pool)
            .await?;
    }
    Ok(Json(load_account(&state, &auth.account_id).await?))
}

#[derive(Deserialize)]
pub struct ChangePasswordRequest {
    current_password: String,
    new_password: String,
}

pub async fn change_password(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<ChangePasswordRequest>,
) -> Result<impl IntoResponse, AppError> {
    check_new_password(&body.new_password)?;

    let password_set: bool = sqlx::query_scalar("SELECT password_set FROM accounts WHERE id = ?")
        .bind(&auth.account_id)
        .fetch_one(&state.pool)
        .await?;
    if !password_set {
        return Err(AppError::bad_request(
            "password_not_set",
            "Ο λογαριασμός δεν έχει κωδικό ακόμα — όρισε έναν πρώτα.",
        ));
    }
    confirm_password(&state, &auth, &body.current_password).await?;

    let new_hash = hash_password(&body.new_password).await?;
    store_password(&state, &auth.account_id, &new_hash, Some(&auth.token_hash)).await?;
    Ok(Json(serde_json::json!({})))
}

/// Νέος κωδικός: όποιος μπήκε με τον παλιό μένει έξω, και ο κάτοχος το μαθαίνει.
async fn store_password(
    state: &AppState,
    account_id: &str,
    hash: &str,
    keep_session: Option<&str>,
) -> Result<(), AppError> {
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let (email, lang): (String, Option<String>) = sqlx::query_as(
        "UPDATE accounts SET password_hash = ?, password_set = 1 WHERE id = ?
         RETURNING email, lang",
    )
    .bind(hash)
    .bind(account_id)
    .fetch_one(&mut *tx)
    .await?;
    forget_other_keys(&mut tx, account_id, keep_session).await?;
    tx.commit().await?;
    attempts::forgive(state, &email).await?;

    if let Some(cfg) = state.email.as_ref() {
        let notice = mail::password_changed(&email, Lang::stored(lang.as_deref()));
        if let Err(err) = mail::send(state, cfg, notice).await {
            tracing::warn!(?err, "could not tell the owner about the new password");
        }
    }
    Ok(())
}

/// Κλείνει τις άλλες συσκευές και ό,τι σύνδεσμο επαναφοράς εκκρεμεί.
pub(crate) async fn forget_other_keys(
    tx: &mut sqlx::SqliteConnection,
    account_id: &str,
    keep_session: Option<&str>,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM sessions WHERE account_id = ? AND token_hash IS NOT ?")
        .bind(account_id)
        .bind(keep_session)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM password_reset_tokens WHERE account_id = ?")
        .bind(account_id)
        .execute(tx)
        .await?;
    Ok(())
}

/// Ο κωδικός πρόσβασης, ή ένας κωδικός που στείλαμε στο email του (`confirm_start`).
#[derive(Deserialize, Default)]
pub struct Proof {
    #[serde(default)]
    password: String,
    #[serde(default)]
    code: String,
    #[serde(default)]
    request_id: String,
}

/// Για ό,τι δεν γυρίζει πίσω: το κάνει ο κάτοχος και όχι όποιος βρήκε ανοιχτή τη συσκευή
/// του. Μια ανοιχτή συσκευή έφτανε για να πάρει κάποιος τον λογαριασμό ή να τον σβήσει.
pub(crate) async fn prove(
    state: &AppState,
    auth: &AuthUser,
    proof: &Proof,
) -> Result<(), AppError> {
    if !proof.code.is_empty() {
        let email: String = sqlx::query_scalar("SELECT email FROM accounts WHERE id = ?")
            .bind(&auth.account_id)
            .fetch_one(&state.pool)
            .await?;
        let account = Some(auth.account_id.as_str());
        let (id, code) = (&proof.request_id, &proof.code);
        return email_code::consume(state, CodeFor::Confirm, &email, account, id, code).await;
    }
    let password_set: bool = sqlx::query_scalar("SELECT password_set FROM accounts WHERE id = ?")
        .bind(&auth.account_id)
        .fetch_one(&state.pool)
        .await?;
    if password_set {
        return confirm_password(state, auth, &proof.password).await;
    }
    // Server που δεν στέλνει email δεν έχει πώς να ρωτήσει.
    if state.email.is_none() {
        return Ok(());
    }
    Err(AppError::bad_request(
        "proof_required",
        "Χρειάζεται ο κωδικός που στέλνουμε στο email σου.",
    ))
}

/// Λάθος προσπάθειες μετρούν ανά συσκευή: όποιος την κρατά δεν κλειδώνει τον κάτοχο.
async fn confirm_password(
    state: &AppState,
    auth: &AuthUser,
    password: &str,
) -> Result<(), AppError> {
    let who = format!("account:{}", auth.account_id);
    attempts::check(state, &who, &auth.token_hash).await?;
    let hash: String = sqlx::query_scalar("SELECT password_hash FROM accounts WHERE id = ?")
        .bind(&auth.account_id)
        .fetch_one(&state.pool)
        .await?;
    // Και αυτός περνά από argon2, άρα έχει το ίδιο όριο μήκους.
    if password.len() <= MAX_PASSWORD_LEN && verify_password(password, &hash).await? {
        return attempts::forgive(state, &who).await;
    }
    attempts::failed(state, &who, &auth.token_hash).await?;
    Err(AppError::wrong_password())
}

#[derive(Deserialize)]
pub struct SetPasswordRequest {
    new_password: String,
    #[serde(default)]
    proof: Proof,
}

/// Passwordless accounts (Google / magic-link) can add a password once they are
/// already authenticated. Accounts that already have a password must use
/// `change_password` with the current one.
pub async fn set_password(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<SetPasswordRequest>,
) -> Result<impl IntoResponse, AppError> {
    check_new_password(&body.new_password)?;

    let password_set: bool = sqlx::query_scalar("SELECT password_set FROM accounts WHERE id = ?")
        .bind(&auth.account_id)
        .fetch_one(&state.pool)
        .await?;
    if password_set {
        return Err(AppError::bad_request(
            "password_already_set",
            "Ο λογαριασμός έχει ήδη κωδικό — άλλαξέ τον από τις ρυθμίσεις.",
        ));
    }

    prove(&state, &auth, &body.proof).await?;

    let new_hash = hash_password(&body.new_password).await?;
    store_password(&state, &auth.account_id, &new_hash, Some(&auth.token_hash)).await?;
    Ok(Json(serde_json::json!({})))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct SessionInfo {
    id: String,
    created_at: String,
    last_used_at: Option<String>,
    expires_at: String,
    user_agent: Option<String>,
    current: bool,
}

pub async fn sessions(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<impl IntoResponse, AppError> {
    let rows = sqlx::query_as::<_, SessionInfo>(
        "SELECT session_id AS id, created_at, last_used_at, expires_at, user_agent,
                (token_hash = ?2) AS current
         FROM sessions
         WHERE account_id = ?1 AND expires_at > ?3
         ORDER BY current DESC, last_used_at DESC",
    )
    .bind(&auth.account_id)
    .bind(&auth.token_hash)
    .bind(now_iso())
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

pub async fn revoke_session(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, AppError> {
    let target: Option<String> = sqlx::query_scalar(
        "SELECT token_hash FROM sessions WHERE session_id = ? AND account_id = ?",
    )
    .bind(&id)
    .bind(&auth.account_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some(target) = target else {
        return Err(AppError::not_found());
    };
    if target == auth.token_hash {
        return Err(AppError::bad_request(
            "current_session",
            "Χρησιμοποίησε «Αποσύνδεση» για την τρέχουσα συσκευή.",
        ));
    }

    sqlx::query("DELETE FROM sessions WHERE session_id = ? AND account_id = ?")
        .bind(&id)
        .bind(&auth.account_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(serde_json::json!({})))
}

/// Extractor: bearer token → session → account (id, role). Sliding expiry:
/// ανανεώνει `expires_at`/`last_used_at` το πολύ μία φορά/ώρα.
#[derive(Debug, Clone)]
pub struct AuthUser {
    pub account_id: String,
    pub role: String,
    pub token_hash: String,
}

#[derive(sqlx::FromRow)]
struct SessionLookupRow {
    account_id: String,
    expires_at: String,
    last_used_at: Option<String>,
    role: String,
    disabled: bool,
}

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = parts
            .headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or_else(AppError::unauthorized)?;

        let token_hash = sha256_hex(token);

        let row = sqlx::query_as::<_, SessionLookupRow>(
            "SELECT s.account_id AS account_id, s.expires_at AS expires_at, s.last_used_at AS last_used_at,
                    a.role AS role, a.disabled AS disabled
             FROM sessions s JOIN accounts a ON a.id = s.account_id
             WHERE s.token_hash = ?",
        )
        .bind(&token_hash)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(AppError::unauthorized)?;

        let expires_at = parse_iso(&row.expires_at).ok_or_else(AppError::unauthorized)?;
        if expires_at <= now() {
            return Err(AppError::unauthorized());
        }
        if row.disabled {
            return Err(AppError::disabled());
        }

        let should_touch = row
            .last_used_at
            .as_deref()
            .and_then(parse_iso)
            .map(|t| now() - t > SESSION_TOUCH_INTERVAL)
            .unwrap_or(true);

        if should_touch {
            let new_expiry = iso_in(SESSION_LIFETIME);
            let touched_at = now_iso();
            // Best-effort: αποτυχία εδώ δεν πρέπει να μπλοκάρει το request.
            let _ = sqlx::query(
                "UPDATE sessions SET expires_at = ?, last_used_at = ? WHERE token_hash = ?",
            )
            .bind(&new_expiry)
            .bind(&touched_at)
            .bind(&token_hash)
            .execute(&state.pool)
            .await;
        }

        Ok(AuthUser {
            account_id: row.account_id,
            role: row.role,
            token_hash,
        })
    }
}

/// Extractor: `AuthUser` + role == 'admin', αλλιώς 403 (API-CONTRACT.md §Admin).
pub struct AdminUser(pub AuthUser);

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = AuthUser::from_request_parts(parts, state).await?;
        if user.role != "admin" {
            return Err(AppError::forbidden(
                "forbidden",
                "Απαιτούνται δικαιώματα διαχειριστή.",
            ));
        }
        Ok(AdminUser(user))
    }
}
