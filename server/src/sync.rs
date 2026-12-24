use std::collections::hash_map::Entry;
use std::collections::{BTreeMap, HashMap};

use axum::extract::State;
use axum::response::IntoResponse;
use axum::Json;
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use serde_json::Value;
use sqlx::QueryBuilder;
use time::OffsetDateTime;

use crate::access::require_uploads;
use crate::app::AppState;
use crate::auth::AuthUser;
use crate::error::AppError;
use crate::json::AppJson;
use crate::util::{clamp_timestamp, format_iso, is_newer, now, now_iso, parse_iso};

/// 19 backup tables του client — allowlist, βλ. API-CONTRACT.md §SQLite schema.
const ALLOWED_TABLES: &[&str] = &[
    "users",
    "exercises",
    "workouts",
    "sets",
    "personal_records",
    "skills",
    "skill_steps",
    "user_skill_progress",
    "user_skill_step_completions",
    "app_settings",
    "body_metrics",
    "programs",
    "program_days",
    "program_exercises",
    "activities",
    "goals",
    "custom_trackers",
    "custom_tracker_entries",
    "scheduled_sessions",
];

const MAX_PUSH_ROWS: usize = 5000;
const DEFAULT_PULL_LIMIT: i64 = 1000;
const MAX_PULL_LIMIT: i64 = 2000;

// Το μεγαλύτερο πραγματικό row είναι πολύ κάτω από 16 KB και ένας βαρύς λογαριασμός λίγα
// MB: τα όρια σταματούν όποιον γεμίζει τον δίσκο, όχι όποιον προπονείται.
const MAX_ROW_BYTES: usize = 64 * 1024;
const MAX_ACCOUNT_BYTES: i64 = 50 * 1024 * 1024;
/// Μια σελίδα κρατιέται ολόκληρη στη μνήμη ώσπου να φύγει.
const MAX_PULL_BYTES: usize = 2 * 1024 * 1024;
const ROWS_PER_INSERT: usize = 500;

#[derive(Deserialize)]
pub struct PushRequest {
    changes: Vec<PushChange>,
    /// Ο pull cursor της συσκευής τη στιγμή του push. Αν είναι πίσω από το
    /// gc_floor, το push ΔΕΝ εφαρμόζεται (reset_required) — αλλιώς ένα τοπικά
    /// edited ghost θα ανασταινόταν. `None` = παλιός client (δες push()).
    #[serde(default)]
    cursor: Option<i64>,
}

#[derive(Deserialize)]
pub struct PushChange {
    tbl: String,
    /// Κείμενο ώσπου να έρθει η σειρά του: 4 MB από μικρούς αριθμούς πιάνουν δεκαπλάσια
    /// μνήμη ως `Value`.
    rows: Vec<Box<RawValue>>,
}

#[derive(Serialize)]
pub struct PushResponse {
    cursor: i64,
    /// Η συσκευή είναι πίσω από το gc_floor· το push ΑΠΟΡΡΙΦΘΗΚΕ (τίποτα δεν
    /// γράφτηκε) και πρέπει πρώτα να κάνει destructive reset. Βλ. pull()·reset.
    reset_required: bool,
}

pub async fn push(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<PushRequest>,
) -> Result<impl IntoResponse, AppError> {
    require_uploads(&state, &auth.account_id).await?;

    let total_rows: usize = body.changes.iter().map(|c| c.rows.len()).sum();
    if total_rows > MAX_PUSH_ROWS {
        return Err(AppError::payload_too_large());
    }

    // Όλα ελέγχονται και ετοιμάζονται πριν κλειδώσει η βάση.
    let now = now();
    let mut rows = Vec::with_capacity(total_rows);
    for change in &body.changes {
        if !ALLOWED_TABLES.contains(&change.tbl.as_str()) {
            return Err(AppError::bad_request(
                "unknown_table",
                format!("Άγνωστος πίνακας: {}", change.tbl),
            ));
        }
        for row in &change.rows {
            rows.push(read_row(&change.tbl, row, &auth.account_id, now)?);
        }
    }

    // Push-side gc_floor guard. Ο client στέλνει τον pull cursor του· αν είναι
    // πίσω από το gc_floor (έχασε GC-αρισμένες διαγραφές) ΔΕΝ εφαρμόζουμε τίποτα
    // και απαντάμε reset_required. Χωρίς αυτό, ένα τοπικά edited ghost (row που
    // διαγράφηκε+GC-άρθηκε αλλού αλλά επιβιώνει στη συσκευή, updated_at μετά το
    // τελευταίο push) θα έφτανε εδώ με existing_payload == None και θα γραφόταν
    // ως ΝΕΑ γραμμή — resurrection — ΠΡΙΝ προλάβει το pull-side reset. Αφού το
    // push προηγείται του pull στον κύκλο, ο έλεγχος πρέπει να γίνεται κι εδώ.
    // Ο client, βλέποντας reset_required, κάνει destructive reset (pull από 0 +
    // purge ghosts) και ξαναστέλνει ΜΟΝΟ ό,τι είναι γνήσια νεότερο.
    //
    // Συμβατότητα: `cursor == None` = παλιός client (δεν στέλνει cursor) → κρατά
    // την προηγούμενη συμπεριφορά, το push εφαρμόζεται και η προστασία μένει στο
    // pull-side μόνο (ίδιο παράθυρο resurrection που υπήρχε ήδη — καμία οπισθοδρόμηση).
    // `cursor == 0` = φρέσκια συσκευή/fullResync → δεν φρενάρεται ποτέ (ίδια
    // συνθήκη με το pull: cursor > 0 && cursor < gc_floor).
    if let Some(cursor) = body.cursor {
        if cursor > 0 {
            let (gc_floor, last_seq): (i64, i64) =
                sqlx::query_as("SELECT gc_floor, last_seq FROM accounts WHERE id = ?")
                    .bind(&auth.account_id)
                    .fetch_one(&state.pool)
                    .await?;
            if cursor < gc_floor {
                return Ok(Json(PushResponse {
                    cursor: last_seq,
                    reset_required: true,
                }));
            }
        }
    }

    if total_rows == 0 {
        let last_seq: i64 = sqlx::query_scalar("SELECT last_seq FROM accounts WHERE id = ?")
            .bind(&auth.account_id)
            .fetch_one(&state.pool)
            .await?;
        return Ok(Json(PushResponse {
            cursor: last_seq,
            reset_required: false,
        }));
    }

    let rows = newest_of_each(rows);
    let keys: Vec<_> = rows.iter().map(|r| (r.tbl, &r.id, r.clamped)).collect();
    let keys =
        serde_json::to_string(&keys).map_err(|_| AppError::internal("Αποτυχία σειριοποίησης."))?;

    // IMMEDIATE: το write lock πιάνεται από την αρχή. Μια deferred transaction που
    // διαβάζει πρώτα και γράφει μετά παίρνει «database is locked» χωρίς αναμονή αν
    // έγραψε κάποιος άλλος στο ενδιάμεσο. Όσο κρατά, δεν γράφει κανένας άλλος
    // λογαριασμός: ένα ερώτημα για όλα τα rows, όχι ένα για το καθένα.
    let mut tx = state.pool.begin_with("BEGIN IMMEDIATE").await?;
    let stored: Vec<Stored> = sqlx::query_as(
        "SELECT g.row_id IS NOT NULL AS buried,
                s.row_id IS NOT NULL AS known,
                CAST(json_extract(s.payload, '$.updated_at') AS TEXT) AS updated_at,
                COALESCE(octet_length(s.payload), 0) AS bytes,
                CASE WHEN k.value ->> 2 THEN s.payload END AS payload
         FROM json_each(?2) k
         LEFT JOIN sync_rows s
                ON s.account_id = ?1 AND s.tbl = k.value ->> 0 AND s.row_id = k.value ->> 1
         LEFT JOIN gc_graveyard g
                ON g.account_id = ?1 AND g.tbl = k.value ->> 0 AND g.row_id = k.value ->> 1
         ORDER BY k.key",
    )
    .bind(&auth.account_id)
    .bind(&keys)
    .fetch_all(&mut *tx)
    .await?;

    let mut graveyard_hit = false;
    let mut new_rows = 0i64;
    let mut growth = 0i64;
    let mut winners = Vec::with_capacity(rows.len());
    for (row, stored) in rows.into_iter().zip(stored) {
        // Ένα οριστικά σβησμένο row δεν ξαναγυρίζει, ό,τι cursor κι αν έστειλε ο client.
        // Τα ids δεν ξαναχρησιμοποιούνται, άρα δεν χάνεται ποτέ κάτι καινούργιο.
        if stored.buried {
            graveyard_hit = true;
            continue;
        }
        if stored.known {
            let existing = stored.updated_at.as_deref().unwrap_or_default();
            // Συσκευή με ρολόι μπροστά ξαναστέλνει το ίδιο row, και κάθε φορά θα κέρδιζε.
            let resent = |payload| differ_only_in_time(&row.payload, payload);
            if !is_newer(&row.updated_at, existing) || stored.payload.as_deref().is_some_and(resent)
            {
                continue;
            }
        } else {
            new_rows += 1;
        }
        growth += row.payload.len() as i64 - stored.bytes;
        winners.push(row);
    }

    if new_rows > 0 || growth > 0 {
        let (count, bytes): (i64, i64) = sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(octet_length(payload)), 0)
             FROM sync_rows WHERE account_id = ?",
        )
        .bind(&auth.account_id)
        .fetch_one(&mut *tx)
        .await?;
        // Μια αλλαγή ή διαγραφή μεγαλώνει το row κατά λίγα bytes: περνά και από γεμάτο
        // λογαριασμό, που αλλιώς δεν θα μπορούσε ούτε να αδειάσει.
        let max_bytes = if new_rows > 0 {
            MAX_ACCOUNT_BYTES
        } else {
            MAX_ACCOUNT_BYTES + MAX_ACCOUNT_BYTES / 10
        };
        let too_many = new_rows > 0 && count + new_rows > state.max_rows_per_account;
        if too_many || bytes + growth > max_bytes {
            return Err(AppError::quota_exceeded());
        }
    }

    // Οι αριθμοί και τα rows στην ίδια συναλλαγή, αλλιώς ο cursor ενός pull μπορεί να
    // προσπεράσει ένα row που δεν έχει γραφτεί ακόμα.
    let written = winners.len() as i64;
    let written_at = format_iso(now);
    let cursor: i64 = sqlx::query_scalar(
        "UPDATE accounts SET last_seq = last_seq + ?, last_sync_at = ? WHERE id = ?
         RETURNING last_seq",
    )
    .bind(written)
    .bind(&written_at)
    .bind(&auth.account_id)
    .fetch_one(&mut *tx)
    .await?;
    let mut seq = cursor - written;
    for chunk in winners.chunks(ROWS_PER_INSERT) {
        let mut insert = QueryBuilder::new(
            "INSERT INTO sync_rows
                 (account_id, tbl, row_id, payload, seq, deleted, server_updated_at) ",
        );
        insert.push_values(chunk, |mut values, row| {
            seq += 1;
            values
                .push_bind(&auth.account_id)
                .push_bind(row.tbl)
                .push_bind(&row.id)
                .push_bind(&row.payload)
                .push_bind(seq)
                .push_bind(row.deleted)
                .push_bind(&written_at);
        });
        insert.push(
            " ON CONFLICT(account_id, tbl, row_id) DO UPDATE SET
                 payload = excluded.payload,
                 seq = excluded.seq,
                 deleted = excluded.deleted,
                 server_updated_at = excluded.server_updated_at",
        );
        insert.build().persistent(false).execute(&mut *tx).await?;
    }
    tx.commit().await?;

    // Παρατηρησιμότητα του write path (uuid, όχι PII): πόσα γράφτηκαν όντως vs
    // πόσα στάλθηκαν (η διαφορά = LWW losers), + πόσα νέα rows.
    tracing::debug!(
        account_id = %auth.account_id,
        received = total_rows,
        written,
        new_rows,
        cursor,
        graveyard_hit,
        "sync push committed"
    );

    Ok(Json(PushResponse {
        cursor,
        // Γνήσια rows γράφτηκαν κανονικά· αν έστω ένα graveyard id κόπηκε,
        // ζητάμε reset ώστε σύγχρονος client να καθαρίσει το τοπικό ghost.
        reset_required: graveyard_hit,
    }))
}

/// Ένα row όπως θα γραφτεί, αν κερδίσει το αποθηκευμένο.
struct Incoming<'a> {
    tbl: &'a str,
    id: String,
    sent_at: String,
    updated_at: String,
    /// Το ρολόι της συσκευής πήγαινε μπροστά και η ώρα κόπηκε στο τώρα.
    clamped: bool,
    deleted: bool,
    payload: String,
}

#[derive(sqlx::FromRow)]
struct Stored {
    buried: bool,
    known: bool,
    updated_at: Option<String>,
    bytes: i64,
    /// Μόνο για όσα έχουν `clamped`.
    payload: Option<String>,
}

fn read_row<'a>(
    tbl: &'a str,
    raw: &RawValue,
    account_id: &str,
    now: OffsetDateTime,
) -> Result<Incoming<'a>, AppError> {
    if raw.get().len() > MAX_ROW_BYTES {
        return Err(AppError::row_too_large(tbl));
    }
    let mut row: Value = serde_json::from_str(raw.get())
        .map_err(|_| AppError::bad_request("invalid_row", "Ένα row δεν διαβάζεται."))?;
    let text = |field: &str| row.get(field).and_then(Value::as_str);
    let id = text("id").map(str::to_owned).ok_or_else(|| {
        AppError::bad_request("invalid_row", "Κάθε row χρειάζεται string πεδίο id.")
    })?;
    if text("user_id") != Some(account_id) {
        return Err(AppError::bad_request(
            "wrong_user",
            "Το user_id του row δεν ταιριάζει με τον συνδεδεμένο λογαριασμό.",
        ));
    }
    let sent_at = text("updated_at").unwrap_or_default().to_owned();
    let deleted = row.get("deleted_at").is_some_and(|at| !at.is_null());
    let (updated_at, clamped) = clamp_timestamp(&sent_at, now);
    row["updated_at"] = Value::String(updated_at.clone());
    Ok(Incoming {
        tbl,
        id,
        sent_at,
        updated_at,
        clamped,
        deleted,
        payload: row.to_string(),
    })
}

/// Αν το ίδιο row ήρθε δύο φορές, μένει το νεότερο, με όποια σειρά κι αν στάλθηκαν.
fn newest_of_each(rows: Vec<Incoming<'_>>) -> Vec<Incoming<'_>> {
    let mut place = HashMap::with_capacity(rows.len());
    let mut newest: Vec<Incoming> = Vec::with_capacity(rows.len());
    for row in rows {
        match place.entry((row.tbl, row.id.clone())) {
            Entry::Vacant(free) => {
                free.insert(newest.len());
                newest.push(row);
            }
            Entry::Occupied(taken) => {
                let kept = &mut newest[*taken.get()];
                if is_newer(&row.sent_at, &kept.sent_at) {
                    *kept = row;
                }
            }
        }
    }
    newest
}

fn differ_only_in_time(one: &str, other: &str) -> bool {
    let content = |payload: &str| {
        let mut row: Value = serde_json::from_str(payload).ok()?;
        row.as_object_mut()?.remove("updated_at");
        Some(row)
    };
    content(one) == content(other)
}

/// Tombstone garbage-collection: σβήνει soft-deleted sync_rows (`deleted = 1`)
/// που έγιναν tombstone ΠΡΙΝ από `horizon_days` (κατά `server_updated_at`,
/// server-assigned wall clock). Επιστρέφει πόσα rows κόπηκαν.
///
/// ## Γιατί είναι ασφαλές για cursors/epoch
/// Το pull είναι `WHERE seq > cursor ORDER BY seq` — η αφαίρεση ΟΛΟΚΛΗΡΩΝ rows
/// (ποτέ renumber) απλώς αφήνει «κενά» στη σειρά των seq· ο cursor μένει
/// μονότονος, το `has_more` σωστό, το epoch αμετάβλητο.
///
/// ## Ο μοναδικός εναπομείνας κίνδυνος (γι' αυτό το horizon)
/// Client που είχε συγχρονίσει το row ΠΡΙΝ διαγραφεί, μετά έμεινε offline πέρα
/// από το horizon: αν κόψουμε το tombstone, δεν θα δει ποτέ τη διαγραφή (ghost
/// row). Ένα γενναιόδωρο horizon (default 90 μέρες) το κάνει πρακτικά αδύνατο —
/// γι' αυτό ο caller κάνει clamp σε ελάχιστο ασφαλές όριο.
///
/// ## Τι δεν κόβεται ποτέ
/// Τα έτοιμα σκαλιά των skills (`ss-…`). Κάθε νέα συσκευή τα φυτεύει μόνη της, άρα
/// χωρίς το tombstone ένα σκαλί που διέγραψε ο χρήστης θα ξαναγύριζε εκεί.
pub async fn prune_tombstones(
    pool: &sqlx::SqlitePool,
    horizon_days: i64,
) -> Result<u64, sqlx::Error> {
    let cutoff = crate::util::iso_days_ago(horizon_days);
    let now = crate::util::now_iso();
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;

    // ΠΡΙΝ το delete (όσο τα tombstones υπάρχουν ακόμα): ανέβασε το gc_floor κάθε
    // λογαριασμού στον μεγαλύτερο seq που πρόκειται να κοπεί. Έτσι μένει μόνιμο
    // ίχνος «μέχρι εδώ υπήρχαν διαγραφές που χάθηκαν» — ο pull το χρησιμοποιεί
    // για να ζητήσει reset από συσκευές πολύ πίσω (αλλιώς θα ανάσταιναν ghost).
    sqlx::query(
        "UPDATE accounts SET gc_floor = MAX(gc_floor, COALESCE(
             (SELECT MAX(seq) FROM sync_rows
                WHERE sync_rows.account_id = accounts.id
                  AND deleted = 1 AND server_updated_at < ?
                  AND row_id NOT LIKE 'ss-%'),
             gc_floor))",
    )
    .bind(&cutoff)
    .execute(&mut *tx)
    .await?;

    // ΠΡΙΝ το delete (ίδιο παράθυρο): κατέγραψε τα (account_id, tbl, row_id) που
    // πρόκειται να κοπούν στο gc_graveyard. Το gc_floor πιάνει μόνο clients με
    // έγκυρο cursor κάτω από το floor· ένας παλιός/cached client που δεν στέλνει
    // cursor το παρακάμπτει. Το graveyard κάνει τον anti-resurrection έλεγχο
    // ΑΝΕΞΑΡΤΗΤΟ από τον client — το push() απορρίπτει κάθε id που ζει εδώ.
    // ON CONFLICT DO NOTHING: idempotent αν το GC ξανατρέξει (gc_at κρατά το
    // πρώτο ίχνος· ο πίνακας είναι append-only by design).
    sqlx::query(
        "INSERT INTO gc_graveyard (account_id, tbl, row_id, gc_at)
         SELECT account_id, tbl, row_id, ? FROM sync_rows
            WHERE deleted = 1 AND server_updated_at < ? AND row_id NOT LIKE 'ss-%'
         ON CONFLICT(account_id, tbl, row_id) DO NOTHING",
    )
    .bind(&now)
    .bind(&cutoff)
    .execute(&mut *tx)
    .await?;

    let result = sqlx::query(
        "DELETE FROM sync_rows
            WHERE deleted = 1 AND server_updated_at < ? AND row_id NOT LIKE 'ss-%'",
    )
    .bind(&cutoff)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(result.rows_affected())
}

#[derive(Deserialize)]
pub struct PullRequest {
    cursor: i64,
    limit: Option<i64>,
}

#[derive(Serialize)]
pub struct PullChangeSet {
    tbl: String,
    rows: Vec<Box<RawValue>>,
}

#[derive(Serialize)]
pub struct PullResponse {
    changes: Vec<PullChangeSet>,
    cursor: i64,
    has_more: bool,
    epoch: String,
    /// Η συσκευή είναι πίσω από το gc_floor (έχασε διαγραφές που έγιναν GC) και
    /// πρέπει να ξανασυγχρονίσει από την αρχή αντί να σπρώξει παλιά κατάσταση.
    reset_required: bool,
}

#[derive(sqlx::FromRow)]
struct SyncRowRecord {
    tbl: String,
    payload: String,
    seq: i64,
}

pub async fn pull(
    State(state): State<AppState>,
    auth: AuthUser,
    AppJson(body): AppJson<PullRequest>,
) -> Result<impl IntoResponse, AppError> {
    if body.cursor < 0 {
        return Err(AppError::bad_request(
            "invalid_cursor",
            "Ο cursor δεν μπορεί να είναι αρνητικός.",
        ));
    }
    let limit = body
        .limit
        .unwrap_or(DEFAULT_PULL_LIMIT)
        .clamp(1, MAX_PULL_LIMIT);

    let mut tx = state.pool.begin().await?;

    // gc_floor: ο μεγαλύτερος seq του οποίου το tombstone έχει γίνει GC. Αν ο
    // cursor της συσκευής είναι κάτω από αυτό (και όχι 0 = φρέσκο pull), μπορεί
    // να έχασε διαγραφές που δεν στέλνονται πια — ζητάμε reset. cursor == 0
    // κατεβάζει ούτως ή άλλως ολόκληρο το ζωντανό σύνολο, άρα είναι ασφαλές.
    let (gc_floor, last_sync_at): (i64, Option<String>) =
        sqlx::query_as("SELECT gc_floor, last_sync_at FROM accounts WHERE id = ?")
            .bind(&auth.account_id)
            .fetch_one(&mut *tx)
            .await?;
    let reset_required = body.cursor > 0 && body.cursor < gc_floor;

    let mut grouped: BTreeMap<String, Vec<Box<RawValue>>> = BTreeMap::new();
    let mut new_cursor = body.cursor;
    let mut has_more = false;
    let mut count = 0;
    let mut bytes = 0;
    let mut rows = sqlx::query_as::<_, SyncRowRecord>(
        "SELECT tbl, payload, seq FROM sync_rows WHERE account_id = ? AND seq > ? ORDER BY seq",
    )
    .bind(&auth.account_id)
    .bind(body.cursor)
    .fetch(&mut *tx);
    while let Some(row) = rows.try_next().await? {
        bytes += row.payload.len();
        // Ένα row περνά πάντα, αλλιώς ο cursor δεν θα προχωρούσε ποτέ.
        if count == limit || (count > 0 && bytes > MAX_PULL_BYTES) {
            has_more = true;
            break;
        }
        count += 1;
        new_cursor = row.seq;
        let payload = RawValue::from_string(row.payload)
            .map_err(|_| AppError::internal("Κατεστραμμένο payload στη βάση."))?;
        grouped.entry(row.tbl).or_default().push(payload);
    }
    drop(rows);

    tx.commit().await?;

    // Το pull είναι ανάγνωση: γράφει το «τελευταίος συγχρονισμός» το πολύ μία φορά
    // το λεπτό, για να μην κλειδώνει τη βάση σε κάθε ανοιχτή καρτέλα.
    let is_recent = last_sync_at
        .as_deref()
        .and_then(parse_iso)
        .is_some_and(|at| now() - at < time::Duration::minutes(1));
    if !is_recent {
        sqlx::query("UPDATE accounts SET last_sync_at = ? WHERE id = ?")
            .bind(now_iso())
            .bind(&auth.account_id)
            .execute(&state.pool)
            .await?;
    }

    let changes: Vec<PullChangeSet> = grouped
        .into_iter()
        .map(|(tbl, rows)| PullChangeSet { tbl, rows })
        .collect();

    tracing::debug!(
        account_id = %auth.account_id,
        from_cursor = body.cursor,
        to_cursor = new_cursor,
        tables = changes.len(),
        has_more,
        "sync pull served"
    );

    Ok(Json(PullResponse {
        changes,
        cursor: new_cursor,
        has_more,
        epoch: state.epoch.clone(),
        reset_required,
    }))
}
