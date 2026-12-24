//! Προφίλ και φίλοι.
//!
//! Μια φιλία συνδέει δύο λογαριασμούς, άρα δεν χωρά στο sync, που δέχεται μόνο τις
//! γραμμές του ίδιου του χρήστη. Ζει μόνο εδώ.
//!
//! Ποιος βλέπει τι αποφασίζεται πάντα στο SQL, στο `person!`: κανείς δεν βρίσκεται
//! χωρίς `share_profile`, φιλία ή δικό του αίτημα, και όποιος έχει αποκλειστεί δεν
//! ξεχωρίζει από λογαριασμό που δεν υπάρχει. Δημοσιεύονται μόνο σύνολα (υψόμετρο,
//! σερί, σήματα, σκαλιά)· ποτέ email, προπονήσεις ή βάρη.
//!
//! Οι φίλοι θέλουν ενεργή πρόσβαση (`EntitledUser`). Το δικό του προφίλ, η αφαίρεση,
//! ο αποκλεισμός και η αναφορά μένουν ανοιχτά και μετά τη λήξη: είναι ο έλεγχος που
//! έχει ο καθένας πάνω στα στοιχεία του.

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderValue};
use axum::response::Response;
use axum::Json;
use base64::Engine;
use serde::{Deserialize, Serialize};
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

use crate::access::EntitledUser;
use crate::app::AppState;
use crate::auth::AuthUser;
use crate::error::AppError;
use crate::json::AppJson;
use crate::util::{iso_days_ago, now_iso};

const NAME_MAX_CHARS: usize = 40;
const BIO_MAX_CHARS: usize = 160;
/// Η εφαρμογή στέλνει 256×256 px, που χωρά άνετα εδώ.
const AVATAR_MAX_CHARS: usize = 120_000;
const AVATAR_MAX_SIDE: u32 = 512;
// Δύο προπονήσεις τη μέρα επί είκοσι χρόνια, και η εβδομάδα που κάποιος περνά ό,τι έχει ήδη
// κατακτήσει. Δεν αποδεικνύουν τίποτα, απλώς κόβουν τα αδύνατα.
const XP_MAX: i64 = 5_000_000;
const WEEK_XP_MAX: i64 = 30_000;
const MAX_LADDERS: usize = 20;
// Ένα ολόκληρο γυμναστήριο μπορεί να ζητήσει τον ίδιο προπονητή, ή εκείνος να ζητήσει όλους.
// Οι σύνδεσμοι πρόσκλησης κάνουν φίλους αμέσως και δεν μετρούν εδώ.
const MAX_SENT_REQUESTS: i64 = 200;
const MAX_RECEIVED_REQUESTS: i64 = 300;
const MAX_STEPS: u8 = 30;

/// Ό,τι δεν είναι εδώ πετιέται: κανένα αυθαίρετο κείμενο στα προφίλ των άλλων.
const KNOWN_BADGES: &[&str] = &[
    "century",
    "first-ascent",
    "first-skill",
    "month-streak",
    "record-breaker",
    "ten-sessions",
    "week-streak",
];

// ── Τι βλέπει ο ένας για τον άλλο ───────────────────────────────────────────────

/// Σε ποιο σκαλί μιας έτοιμης σκάλας βρίσκεται. `skill` = ο αριθμός της στα seeds.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Ladder {
    skill: u8,
    done: u8,
    total: u8,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Person {
    /// `None` σε όποιον κοιτά χωρίς σύνδεση.
    account_id: Option<String>,
    username: Option<String>,
    display_name: Option<String>,
    #[sqlx(try_from = "AvatarToken")]
    avatar_url: Option<String>,
    bio: Option<String>,
    /// Κάθε 10 xp είναι ένα μέτρο (ίδιο με το `src/lib/ascent.ts`).
    altitude_m: i64,
    /// Μέτρα των τελευταίων 7 ημερών.
    week_m: i64,
    streak_days: i64,
    longest_streak_days: i64,
    #[sqlx(json)]
    badges: Vec<String>,
    #[sqlx(json)]
    ladders: Vec<Ladder>,
    /// `self` | `friend` | `in` (μου ζήτησε) | `out` (του ζήτησα) | `None`
    friendship: Option<String>,
}

/// Η εικόνα ζει πίσω από τυχαίο όνομα που αλλάζει με κάθε νέα εικόνα.
#[derive(sqlx::Type)]
#[sqlx(transparent)]
pub(crate) struct AvatarToken(Option<String>);

impl From<AvatarToken> for Option<String> {
    fn from(token: AvatarToken) -> Self {
        token.0.map(|t| format!("/api/social/avatar/{t}"))
    }
}

/// `Person` για κάθε λογαριασμό `a` που επιτρέπεται να συναντήσει ο `?1`. Το `?2` είναι
/// η αρχή της εβδομάδας. Το ποιοι και με ποια σειρά το λέει η συνέχεια.
///
/// Όλα πέρα από το username έρχονται από το `p`, που υπάρχει μόνο όταν ο `?1` έχει
/// δικαίωμα να τα δει: είναι ο ίδιος, είναι φίλοι, ο άλλος του ζήτησε φιλία, ή έχει ανοίξει
/// το προφίλ του σε όλους. Όποιος απλώς έστειλε αίτημα δεν μαθαίνει τίποτα καινούργιο.
macro_rules! person {
    ($rest:literal) => {
        concat!(
            "SELECT a.id AS account_id, a.username, p.display_name,
                    p.avatar_token AS avatar_url, p.bio,
                    COALESCE(ps.xp, 0) / 10 AS altitude_m,
                    CASE WHEN ps.week_xp_at >= ?2 THEN ps.week_xp ELSE 0 END / 10 AS week_m,
                    COALESCE(ps.streak_days, 0) AS streak_days,
                    COALESCE(ps.longest_streak_days, 0) AS longest_streak_days,
                    COALESCE(ps.badges, '[]') AS badges,
                    COALESCE(ps.ladders, '[]') AS ladders,
                    CASE WHEN a.id = ?1 THEN 'self'
                         WHEN f.status = 'accepted' THEN 'friend'
                         WHEN f.requester_id = ?1 THEN 'out'
                         WHEN f.addressee_id = ?1 THEN 'in' END AS friendship
             FROM accounts a
             LEFT JOIN friendships f ON (f.requester_id = ?1 AND f.addressee_id = a.id)
                                     OR (f.addressee_id = ?1 AND f.requester_id = a.id)
             LEFT JOIN accounts p ON p.id = a.id
                                 AND (a.id = ?1 OR a.share_profile = 1
                                      OR f.status = 'accepted' OR f.addressee_id = ?1)
             LEFT JOIN profile_stats ps ON ps.account_id = p.id
             WHERE a.disabled = 0
               AND NOT EXISTS (SELECT 1 FROM blocks b
                               WHERE (b.blocker_id = ?1 AND b.blocked_id = a.id)
                                  OR (b.blocker_id = a.id AND b.blocked_id = ?1)) ",
            $rest
        )
    };
}

fn week_start() -> String {
    iso_days_ago(7)
}

// ── Το δικό μου προφίλ ──────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct MyProfile {
    username: Option<String>,
    display_name: Option<String>,
    avatar_url: Option<String>,
    bio: Option<String>,
    share_profile: bool,
    friends_count: i64,
    incoming_count: i64,
    outgoing_count: i64,
    /// Ο διαχειριστής αφαίρεσε το περιεχόμενο του προφίλ και ο χρήστης δεν το έχει δει.
    moderation: Option<Moderation>,
}

#[derive(Serialize)]
struct Moderation {
    at: String,
    reason: String,
}

#[derive(sqlx::FromRow)]
struct MyProfileRow {
    username: Option<String>,
    display_name: Option<String>,
    #[sqlx(try_from = "AvatarToken")]
    avatar_url: Option<String>,
    bio: Option<String>,
    share_profile: bool,
    moderated_at: Option<String>,
    moderated_reason: Option<String>,
}

pub async fn me(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<MyProfile>, AppError> {
    let row: MyProfileRow = sqlx::query_as(
        "SELECT username, display_name, avatar_token AS avatar_url, bio, share_profile,
                moderated_at, moderated_reason
         FROM accounts WHERE id = ?",
    )
    .bind(&user.account_id)
    .fetch_one(&state.pool)
    .await?;

    // Οι απενεργοποιημένοι λείπουν και από τις λίστες, άρα και από τους αριθμούς.
    let (friends_count, incoming_count, outgoing_count): (i64, i64, i64) = sqlx::query_as(
        "SELECT COALESCE(SUM(f.status = 'accepted'), 0),
                COALESCE(SUM(f.status = 'pending' AND f.addressee_id = ?1), 0),
                COALESCE(SUM(f.status = 'pending' AND f.requester_id = ?1), 0)
         FROM friendships f
         JOIN accounts a ON a.id = CASE WHEN f.requester_id = ?1 THEN f.addressee_id ELSE f.requester_id END
         WHERE (f.requester_id = ?1 OR f.addressee_id = ?1) AND a.disabled = 0",
    )
    .bind(&user.account_id)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(MyProfile {
        username: row.username,
        display_name: row.display_name,
        avatar_url: row.avatar_url,
        bio: row.bio,
        share_profile: row.share_profile,
        friends_count,
        incoming_count,
        outgoing_count,
        moderation: row
            .moderated_at
            .zip(row.moderated_reason)
            .map(|(at, reason)| Moderation { at, reason }),
    }))
}

/// Ό,τι λείπει δεν αλλάζει· το κενό κείμενο σβήνει.
#[derive(Deserialize)]
pub struct UpdateProfileRequest {
    username: Option<String>,
    display_name: Option<String>,
    avatar_url: Option<String>,
    bio: Option<String>,
    share_profile: Option<bool>,
    /// Διάβασε την αιτιολόγηση του διαχειριστή.
    #[serde(default)]
    moderation_seen: bool,
}

/// 3–20 χαρακτήρες: πεζά λατινικά, αριθμοί, κάτω παύλα.
fn normalize_username(raw: &str) -> Option<String> {
    let name = raw.trim().trim_start_matches('@').to_lowercase();
    let plain = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_';
    ((3..=20).contains(&name.len()) && name.bytes().all(plain)).then_some(name)
}

/// Ονόματα που θα περνούσαν για εμάς. Οι κάτω παύλες και οι αριθμοί στην άκρη δεν τα
/// αλλάζουν.
const RESERVED_NAMES: &[&str] = &[
    "admin",
    "administrator",
    "billing",
    "help",
    "moderator",
    "official",
    "payments",
    "security",
    "staff",
    "support",
];

fn is_reserved(username: &str) -> bool {
    let name = username.replace('_', "");
    let name = name.trim_matches(|c: char| c.is_ascii_digit());
    name.contains("anabasis") || RESERVED_NAMES.contains(&name)
}

/// Μία γραμμή κειμένου ως `max` χαρακτήρες, ή `None` αν δεν έμεινε τίποτα που φαίνεται.
fn one_line(raw: &str, max: usize) -> Option<String> {
    let visible = visible_text(raw);
    let line = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    let line: String = line.chars().take(max).collect();
    line.chars()
        .any(|c| c != ' ' && !is_combining_mark(c))
        .then_some(line)
}

const JOINER: char = '\u{200D}';
const EMOJI_STYLE: char = '\u{FE0F}';
/// Τα ελληνικά και τα λατινικά χρειάζονται έως δύο, άλλες γραφές τρία.
const MAX_MARKS: usize = 3;

/// Χωρίς αόρατους χαρακτήρες, αλλαγές φοράς και στοίβες από τόνους: με αυτά ένα όνομα
/// φαίνεται κενό ή ανάποδο, ή απλώνεται στις διπλανές γραμμές. Τα σύνθετα emoji μένουν.
fn visible_text(raw: &str) -> String {
    let mut text = String::new();
    let mut last = ' ';
    let mut marks = 0;
    let mut chars = raw.nfc().peekable();
    while let Some(c) = chars.next() {
        let c = if c.is_control() { ' ' } else { c };
        let keep = match c {
            JOINER => {
                (is_emoji(last) || last == EMOJI_STYLE)
                    && chars.peek().is_some_and(|next| is_emoji(*next))
            }
            EMOJI_STYLE => true,
            // Σημαίες όπως της Σκωτίας: μια μαύρη σημαία και αόρατα γράμματα.
            '\u{E0020}'..='\u{E007F}' => matches!(last, '\u{1F3F4}' | '\u{E0020}'..='\u{E007F}'),
            _ => !is_invisible(c),
        };
        if !keep {
            continue;
        }
        marks = if is_combining_mark(c) { marks + 1 } else { 0 };
        if marks <= MAX_MARKS {
            text.push(c);
            last = c;
        }
    }
    text
}

fn is_emoji(c: char) -> bool {
    matches!(c, '\u{2190}'..='\u{2BFF}' | '\u{1F000}'..='\u{1FAFF}')
}

/// Το Default_Ignorable_Code_Point του Unicode, και το κενό σύμβολο Braille.
fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{AD}'
            | '\u{34F}'
            | '\u{61C}'
            | '\u{115F}'..='\u{1160}'
            | '\u{17B4}'..='\u{17B5}'
            | '\u{180B}'..='\u{180F}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{206F}'
            | '\u{2800}'
            | '\u{3164}'
            | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{FFF0}'..='\u{FFFB}'
            | '\u{1BCA0}'..='\u{1BCA3}'
            | '\u{1D173}'..='\u{1D17A}'
            | '\u{E0000}'..='\u{E0FFF}'
    )
}

/// Όπως το γράφει κάποιος βιαστικά: πεζά, χωρίς τόνους.
fn fold(text: &str) -> String {
    let lower = text.to_lowercase();
    lower
        .chars()
        .map(|c| match c {
            'ά' => 'α',
            'έ' => 'ε',
            'ή' => 'η',
            'ί' | 'ϊ' | 'ΐ' => 'ι',
            'ό' => 'ο',
            'ύ' | 'ϋ' | 'ΰ' => 'υ',
            'ώ' => 'ω',
            'ς' => 'σ',
            other => other,
        })
        .collect()
}

pub async fn update_profile(
    State(state): State<AppState>,
    user: AuthUser,
    AppJson(body): AppJson<UpdateProfileRequest>,
) -> Result<Json<MyProfile>, AppError> {
    // Όλα ελέγχονται πριν γραφτεί κάτι, ώστε μια λάθος εικόνα να μην αφήνει μισή αλλαγή.
    let username = match body.username.as_deref().map(str::trim) {
        None => None,
        Some("") => Some(None),
        Some(raw) => Some(Some(normalize_username(raw).ok_or_else(|| {
            AppError::bad_request(
                "invalid_username",
                "Το username θέλει 3–20 χαρακτήρες: πεζά, αριθμοί, κάτω παύλα.",
            )
        })?)),
    };
    let username_taken =
        || AppError::conflict("username_taken", "Αυτό το username χρησιμοποιείται ήδη.");
    let reserved = username.iter().flatten().any(|name| is_reserved(name));
    if reserved && user.role != "admin" {
        return Err(username_taken());
    }
    let avatar = match body.avatar_url.as_deref().map(str::trim) {
        None => None,
        Some("") => Some((None, None)),
        Some(raw) if raw.len() <= AVATAR_MAX_CHARS && decode_avatar(raw).is_some() => {
            Some((Some(raw), Some(random_token())))
        }
        Some(_) => {
            return Err(AppError::bad_request(
                "invalid_avatar",
                "Η εικόνα προφίλ πρέπει να είναι PNG, JPEG ή WebP έως 512×512 και 120KB.",
            ))
        }
    };

    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    if let Some(username) = &username {
        sqlx::query("UPDATE accounts SET username = ? WHERE id = ?")
            .bind(username)
            .bind(&user.account_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| match &error {
                sqlx::Error::Database(db) if db.is_unique_violation() => username_taken(),
                _ => error.into(),
            })?;
    }
    if let Some(name) = &body.display_name {
        let name = one_line(name, NAME_MAX_CHARS);
        sqlx::query("UPDATE accounts SET display_name = ?, search_name = ? WHERE id = ?")
            .bind(&name)
            .bind(name.as_deref().map(fold))
            .bind(&user.account_id)
            .execute(&mut *tx)
            .await?;
    }
    if let Some(bio) = &body.bio {
        sqlx::query("UPDATE accounts SET bio = ? WHERE id = ?")
            .bind(one_line(bio, BIO_MAX_CHARS))
            .bind(&user.account_id)
            .execute(&mut *tx)
            .await?;
    }
    if let Some((image, token)) = &avatar {
        sqlx::query("UPDATE accounts SET avatar_url = ?, avatar_token = ? WHERE id = ?")
            .bind(image)
            .bind(token)
            .bind(&user.account_id)
            .execute(&mut *tx)
            .await?;
    }
    if let Some(share) = body.share_profile {
        sqlx::query("UPDATE accounts SET share_profile = ? WHERE id = ?")
            .bind(share)
            .bind(&user.account_id)
            .execute(&mut *tx)
            .await?;
    }
    if body.moderation_seen {
        sqlx::query(
            "UPDATE accounts SET moderated_at = NULL, moderated_reason = NULL WHERE id = ?",
        )
        .bind(&user.account_id)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;

    me(State(state), user).await
}

#[derive(Deserialize)]
pub struct PublishStatsRequest {
    xp: i64,
    streak_days: i64,
    longest_streak_days: i64,
    #[serde(default)]
    badges: Vec<String>,
    #[serde(default)]
    ladders: Vec<Ladder>,
    #[serde(default)]
    week_xp: i64,
}

/// Τα σύνολα τα μετρά η συσκευή, γιατί μόνο εκείνη διαβάζει τις προπονήσεις. Εδώ
/// περιορίζονται σε λογικές τιμές.
pub async fn publish_stats(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
    AppJson(body): AppJson<PublishStatsRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    let xp = body.xp.clamp(0, XP_MAX);
    let streak = body.streak_days.clamp(0, 100_000);
    let badges: Vec<&str> = KNOWN_BADGES
        .iter()
        .copied()
        .filter(|id| body.badges.iter().any(|badge| badge == id))
        .collect();
    let mut ladders: Vec<Ladder> = body
        .ladders
        .into_iter()
        .filter(|l| (1..=MAX_STEPS).contains(&l.total) && l.done <= l.total)
        .take(MAX_LADDERS)
        .collect();
    ladders.sort_by_key(|l| l.skill);
    ladders.dedup_by_key(|l| l.skill);
    let ts = now_iso();

    sqlx::query(
        "INSERT INTO profile_stats
             (account_id, xp, week_xp, week_xp_at, badges, ladders, streak_days,
              longest_streak_days, updated_at)
         VALUES (?1, ?2, ?3, ?8, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(account_id) DO UPDATE SET
             xp = ?2, week_xp = ?3, week_xp_at = ?8, badges = ?4, ladders = ?5,
             streak_days = ?6, longest_streak_days = ?7, updated_at = ?8",
    )
    .bind(&user.account_id)
    .bind(xp)
    .bind(body.week_xp.clamp(0, xp.min(WEEK_XP_MAX)))
    .bind(sqlx::types::Json(badges))
    .bind(sqlx::types::Json(ladders))
    .bind(streak)
    .bind(body.longest_streak_days.clamp(streak, 100_000))
    .bind(&ts)
    .execute(&state.pool)
    .await?;

    Ok(Json(serde_json::json!({ "altitude_m": xp / 10 })))
}

// ── Φίλοι και αιτήματα ──────────────────────────────────────────────────────────

/// Φίλοι μαζί με τα αιτήματα που εκκρεμούν· τα ξεχωρίζει το `friendship`. Τα αιτήματα πρώτα,
/// για να μην τα κόψει ποτέ το όριο: πρέπει να μπορεί να τα απορρίψει.
pub async fn friends(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
) -> Result<Json<Vec<Person>>, AppError> {
    let people = sqlx::query_as(person!(
        "AND a.id IN (SELECT addressee_id FROM friendships WHERE requester_id = ?1
                      UNION SELECT requester_id FROM friendships WHERE addressee_id = ?1)
         ORDER BY f.status = 'accepted', altitude_m DESC, a.created_at
         LIMIT 1000"
    ))
    .bind(&user.account_id)
    .bind(week_start())
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(people))
}

#[derive(Deserialize)]
pub struct FriendRequestBody {
    username: String,
}

/// Άγνωστο όνομα, κλειστός λογαριασμός, αποκλεισμός ή ο εαυτός του απαντούν όλα το
/// ίδιο: κανείς δεν μαθαίνει αν κάποιος υπάρχει.
pub async fn send_request(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
    AppJson(body): AppJson<FriendRequestBody>,
) -> Result<Json<serde_json::Value>, AppError> {
    let username = normalize_username(&body.username).ok_or_else(AppError::not_found)?;
    let target: Option<String> = sqlx::query_scalar("SELECT id FROM accounts WHERE username = ?")
        .bind(&username)
        .fetch_optional(&state.pool)
        .await?;
    let target = target.ok_or_else(AppError::not_found)?;
    connect(&state, &user.account_id, &target, Consent::OneSide).await
}

/// Ποιος έχει συμφωνήσει όταν δημιουργείται η σύνδεση.
#[derive(Clone, Copy, PartialEq)]
enum Consent {
    /// Μόνο όποιος στέλνει: μένει αίτημα.
    OneSide,
    /// Ο ένας έδωσε τον σύνδεσμό του, ο άλλος τον άνοιξε: είναι φίλοι.
    Both,
}

async fn connect(
    state: &AppState,
    from: &str,
    to: &str,
    consent: Consent,
) -> Result<Json<serde_json::Value>, AppError> {
    if from == to {
        return Err(AppError::not_found());
    }
    // Έλεγχος και εγγραφή στην ίδια συναλλαγή: διπλό πάτημα, ή δύο που στέλνουν
    // ταυτόχρονα ο ένας στον άλλο, δεν αφήνουν ποτέ δεύτερη γραμμή.
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let reachable: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM accounts WHERE id = ?2 AND disabled = 0
           AND NOT EXISTS (SELECT 1 FROM blocks
                           WHERE (blocker_id = ?1 AND blocked_id = ?2)
                              OR (blocker_id = ?2 AND blocked_id = ?1))",
    )
    .bind(from)
    .bind(to)
    .fetch_optional(&mut *tx)
    .await?;
    if reachable.is_none() {
        return Err(AppError::not_found());
    }
    let existing: Option<(String, String)> = sqlx::query_as(
        "SELECT requester_id, status FROM friendships
         WHERE (requester_id = ?1 AND addressee_id = ?2) OR (requester_id = ?2 AND addressee_id = ?1)",
    )
    .bind(from)
    .bind(to)
    .fetch_optional(&mut *tx)
    .await?;

    let status = match &existing {
        Some((_, status)) if status == "accepted" => {
            return Err(AppError::conflict("already_friends", "Είστε ήδη φίλοι."));
        }
        // Ο άλλος είχε ήδη στείλει, άρα το αίτημα είναι αποδοχή.
        Some((requester, _)) if requester == to => "accepted",
        _ if consent == Consent::Both => "accepted",
        _ => "pending",
    };
    if existing.is_none() && status == "pending" {
        room_for_request(&mut tx, from, to).await?;
    }
    if existing.is_some() {
        sqlx::query(
            "UPDATE friendships SET status = ?3, updated_at = ?4
             WHERE (requester_id = ?1 AND addressee_id = ?2)
                OR (requester_id = ?2 AND addressee_id = ?1)",
        )
    } else {
        sqlx::query(
            "INSERT INTO friendships (requester_id, addressee_id, status, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?4)",
        )
    }
    .bind(from)
    .bind(to)
    .bind(status)
    .bind(now_iso())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(serde_json::json!({ "status": status })))
}

/// Μετρούν μόνο όσα φαίνονται στις λίστες, αλλιώς κάποιος θα έμενε γεμάτος από αιτήματα
/// κλειστών λογαριασμών που δεν μπορεί να σβήσει.
async fn room_for_request(
    db: &mut sqlx::SqliteConnection,
    from: &str,
    to: &str,
) -> Result<(), AppError> {
    let (sent, received): (i64, i64) = sqlx::query_as(
        "SELECT (SELECT COUNT(*) FROM friendships f JOIN accounts a ON a.id = f.addressee_id
                 WHERE f.requester_id = ?1 AND f.status = 'pending' AND a.disabled = 0),
                (SELECT COUNT(*) FROM friendships f JOIN accounts a ON a.id = f.requester_id
                 WHERE f.addressee_id = ?2 AND f.status = 'pending' AND a.disabled = 0)",
    )
    .bind(from)
    .bind(to)
    .fetch_one(db)
    .await?;
    if sent >= MAX_SENT_REQUESTS {
        return Err(AppError::conflict(
            "too_many_sent",
            "Έχεις πολλά αιτήματα που περιμένουν. Ακύρωσε κάποια ή στείλε τον σύνδεσμό σου.",
        ));
    }
    if received >= MAX_RECEIVED_REQUESTS {
        return Err(AppError::conflict(
            "too_many_received",
            "Αυτό το άτομο έχει πολλά αιτήματα που περιμένουν. Ζήτησε τον σύνδεσμό του.",
        ));
    }
    Ok(())
}

pub async fn accept_request(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
    Path(other): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let accepted = sqlx::query(
        "UPDATE friendships SET status = 'accepted', updated_at = ?3
         WHERE requester_id = ?2 AND addressee_id = ?1 AND status = 'pending'",
    )
    .bind(&user.account_id)
    .bind(&other)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    if accepted.rows_affected() == 0 {
        return Err(AppError::not_found());
    }
    Ok(Json(serde_json::json!({ "status": "accepted" })))
}

/// Απόρριψη, ακύρωση και διαγραφή φίλου: και τα τρία σβήνουν ό,τι υπάρχει μεταξύ τους.
/// Ο πρώην φίλος ίσως έχει ακόμα τον σύνδεσμό μου, που θα τον έκανε πάλι φίλο χωρίς να
/// ρωτηθώ και θα έδειχνε το κλειστό μου προφίλ: παύει να ισχύει.
pub async fn remove_friend(
    State(state): State<AppState>,
    user: AuthUser,
    Path(other): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let status = forget_edge(&mut *tx, &user.account_id, &other).await?;
    if status.as_deref() == Some("accepted") {
        forget_invite(&mut *tx, &user.account_id).await?;
    }
    tx.commit().await?;
    Ok(Json(serde_json::json!({})))
}

/// Γυρίζει το `status` που είχαν, αν υπήρχε κάτι.
async fn forget_edge(
    db: impl sqlx::SqliteExecutor<'_>,
    one: &str,
    other: &str,
) -> Result<Option<String>, AppError> {
    let status = sqlx::query_scalar(
        "DELETE FROM friendships
         WHERE (requester_id = ?1 AND addressee_id = ?2) OR (requester_id = ?2 AND addressee_id = ?1)
         RETURNING status",
    )
    .bind(one)
    .bind(other)
    .fetch_optional(db)
    .await?;
    Ok(status)
}

/// Ο επόμενος φτιάχνεται όταν ξαναζητηθεί.
async fn forget_invite(db: impl sqlx::SqliteExecutor<'_>, account: &str) -> Result<(), AppError> {
    sqlx::query("UPDATE accounts SET invite_token = NULL WHERE id = ?")
        .bind(account)
        .execute(db)
        .await?;
    Ok(())
}

// ── Πρόσκληση με σύνδεσμο ή QR ──────────────────────────────────────────────────

#[derive(Serialize)]
pub struct Invite {
    token: String,
}

fn random_token() -> String {
    Uuid::new_v4().simple().to_string()
}

/// Ο σύνδεσμός μου. Φτιάχνεται την πρώτη φορά που τον ζητώ.
pub async fn invite(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
) -> Result<Json<Invite>, AppError> {
    let token = sqlx::query_scalar(
        "UPDATE accounts SET invite_token = COALESCE(invite_token, ?) WHERE id = ?
         RETURNING invite_token",
    )
    .bind(random_token())
    .bind(&user.account_id)
    .fetch_one(&state.pool)
    .await?;
    Ok(Json(Invite { token }))
}

/// Νέος σύνδεσμος· ο παλιός παύει να ισχύει.
pub async fn reset_invite(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Invite>, AppError> {
    let token = random_token();
    sqlx::query("UPDATE accounts SET invite_token = ? WHERE id = ?")
        .bind(&token)
        .bind(&user.account_id)
        .execute(&state.pool)
        .await?;
    Ok(Json(Invite { token }))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct InvitePreview {
    username: Option<String>,
    display_name: Option<String>,
    #[sqlx(try_from = "AvatarToken")]
    avatar_url: Option<String>,
    altitude_m: i64,
}

/// Ποιος με καλεί. Ανοίγει και χωρίς λογαριασμό: τον σύνδεσμο τον έδωσε ο ίδιος.
pub async fn invite_preview(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Json<InvitePreview>, AppError> {
    let preview = sqlx::query_as(
        "SELECT a.username, a.display_name, a.avatar_token AS avatar_url,
                COALESCE(ps.xp, 0) / 10 AS altitude_m
         FROM accounts a LEFT JOIN profile_stats ps ON ps.account_id = a.id
         WHERE a.invite_token = ? AND a.disabled = 0",
    )
    .bind(&token)
    .fetch_optional(&state.pool)
    .await?;
    preview.map(Json).ok_or_else(AppError::not_found)
}

pub async fn accept_invite(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
    Path(token): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let host: Option<String> = sqlx::query_scalar("SELECT id FROM accounts WHERE invite_token = ?")
        .bind(&token)
        .fetch_optional(&state.pool)
        .await?;
    let host = host.ok_or_else(AppError::not_found)?;
    if host == user.account_id {
        return Err(AppError::conflict(
            "own_invite",
            "Αυτός είναι ο δικός σου σύνδεσμος. Στείλ’ τον σε έναν φίλο.",
        ));
    }
    connect(&state, &user.account_id, &host, Consent::Both).await
}

// ── Αποκλεισμός ─────────────────────────────────────────────────────────────────

/// Με το όνομα που έβλεπε όταν τον απέκλεισε, ποτέ το τωρινό: ο άλλος ίσως το άλλαξε για να
/// μην τον βρίσκει.
#[derive(Serialize, sqlx::FromRow)]
pub struct BlockedPerson {
    account_id: String,
    username: Option<String>,
    /// Μόνο όταν δεν υπήρχε username.
    display_name: Option<String>,
}

pub async fn blocked(
    State(state): State<AppState>,
    user: AuthUser,
) -> Result<Json<Vec<BlockedPerson>>, AppError> {
    let people = sqlx::query_as(
        "SELECT blocked_id AS account_id, username, display_name
         FROM blocks WHERE blocker_id = ? ORDER BY created_at DESC LIMIT 1000",
    )
    .bind(&user.account_id)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(people))
}

/// Ο άλλος δεν ειδοποιείται· απλώς δεν βλέπει πια ούτε προφίλ ούτε αιτήματα. Μπορεί να έχει
/// και τον σύνδεσμο πρόσκλησης, που ανοίγει χωρίς σύνδεση: παύει να ισχύει κι αυτός.
pub async fn block(
    State(state): State<AppState>,
    user: AuthUser,
    Path(other): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    // Όποιος έχει μόνο το id, π.χ. από παλιά φιλία, δεν μαθαίνει όνομα αποκλείοντας.
    let seen: Option<Person> = sqlx::query_as(person!(
        "AND a.id = ?3 AND (p.id IS NOT NULL OR f.status IS NOT NULL)"
    ))
    .bind(&user.account_id)
    .bind(week_start())
    .bind(&other)
    .fetch_optional(&mut *tx)
    .await?;
    let (username, display_name) = match seen {
        Some(person) if person.username.is_some() => (person.username, None),
        Some(person) => (None, person.display_name),
        None => (None, None),
    };
    let blocked = sqlx::query(
        "INSERT INTO blocks (blocker_id, blocked_id, created_at, username, display_name)
         SELECT ?1, id, ?3, ?4, ?5 FROM accounts WHERE id = ?2 AND id != ?1
         ON CONFLICT DO UPDATE SET created_at = created_at",
    )
    .bind(&user.account_id)
    .bind(&other)
    .bind(now_iso())
    .bind(username)
    .bind(display_name)
    .execute(&mut *tx)
    .await?;
    if blocked.rows_affected() == 0 {
        return Err(AppError::not_found());
    }
    forget_edge(&mut *tx, &user.account_id, &other).await?;
    forget_invite(&mut *tx, &user.account_id).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({})))
}

pub async fn unblock(
    State(state): State<AppState>,
    user: AuthUser,
    Path(other): Path<String>,
) -> Result<Json<serde_json::Value>, AppError> {
    sqlx::query("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?")
        .bind(&user.account_id)
        .bind(&other)
        .execute(&state.pool)
        .await?;
    Ok(Json(serde_json::json!({})))
}

// ── Αναφορά προφίλ ──────────────────────────────────────────────────────────────

const REPORT_REASONS: &[&str] = &["spam", "harassment", "nudity", "impersonation", "other"];
const REPORT_NOTE_MAX_CHARS: usize = 500;

#[derive(Deserialize)]
pub struct ReportRequest {
    account_id: String,
    reason: String,
    #[serde(default)]
    note: Option<String>,
}

/// Τη διαβάζει άνθρωπος στη Διαχείριση· τίποτα δεν αποφασίζεται αυτόματα.
pub async fn report(
    State(state): State<AppState>,
    user: AuthUser,
    AppJson(body): AppJson<ReportRequest>,
) -> Result<Json<serde_json::Value>, AppError> {
    if !REPORT_REASONS.contains(&body.reason.as_str()) {
        return Err(AppError::bad_request(
            "invalid_reason",
            "Ο λόγος αναφοράς δεν είναι έγκυρος.",
        ));
    }
    let note = body
        .note
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty());
    if note.is_some_and(|n| n.chars().count() > REPORT_NOTE_MAX_CHARS) {
        return Err(AppError::bad_request(
            "invalid_note",
            "Οι λεπτομέρειες μπορούν να έχουν έως 500 χαρακτήρες.",
        ));
    }

    // Μία ανοιχτή αναφορά ανά ζευγάρι: το δεύτερο πάτημα δεν γράφει δεύτερη.
    let known: Option<(String,)> = sqlx::query_as(
        "SELECT COALESCE(username, display_name, '') FROM accounts
         WHERE id = ? AND id != ? AND disabled = 0",
    )
    .bind(&body.account_id)
    .bind(&user.account_id)
    .fetch_optional(&state.pool)
    .await?;
    let Some((name,)) = known else {
        return Err(AppError::not_found());
    };
    sqlx::query(
        "INSERT INTO reports
             (id, reporter_id, target_account_id, target_username, reason, note, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7)
         ON CONFLICT(reporter_id, target_account_id) WHERE status = 'open' DO NOTHING",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(&user.account_id)
    .bind(&body.account_id)
    .bind(&name)
    .bind(&body.reason)
    .bind(note)
    .bind(now_iso())
    .execute(&state.pool)
    .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

// ── Αναζήτηση και προβολή προφίλ ────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct SearchQuery {
    #[serde(default)]
    q: String,
}

/// Μόνο όσοι έχουν ανοίξει το προφίλ τους σε όλους. Από δύο γράμματα και πάνω. Πρώτος ο
/// παλιότερος λογαριασμός και όχι το υψόμετρο, που το δηλώνει ο καθένας μόνος του: αλλιώς
/// λίγοι ψεύτικοι με το ίδιο όνομα θα έκρυβαν τον αληθινό.
pub async fn search(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
    Query(query): Query<SearchQuery>,
) -> Result<Json<Vec<Person>>, AppError> {
    let text = fold(query.q.trim().trim_start_matches('@'));
    let text: String = text.chars().take(NAME_MAX_CHARS).collect();
    if text.chars().count() < 2 {
        return Ok(Json(Vec::new()));
    }
    let people = sqlx::query_as(person!(
        "AND a.share_profile = 1 AND a.username IS NOT NULL AND a.id != ?1
         AND (instr(a.username, ?3) > 0 OR instr(COALESCE(a.search_name, ''), ?3) > 0)
         ORDER BY a.username != ?3,
                  instr(a.username, ?3) != 1 AND instr(COALESCE(a.search_name, ''), ?3) != 1,
                  a.created_at, a.id
         LIMIT 8"
    ))
    .bind(&user.account_id)
    .bind(week_start())
    .bind(&text)
    .fetch_all(&state.pool)
    .await?;
    Ok(Json(people))
}

pub async fn public_profile(
    State(state): State<AppState>,
    EntitledUser(user): EntitledUser,
    Path(username): Path<String>,
) -> Result<Json<Person>, AppError> {
    find_profile(&state, &user.account_id, &username)
        .await
        .map(Json)
}

/// Χωρίς σύνδεση φαίνονται μόνο τα προφίλ που είναι ανοιχτά σε όλους.
pub async fn public_profile_anonymous(
    State(state): State<AppState>,
    Path(username): Path<String>,
) -> Result<Json<Person>, AppError> {
    let person = find_profile(&state, "", &username).await?;
    Ok(Json(Person {
        account_id: None,
        ..person
    }))
}

async fn find_profile(state: &AppState, viewer: &str, username: &str) -> Result<Person, AppError> {
    let username = normalize_username(username).ok_or_else(AppError::not_found)?;
    let person = sqlx::query_as(person!("AND a.username = ?3 AND p.id IS NOT NULL"))
        .bind(viewer)
        .bind(week_start())
        .bind(&username)
        .fetch_optional(&state.pool)
        .await?;
    person.ok_or_else(AppError::not_found)
}

// ── Εικόνα προφίλ ───────────────────────────────────────────────────────────────

/// Μόνο φωτογραφίες, ποτέ SVG: εκείνο μπορεί να κρύβει κώδικα.
pub async fn avatar(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Response, AppError> {
    if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::not_found());
    }

    let raw: Option<String> = sqlx::query_scalar(
        "SELECT avatar_url FROM accounts WHERE avatar_token = ? AND disabled = 0",
    )
    .bind(&token)
    .fetch_optional(&state.pool)
    .await?
    .flatten();
    let Some(raw) = raw else {
        return Err(AppError::not_found());
    };

    let (mime, bytes) = decode_avatar(&raw).ok_or_else(AppError::not_found)?;

    let mut response = Response::new(Body::from(bytes));
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=3600"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );
    Ok(response)
}

fn decode_avatar(raw: &str) -> Option<(&'static str, Vec<u8>)> {
    let rest = raw.strip_prefix("data:")?;
    let (meta, payload) = rest.split_once(',')?;
    let mime = meta.strip_suffix(";base64")?;
    let normalized = match mime {
        "image/webp" => "image/webp",
        "image/jpeg" | "image/jpg" => "image/jpeg",
        "image/png" => "image/png",
        _ => return None,
    };
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .ok()?;
    let (width, height) = image_size(normalized, &bytes)?;
    let fits = |side| (1..=AVATAR_MAX_SIDE).contains(&side);
    (fits(width) && fits(height)).then_some((normalized, bytes))
}

/// Πλάτος και ύψος από την κεφαλίδα, χωρίς να ανοίξει η εικόνα: λίγα KB γίνονται εύκολα
/// ένα GB στη μνήμη όποιου τη δει. Ό,τι δεν έχει τη συνηθισμένη μορφή απορρίπτεται, γιατί
/// ένας browser ίσως διάβαζε εκεί άλλο μέγεθος από εμάς.
fn image_size(mime: &str, bytes: &[u8]) -> Option<(u32, u32)> {
    match mime {
        "image/png" => png_size(bytes),
        "image/jpeg" => jpeg_size(bytes),
        _ => webp_size(bytes),
    }
}

fn png_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let header = bytes.strip_prefix(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")?;
    Some((big_endian(header.get(..4)?), big_endian(header.get(4..8)?)))
}

/// Προχωρά από τμήμα σε τμήμα ως εκείνο που γράφει το μέγεθος.
fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut rest = bytes.strip_prefix(b"\xff\xd8")?;
    loop {
        let (marker, segment) = rest.split_first_chunk::<2>()?;
        let length = big_endian(segment.get(..2)?) as usize;
        let data = segment.get(2..length)?;
        match marker {
            [0xff, 0xc0..=0xc2] => {
                return Some((big_endian(data.get(3..5)?), big_endian(data.get(1..3)?)));
            }
            [0xff, 0xc4 | 0xdb | 0xdd | 0xe0..=0xef | 0xfe] => rest = &segment[length..],
            _ => return None,
        }
    }
}

fn webp_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let chunk = bytes.strip_prefix(b"RIFF")?.get(4..)?;
    let (kind, data) = chunk.strip_prefix(b"WEBP")?.split_first_chunk::<4>()?;
    let data = data.get(4..)?;
    match kind {
        b"VP8X" => Some((
            little_endian(data.get(4..7)?) + 1,
            little_endian(data.get(7..10)?) + 1,
        )),
        b"VP8L" => {
            let sides = little_endian(data.strip_prefix(b"\x2f")?.get(..4)?);
            Some(((sides & 0x3fff) + 1, (sides >> 14 & 0x3fff) + 1))
        }
        b"VP8 " => {
            let sides = data.get(3..)?.strip_prefix(b"\x9d\x01\x2a")?;
            Some((
                little_endian(sides.get(..2)?) & 0x3fff,
                little_endian(sides.get(2..4)?) & 0x3fff,
            ))
        }
        _ => None,
    }
}

/// Έως τέσσερα bytes.
fn big_endian(bytes: &[u8]) -> u32 {
    bytes.iter().fold(0, |n, byte| n << 8 | u32::from(*byte))
}

fn little_endian(bytes: &[u8]) -> u32 {
    bytes
        .iter()
        .rev()
        .fold(0, |n, byte| n << 8 | u32::from(*byte))
}
