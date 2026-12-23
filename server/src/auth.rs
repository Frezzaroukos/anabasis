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

use crate::access::{self, plan_is_active, Access, AccessFacts};
use crate::app::AppState;
use crate::billing;
use crate::error::AppError;
use crate::json::AppJson;
use crate::mail::{self, Lang};
use crate::social::AvatarToken;
use crate::util::{constant_time_eq, format_iso, iso_in, now, now_iso, parse_iso};

const SESSION_LIFETIME: TimeDuration = TimeDuration::days(90);
const SESSION_TOUCH_INTERVAL: TimeDuration = TimeDuration::hours(1);
const MIN_PASSWORD_LEN: usize = 8;
/// Ανώτατο μήκος κωδικού. Το argon2 κάνει hash ΟΛΟΚΛΗΡΟ το input (δεν κόβει
/// στα 72 bytes όπως το bcrypt), οπότε ένας τεράστιος κωδικός = ακριβό
/// hash/verify ανά request = DoS. 1024 χαρακτήρες καλύπτουν κάθε passphrase.
const MAX_PASSWORD_LEN: usize = 1024;
const LOCKOUT_THRESHOLD: i64 = 5;
const LOCKOUT_CAP_MINUTES: i64 = 60;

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
pub(crate) async fn verified_account(
    state: &AppState,
    email: &str,
    provider: &str,
) -> Result<SignedIn, AppError> {
    let unusable_password = hash_password(&generate_token()).await?;
    let role = if state.admin_email.as_deref() == Some(email) {
        "admin"
    } else {
        "user"
    };

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let existing: Option<(String, bool, Option<String>)> =
        sqlx::query_as("SELECT id, disabled, email_verified_at FROM accounts WHERE email = ?")
            .bind(email)
            .fetch_optional(&mut *tx)
            .await?;

    let account = match existing {
        Some((_, true, _)) => return Err(AppError::disabled()),
        Some((id, false, verified_at)) => {
            if verified_at.is_none() {
                sqlx::query(
                    "UPDATE accounts SET email_verified_at = ?, password_hash = ?, password_set = 0,
                            failed_logins = 0, locked_until = NULL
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
            sqlx::query(
                "INSERT INTO accounts
                 (id, email, password_hash, role, created_at, auth_provider, email_verified_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&id)
            .bind(email)
            .bind(&unusable_password)
            .bind(role)
            .bind(&created_at)
            .bind(provider)
            .bind(&created_at)
            .execute(&mut *tx)
            .await?;
            SignedIn { id, is_new: true }
        }
    };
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
    plan: String,
    plan_expires_at: Option<String>,
    plan_source: Option<String>,
    plan_active: bool,
    pub access: Access,
    subscription: Option<SubscriptionView>,
    /// Υπάρχει πελάτης στο Stripe, άρα αποδείξεις και διαχείριση πληρωμής.
    has_billing: bool,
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
    plan_source: Option<String>,
    stripe_customer_id: Option<String>,
    sub_status: Option<String>,
    sub_plan: Option<String>,
    sub_cancels: Option<bool>,
    sub_period_end: Option<String>,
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
                a.password_set, a.plan, a.plan_expires_at, a.plan_source, a.stripe_customer_id,
                a.username, a.display_name, a.avatar_token AS avatar_url,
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
    let access = access::evaluate(
        &state.access,
        &AccessFacts {
            is_admin: row.role == "admin",
            created_at: &row.created_at,
            plan: &row.plan,
            plan_expires_at: row.plan_expires_at.as_deref(),
            renews,
        },
        now(),
    );

    Ok(Some(AccountView {
        plan_active: plan_is_active(&row.plan, row.plan_expires_at.as_deref()),
        has_billing: row.stripe_customer_id.is_some() || row.sub_status.is_some(),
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
        plan: row.plan,
        plan_expires_at: row.plan_expires_at,
        plan_source: row.plan_source,
    }))
}

#[derive(Deserialize)]
pub struct ClaimAdminRequest {
    code: String,
}

/*
 * Προαγωγή σε admin με μυστικό κωδικό (env ANABASIS_ADMIN_CODE).
 * Σύγκριση sha256-προς-sha256: σταθερό μήκος εισόδου στη σύγκριση, άρα το
 * timing δεν διαρρέει πόσοι χαρακτήρες ταίριαξαν. Το endpoint κάθεται στο
 * auth rate-limit group (10/min/IP) — brute force δεν προλαβαίνει τίποτα.
 */
pub async fn claim_admin(
    State(state): State<AppState>,
    user: AuthUser,
    AppJson(body): AppJson<ClaimAdminRequest>,
) -> Result<impl IntoResponse, AppError> {
    let Some(expected) = state.admin_code_hash.as_deref() else {
        return Err(AppError::forbidden(
            "admin_code_not_set",
            "Δεν έχει οριστεί admin code σε αυτόν τον server.",
        ));
    };
    let actual = sha256_hex(body.code.trim());
    if !constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
        return Err(AppError::forbidden("bad_code", "Λάθος κωδικός."));
    }
    sqlx::query("UPDATE accounts SET role = 'admin' WHERE id = ?")
        .bind(&user.account_id)
        .execute(&state.pool)
        .await?;
    Ok(Json(serde_json::json!({ "role": "admin" })))
}

#[derive(Deserialize)]
pub struct SignupRequest {
    email: String,
    password: String,
}

/// Εγγραφή με σκέτο κωδικό, μόνο σε server που δεν έχει άλλον τρόπο. Αλλιώς ο
/// καθένας θα έφτιαχνε λογαριασμό με ξένο ή ανύπαρκτο email.
pub(crate) fn password_signup_enabled(state: &AppState) -> bool {
    state.email.is_none() && state.google_oauth.is_none()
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

    let insert = sqlx::query(
        "INSERT INTO accounts
         (id, email, password_hash, role, created_at, auth_provider, password_set)
         VALUES (?, ?, ?, ?, ?, 'password', 1)",
    )
    .bind(&id)
    .bind(&email)
    .bind(&password_hash)
    .bind(role)
    .bind(now_iso())
    .execute(&state.pool)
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

    let account = SignedIn { id, is_new: true };
    Ok(Json(issue_auth_response(&state, account, &headers).await?))
}

#[derive(Deserialize)]
pub struct LoginRequest {
    email: String,
    password: String,
}

#[derive(sqlx::FromRow)]
struct CredentialsRow {
    id: String,
    password_hash: String,
    disabled: bool,
    locked_until: Option<String>,
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    AppJson(body): AppJson<LoginRequest>,
) -> Result<Json<AuthResponse>, AppError> {
    let email = body.email.trim().to_lowercase();

    // Over-length κωδικός δεν μπορεί να είναι έγκυρο credential — απόρριψη ΠΡΙΝ
    // οποιοδήποτε argon2 verify (και το dummy timing hash), αλλιώς ένας
    // τεράστιος κωδικός προκαλεί ακριβό hashing. Uniform bad_credentials: δεν
    // εξαρτάται από το αν υπάρχει ο λογαριασμός (καμία διαρροή enumeration).
    if body.password.len() > MAX_PASSWORD_LEN {
        return Err(AppError::bad_credentials());
    }

    let account = sqlx::query_as::<_, CredentialsRow>(
        "SELECT id, password_hash, disabled, locked_until FROM accounts WHERE email = ?",
    )
    .bind(&email)
    .fetch_optional(&state.pool)
    .await?;

    let Some(account) = account else {
        // Ίδιο κόστος verify με υπαρκτό λογαριασμό — χωρίς αυτό, το timing θα
        // πρόδιδε αν το email υπάρχει.
        verify_password(&body.password, &state.dummy_hash).await?;
        return Err(AppError::bad_credentials());
    };

    let locked = account
        .locked_until
        .as_deref()
        .and_then(parse_iso)
        .is_some_and(|until| until > now());

    if !verify_password(&body.password, &account.password_hash).await? {
        if account.disabled || locked {
            return Err(AppError::bad_credentials());
        }
        // Ατομικό increment ΣΤΗ ΒΑΣΗ (όχι read-modify-write στη Rust): αλλιώς N
        // ταυτόχρονες λάθος προσπάθειες διάβαζαν όλες το ίδιο k και έγραφαν k+1,
        // οπότε το lockout δεν πυροδοτούσε ποτέ (παράλληλο brute force).
        let failed: i64 = sqlx::query_scalar(
            "UPDATE accounts SET failed_logins = failed_logins + 1
             WHERE id = ? RETURNING failed_logins",
        )
        .bind(&account.id)
        .fetch_one(&state.pool)
        .await?;
        if failed >= LOCKOUT_THRESHOLD {
            // 2^(n-5) λεπτά, cap στο 1h· clamp τον εκθέτη κατά overflow.
            let exp = (failed - LOCKOUT_THRESHOLD).clamp(0, 10) as u32;
            let minutes = 2i64.pow(exp).min(LOCKOUT_CAP_MINUTES);
            let locked_until = iso_in(TimeDuration::minutes(minutes));
            sqlx::query("UPDATE accounts SET locked_until = ? WHERE id = ?")
                .bind(&locked_until)
                .bind(&account.id)
                .execute(&state.pool)
                .await?;
            // account_id (uuid) όχι email — καμία PII στα logs.
            tracing::warn!(
                account_id = %account.id,
                failed_logins = failed,
                lock_minutes = minutes,
                "account locked after repeated failed logins"
            );
        }
        return Err(AppError::bad_credentials());
    }

    if account.disabled {
        return Err(AppError::disabled());
    }

    if locked {
        return Err(AppError::locked(
            "Πολλές αποτυχημένες προσπάθειες. Δοκίμασε ξανά αργότερα.",
        ));
    }

    sqlx::query("UPDATE accounts SET failed_logins = 0, locked_until = NULL WHERE id = ?")
        .bind(&account.id)
        .execute(&state.pool)
        .await?;

    let account = SignedIn {
        id: account.id,
        is_new: false,
    };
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
pub struct DeleteAccountRequest {
    confirm_email: String,
}

/// Permanently removes the cloud account and every server-side row owned by
/// it. Requiring the exact email prevents an accidental single-click delete;
/// the bearer session still provides authentication for passwordless users.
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

    // Πρώτα η συνδρομή: αν το Stripe δεν την ακυρώσει, ο λογαριασμός μένει. Αλλιώς
    // κάποιος θα συνέχιζε να χρεώνεται για κάτι που δεν μπορεί πια να ανοίξει.
    billing::cancel_all_subscriptions(&state, &auth.account_id).await?;

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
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
    sqlx::query("DELETE FROM email_codes WHERE email = ?")
        .bind(&email)
        .execute(&mut *tx)
        .await?;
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

/// POST /api/auth/password/reset/request — ίδια απάντηση και ίδιος χρόνος είτε
/// υπάρχει το email είτε όχι. Το πολύ ένα μήνυμα το λεπτό ανά λογαριασμό.
pub async fn password_reset_request(
    State(state): State<AppState>,
    AppJson(body): AppJson<PasswordResetRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let Some(cfg) = state.email.clone() else {
        return Err(AppError::email_unavailable());
    };
    let email = mail::parse_email(&body.email).ok_or_else(AppError::invalid_email)?;

    let account: Option<String> =
        sqlx::query_scalar("SELECT id FROM accounts WHERE email = ? AND disabled = 0")
            .bind(&email)
            .fetch_optional(&state.pool)
            .await?;

    if let Some(account_id) = account {
        let recent: Option<String> = sqlx::query_scalar(
            "SELECT created_at FROM password_reset_tokens WHERE account_id = ? ORDER BY created_at DESC LIMIT 1",
        )
        .bind(&account_id)
        .fetch_optional(&state.pool)
        .await?;
        let throttled = recent
            .as_deref()
            .and_then(parse_iso)
            .is_some_and(|created| now() - created < TimeDuration::seconds(60));
        if !throttled {
            // Ο νέος σύνδεσμος ακυρώνει τους παλιότερους.
            sqlx::query("DELETE FROM password_reset_tokens WHERE account_id = ?")
                .bind(&account_id)
                .execute(&state.pool)
                .await?;
            let token = generate_token();
            let token_hash = sha256_hex(&token);
            sqlx::query(
                "INSERT INTO password_reset_tokens (token_hash, account_id, email, created_at, expires_at)
                 VALUES (?, ?, ?, ?, ?)",
            )
            .bind(&token_hash)
            .bind(&account_id)
            .bind(&email)
            .bind(now_iso())
            .bind(iso_in(TimeDuration::minutes(30)))
            .execute(&state.pool)
            .await?;
            // Στο παρασκήνιο: η καθυστέρηση του SMTP θα πρόδιδε ότι υπάρχει λογαριασμός.
            let message = mail::password_reset(&cfg, &email, &token, body.lang);
            tokio::spawn(async move {
                if mail::send(&state, &cfg, message).await.is_err() {
                    let _ = sqlx::query("DELETE FROM password_reset_tokens WHERE token_hash = ?")
                        .bind(&token_hash)
                        .execute(&state.pool)
                        .await;
                }
            });
        }
    }

    Ok(Json(serde_json::json!({ "ok": true })))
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
    let account_id: Option<String> = sqlx::query_scalar(
        "DELETE FROM password_reset_tokens
         WHERE token_hash = ? AND expires_at > ?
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

    // Ο σύνδεσμος ήρθε στο email του: αποδεικνύει την κατοχή και ξεκλειδώνει όποιον
    // κλειδώθηκε δοκιμάζοντας τον κωδικό που ξέχασε.
    sqlx::query(
        "UPDATE accounts SET password_hash = ?, password_set = 1, failed_logins = 0,
                locked_until = NULL, email_verified_at = COALESCE(email_verified_at, ?)
         WHERE id = ? AND disabled = 0",
    )
    .bind(&password_hash)
    .bind(now_iso())
    .bind(&account_id)
    .execute(&state.pool)
    .await?;
    sqlx::query("DELETE FROM sessions WHERE account_id = ?")
        .bind(&account_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct RedeemCodeRequest {
    code: String,
}

/// POST /api/auth/redeem_code — one-time/shareable admin access code. The code
/// is hashed at rest and claimed atomically (uses < max_uses).
pub async fn redeem_code(
    State(state): State<AppState>,
    user: AuthUser,
    AppJson(body): AppJson<RedeemCodeRequest>,
) -> Result<Json<AccountView>, AppError> {
    let code = body.code.trim();
    if code.len() < 8 || code.len() > 128 {
        return Err(AppError::bad_request("invalid_code", "Άκυρος κωδικός."));
    }
    // Πριν ξοδευτεί ο κωδικός: 60 μέρες πάνω σε «για πάντα» θα ήταν υποβάθμιση.
    let (plan, expires_at): (String, Option<String>) =
        sqlx::query_as("SELECT plan, plan_expires_at FROM accounts WHERE id = ?")
            .bind(&user.account_id)
            .fetch_one(&state.pool)
            .await?;
    if access::is_lifetime(&plan, expires_at.as_deref()) {
        return Err(AppError::already_lifetime());
    }
    let code_hash = sha256_hex(code);
    let claimed: Option<(Option<i64>, bool)> = sqlx::query_as(
        "UPDATE comp_codes
         SET uses = uses + 1
         WHERE code_hash = ?1 AND revoked_at IS NULL AND uses < max_uses
         RETURNING days, indefinite",
    )
    .bind(&code_hash)
    .fetch_optional(&state.pool)
    .await?;
    let Some((days, indefinite)) = claimed else {
        return Err(AppError::bad_request(
            "invalid_code",
            "Άκυρος ή χρησιμοποιημένος κωδικός.",
        ));
    };

    if indefinite {
        sqlx::query(
            "UPDATE accounts SET plan = 'pro', plan_expires_at = NULL, plan_source = 'admin' WHERE id = ?",
        )
        .bind(&user.account_id)
        .execute(&state.pool)
        .await?;
    } else {
        let days = days.unwrap_or(60).clamp(1, 3650);
        let current: Option<String> =
            sqlx::query_scalar("SELECT plan_expires_at FROM accounts WHERE id = ?")
                .bind(&user.account_id)
                .fetch_one(&state.pool)
                .await?;
        let base = current
            .as_deref()
            .and_then(parse_iso)
            .filter(|until| *until > now())
            .unwrap_or_else(now);
        sqlx::query(
            "UPDATE accounts SET plan = 'pro', plan_expires_at = ?, plan_source = 'admin' WHERE id = ?",
        )
        .bind(format_iso(base + TimeDuration::days(days)))
        .bind(&user.account_id)
        .execute(&state.pool)
        .await?;
    }

    Ok(Json(load_account(&state, &user.account_id).await?))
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
    confirm_password(&state, &auth.account_id, &body.current_password).await?;

    let new_hash = hash_password(&body.new_password).await?;
    sqlx::query("UPDATE accounts SET password_hash = ?, password_set = 1 WHERE id = ?")
        .bind(&new_hash)
        .bind(&auth.account_id)
        .execute(&state.pool)
        .await?;

    // Ακυρώνει όλα τα ΑΛΛΑ sessions — κρατάει ζωντανό μόνο το τρέχον.
    sqlx::query("DELETE FROM sessions WHERE account_id = ? AND token_hash != ?")
        .bind(&auth.account_id)
        .bind(&auth.token_hash)
        .execute(&state.pool)
        .await?;

    Ok(Json(serde_json::json!({})))
}

/// Επιβεβαιώνει ότι το κάνει ο ίδιος και όχι κάποιος που βρήκε ανοιχτή τη συσκευή του.
/// Λογαριασμός χωρίς κωδικό δεν έχει τι να επιβεβαιώσει.
pub(crate) async fn confirm_password(
    state: &AppState,
    account_id: &str,
    password: &str,
) -> Result<(), AppError> {
    let (hash, password_set): (String, bool) =
        sqlx::query_as("SELECT password_hash, password_set FROM accounts WHERE id = ?")
            .bind(account_id)
            .fetch_one(&state.pool)
            .await?;
    // Και αυτός περνά από argon2, άρα έχει το ίδιο όριο μήκους.
    let confirmed = !password_set
        || (password.len() <= MAX_PASSWORD_LEN && verify_password(password, &hash).await?);
    if confirmed {
        Ok(())
    } else {
        Err(AppError::wrong_password())
    }
}

#[derive(Deserialize)]
pub struct SetPasswordRequest {
    new_password: String,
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

    let new_hash = hash_password(&body.new_password).await?;
    sqlx::query("UPDATE accounts SET password_hash = ?, password_set = 1 WHERE id = ?")
        .bind(&new_hash)
        .bind(&auth.account_id)
        .execute(&state.pool)
        .await?;

    // A new credential invalidates every other device, same as a password change.
    sqlx::query("DELETE FROM sessions WHERE account_id = ? AND token_hash != ?")
        .bind(&auth.account_id)
        .bind(&auth.token_hash)
        .execute(&state.pool)
        .await?;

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
