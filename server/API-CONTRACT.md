# Anabasis API — Συμβόλαιο v1

Self-hosted Rust/Axum service. Base path: `/api` (πίσω από το Cloudflare tunnel
στο ίδιο origin με το web app: `https://anabasis.axonos.dev/api`· τοπικά `http://localhost:8121/api`).
Πηγές αποφάσεων: research 2026-08-28 — bearer tokens όχι cookies (Tauri prod
cookie trap), όχι JWT (θέλουμε instant revocation), sync = row-level
last-write-wins. Ο `sync_seq` είναι server-assigned ΜΟΝΟ για το cursor ordering
του pull (δεν εμπιστευόμαστε client clock για σειρά). Η επίλυση συγκρούσεων
όμως συγκρίνει το client `updated_at` — με έναν **bounded forward-skew guard**:
ό,τι incoming `updated_at` είναι μπροστά από το ρολόι του server (η μία κοινή
αναφορά) κόβεται (clamp) στο server-now. Αυτό φράζει μόνο το ΜΕΛΛΟΝ· δύο
συσκευές με ρολόγια εντός ορίων εξακολουθούν να λύνονται με ωμή σύγκριση
`updated_at` — δεν είναι πλήρες HLC/vector-clock (δες §sync/push).

## Γενικά

- Auth: `Authorization: Bearer <token>` — opaque 256-bit random token (base64url).
  Στη βάση αποθηκεύεται ΜΟΝΟ το SHA-256 hash του.
- Όλα τα σώματα JSON. Σφάλματα: `{ "error": "<code>", "message": "<ανθρώπινο>" }`
  με σωστό HTTP status (400/401/402/403/409/423/429/500/502). Τα `code` είναι σταθερά:
  ο client τα μεταφράζει, το `message` είναι για logs και για άγνωστους κωδικούς.
- `402 plan_required`: ο λογαριασμός δεν έχει πρόσβαση (δες «Πρόσβαση»).
- Timestamps: ISO-8601 UTC strings (όπως ήδη στο IndexedDB schema).
- CORS allowlist: `https://anabasis.axonos.dev`, `tauri://localhost`,
  `http://tauri.localhost`, `http://localhost:5173`, `http://localhost:8120`.
  Allowed headers: `authorization, content-type`. Χωρίς credentials mode.

## SQLite schema (server)

```sql
accounts(
  id TEXT PK,                -- uuid v4· γίνεται και το user_id των τοπικών rows
  email TEXT UNIQUE NOT NULL,-- lowercase-normalized
  password_hash TEXT NOT NULL,   -- argon2id PHC string
  role TEXT NOT NULL DEFAULT 'user',  -- 'user' | 'admin'
  disabled INTEGER NOT NULL DEFAULT 0,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,         -- exponential lockout
  last_seq INTEGER NOT NULL DEFAULT 0,  -- per-account sync counter
  gc_floor INTEGER NOT NULL DEFAULT 0,  -- max seq με GC-αρισμένο tombstone (0006)
  created_at TEXT NOT NULL,
  last_sync_at TEXT,
  auth_provider TEXT,        -- 'password' | 'google' | 'email' (0003)
  password_set INTEGER NOT NULL DEFAULT 0, -- 0 = random unusable hash (0009)
  plan TEXT NOT NULL DEFAULT 'free',       -- 'free' | 'pro' (0010)
  plan_expires_at TEXT,      -- NULL για free· ISO expiry για pro
  plan_source TEXT,          -- 'admin' (και κωδικός δώρου) | 'stripe' | 'refund'
  email_verified_at TEXT,    -- πότε αποδείχθηκε το email (0018)· NULL = ποτέ
  stripe_customer_id TEXT    -- ένας πελάτης Stripe ανά λογαριασμό (0018)
)
sessions(
  session_id TEXT UNIQUE,    -- public id για list/revoke (0009)
  token_hash TEXT PK,        -- sha256(token), hex
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,  -- 90 μέρες· sliding: ανανεώνεται σε χρήση
  last_used_at TEXT,
  user_agent TEXT
)
sync_rows(
  account_id TEXT NOT NULL,
  tbl TEXT NOT NULL,         -- όνομα πίνακα του client (π.χ. 'workouts')
  row_id TEXT NOT NULL,      -- το uuid PK του row
  payload TEXT NOT NULL,     -- ολόκληρο το row ως JSON (όπως το στέλνει ο client)
  seq INTEGER NOT NULL,      -- per-account μονότονος αύξων — Ο cursor του sync
  deleted INTEGER NOT NULL DEFAULT 0,  -- καθρέφτης του payload.deleted_at != null
  server_updated_at TEXT NOT NULL,
  PRIMARY KEY (account_id, tbl, row_id)
)
CREATE INDEX idx_sync_rows_seq ON sync_rows(account_id, seq);

billing_events(              -- migrations 0011 + 0012· Stripe webhook idempotency
  event_id TEXT PK,          -- Stripe event id
  account_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'stripe',
  session_id TEXT,
  amount_total INTEGER,
  currency TEXT,
  days INTEGER NOT NULL,
  plan TEXT,                 -- 'monthly' | 'founding' | 'standard' | 'legacy' | 'refund' (0012)
  kind TEXT,                 -- 'subscription' | 'lifetime' | 'refund' (0012)
  subscription_id TEXT,      -- Stripe sub id για renewals (0012)
  payment_intent TEXT,       -- για refund lookup (0012)
  created_at TEXT NOT NULL
)
billing_subscriptions(       -- migration 0012· Stripe subscription → account
  subscription_id TEXT PK,
  account_id TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,  -- (0018)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)
email_codes(                 -- migration 0018· εξαψήφιοι κωδικοί σύνδεσης
  id TEXT PK, email TEXT, code_hash TEXT, attempts INTEGER,
  created_at TEXT, expires_at TEXT, consumed_at TEXT
)
oauth_exchanges(             -- migration 0018· από το Google στο session, μία χρήση
  code_hash TEXT PK, account_id TEXT, is_new INTEGER, expires_at TEXT
)

gc_graveyard(                -- migration 0007· anti-resurrection ίχνος
  account_id TEXT NOT NULL,  -- ιδιοκτήτης (ίδιο με sync_rows.account_id)
  tbl TEXT NOT NULL,         -- client table του σβησμένου row
  row_id TEXT NOT NULL,      -- το uuid του row που έγινε GC — ΟΧΙ payload
  gc_at TEXT NOT NULL,       -- πότε το κατέγραψε το GC (server wall clock)
  PRIMARY KEY (account_id, tbl, row_id)
)
```

### Πολιτική διατήρησης του gc_graveyard

- **Τι κρατά:** μόνο την ταυτότητα `(account_id, tbl, row_id)` κάθε row που
  διαγράφηκε και του οποίου το tombstone έγινε GC (`sync::prune_tombstones`),
  συν το `gc_at`. **Κανένα payload** — μόνο «αυτό το id πέθανε».
- **Γιατί υπάρχει:** το `gc_floor` φρενάρει μόνο clients που στέλνουν έγκυρο pull
  cursor κάτω από το floor. Παλιός/cached client που δεν στέλνει cursor (ή αγνοεί
  την απάντηση) το παρακάμπτει· το graveyard κάνει τον anti-resurrection έλεγχο
  **ανεξάρτητο από τον client** — το `push` απορρίπτει (χωρίς write) κάθε id που
  ζει εδώ (βλ. /api/sync/push).
- **Πότε σβήνονται οι γραμμές:** είναι **append-only όσο ζει ο λογαριασμός** — μια
  σβησμένη γραμμή δεν πρέπει ποτέ να «ξαναγεννηθεί», άρα το ίχνος πρέπει να
  επιβιώνει (γι' αυτό το 0007 δεν έχει `down` — δες docs/STAGED-BUILD.md). Η
  **μόνη** αφαίρεση είναι η **διαγραφή του ίδιου του λογαριασμού** (`delete_account`,
  ίδια transaction): τότε δεν υπάρχει πια client να προστατεύσουμε και η πολιτική
  GDPR απαιτεί να μη μείνει καμία γραμμή.
- **Μέγεθος:** μικρό (ids, όχι payload)· μεγαλώνει μόνο με πραγματικές GC-αρισμένες
  διαγραφές, όχι με ζωντανά rows.

Ο server ΔΕΝ καταλαβαίνει τα σχήματα των rows — γενικό replicated row store.
Μελλοντικές αλλαγές στο client schema δεν χρειάζονται server migration.
Επιτρεπτά `tbl`: τα 19 backup tables του client (allowlist — reject άγνωστα):
users, exercises, workouts, sets, personal_records, skills, skill_steps,
user_skill_progress, user_skill_step_completions, app_settings, body_metrics,
programs, program_days, program_exercises, activities, goals, custom_trackers,
custom_tracker_entries, scheduled_sessions.

### Έτοιμες ασκήσεις, σκάλες και δραστηριότητες

Κάθε συσκευή τις έχει από μόνη της, με σταθερά ids (`ex-…`, `sk-…`, `ss-…`,
`a0000000-…`), και τοπικά δεν ανήκουν σε κανέναν (`user_id: null`). Στο sync μπαίνει
μόνο ό,τι άλλαξε ο χρήστης σε αυτές, και τότε έχει το `user_id` του λογαριασμού όπως
κάθε άλλη γραμμή. Διαγράφονται μόνο τα σκαλιά (`ss-…`), και ο καθαρισμός δεν κόβει ποτέ
το tombstone τους: αλλιώς θα τα ξαναφύτευε η επόμενη νέα συσκευή.

## Πρόσβαση

Ο server αποφασίζει ποιος χρησιμοποιεί την εφαρμογή (`src/access.rs`)· ο client μόνο
το ζωγραφίζει. Κάθε απάντηση με λογαριασμό έχει `access: { allowed, level, until }`:

| `level` | Πότε |
|---|---|
| `open` | server χωρίς υποχρεωτική συνδρομή |
| `admin` | διαχειριστής |
| `lifetime` | Pro χωρίς λήξη |
| `pro` | Pro με λήξη· συνδρομή που ανανεώνεται έχει 3 μέρες περιθώριο ώσπου να πληρωθεί |
| `trial` | πρώτες `ANABASIS_TRIAL_DAYS` μέρες από την εγγραφή (default 14, `0` = καμία) |
| `expired` | τίποτα από τα παραπάνω: `allowed: false` |

- `ANABASIS_REQUIRE_PLAN` (`1`/`0`)· χωρίς τιμή, ενεργό όπου υπάρχουν πληρωμές.
- **Κλείνουν με 402 `plan_required`:** `sync/push` (3 μέρες μετά τη λήξη, για να ανέβει
  ό,τι γράφτηκε offline) και τα κοινωνικά `stats`, `friends`, `requests`, `leaderboard`,
  `search`, `user/{username}`.
- **Δεν κλείνουν ποτέ:** `sync/pull`, `/me`, όλα τα `/auth`, οι πληρωμές, το δικό του
  κοινωνικό προφίλ, αφαίρεση φίλου, αναφορά. Τα δεδομένα του ανήκουν στον χρήστη.

## Endpoints

### POST /api/auth/email/start
Body: `{ email, lang?: "en"|"el" }`. Στέλνει εξαψήφιο κωδικό· ίδια ροή για νέο και παλιό
λογαριασμό. 200 `{ ok, resend_in }` (δευτερόλεπτα ως τον επόμενο). Μέσα στο λεπτό δεν
στέλνει δεύτερο, απαντά όσα δευτερόλεπτα μένουν. 400 `invalid_email` /
`email_login_unavailable`, 429 `too_many_codes` (12 τη μέρα ανά διεύθυνση, 400 συνολικά),
502 `email_send_failed`.

### POST /api/auth/email/verify
Body: `{ email, code }`. 200 `{ token, account, is_new }`. 400 `wrong_code`, `expired_code`
(10 λεπτά, 5 προσπάθειες, μία χρήση), 403 `disabled`. Αν ο λογαριασμός υπήρχε με
αναπόδεικτο email, ο παλιός κωδικός και οι παλιές συνδέσεις του σβήνονται.

### GET /api/auth/oauth/providers
`{ google, email_code, password_signup }` — τι προσφέρει αυτός ο server.

### GET /api/auth/oauth/google/start → callback → POST /api/auth/oauth/exchange
Το callback γυρίζει πάντα στην εφαρμογή: `/login?google=done` μαζί με cookie μίας χρήσης
(2 λεπτά, `HttpOnly`), ή `/login?error=<code>` (`invalid_state`, `oauth_denied`,
`email_not_verified`, `oauth_provider_error`, `disabled`). Το `exchange` (ίδιο origin, χωρίς
body) δίνει `{ token, account, is_new }` ή 400 `invalid_state`. Το token δεν μπαίνει σε URL.

### POST /api/auth/signup
Body: `{ email, password }`. Μόνο όταν ο server δεν έχει ούτε email ούτε Google· αλλιώς
403 `signup_needs_email`. Password ≥ 8 chars. Αν το email == env `ANABASIS_ADMIN_EMAIL` →
role 'admin' (ισχύει σε κάθε τρόπο εγγραφής). 200 `{ token, account, is_new }`,
409 `email_taken`.

### POST /api/auth/login
Body: `{ email, password }`. 200 ίδιο σχήμα με signup.
401 `bad_credentials` (ίδιο μήνυμα για άγνωστο email/λάθος pass — no user enumeration).
423 `locked` όταν locked_until στο μέλλον (exponential: 2^n λεπτά μετά τα 5 failures).
403 `disabled`.

### POST /api/auth/logout  (auth)
Σβήνει το session row. 200 `{}`.

### POST /api/auth/delete_account  (auth)
Body: `{ confirm_email }`. Το email πρέπει να ταιριάζει με του session
(case-insensitive). Διαγράφει μόνιμα account, sessions, sync rows, το
gc_graveyard ίχνος του χρήστη, social profile/friendships και κωδικούς email σε μία
transaction (GDPR). Πρώτα ακυρώνει τη συνδρομή στο Stripe· αν δεν γίνει, 502
`billing_provider_error` και δεν σβήνεται τίποτα. Οι γραμμές πληρωμών μένουν ως
παραστατικά. 200 `{}` ή 400 `confirmation_mismatch`.

### GET /api/me  (auth)
200 `{ id, email, role, created_at, last_sync_at, auth_provider, password_set, plan, plan_expires_at, plan_source, plan_active, access, subscription, has_billing }` — το ίδιο
`account` που δίνουν όλες οι συνδέσεις. `subscription` = `{ status, cancel_at_period_end,
current_period_end }` ή `null`. `has_billing` = υπάρχει πελάτης Stripe, άρα και portal.

### POST /api/auth/change_password  (auth)
Body: `{ current_password, new_password }`. Ακυρώνει όλα τα ΑΛΛΑ sessions.
400 `password_not_set` αν ο λογαριασμός είναι passwordless — χρησιμοποίησε
`/set_password` πρώτα. 400 `wrong_password` για λάθος τωρινό κωδικό (όχι 401: το session
είναι ζωντανό).

### POST /api/auth/set_password  (auth)
Body: `{ new_password }`. Μόνο για λογαριασμούς χωρίς κωδικό (Google/email).
200 `{}`· 400 `password_already_set` αν υπάρχει ήδη κωδικός (τότε θέλει
`change_password` με τον τρέχοντα). Ακυρώνει τα άλλα sessions.

### POST /api/auth/password/reset/request  (public, no enumeration)
Body: `{ email, lang? }`. Πάντα 200 `{ ok: true }` όταν το SMTP είναι configured — ίδιο
response για υπαρκτό/ανύπαρκτο email. 60s throttle/account· token TTL 30′,
single-use, μόνο SHA-256 hash στη DB. Το email link είναι
`<public_url>/reset-password#reset=<token>` (fragment, όχι query/log).

### POST /api/auth/password/reset/consume  (public)
Body: `{ token, password }` (password ≥8, ≤1024). 200 `{ ok: true }`· 400
`invalid_reset` για ληγμένο/άκυρο/χρησιμοποιημένο token. Αλλάζει password hash,
`password_set=1`, **ακυρώνει όλα τα sessions** και ξεκλειδώνει τον λογαριασμό· δεν
εκδίδει session.

### POST /api/auth/redeem_code  (auth)
Body: `{ code }` (one-time comp code, `ANB-…`). Ατομική κατανάλωση κωδικού
(`uses < max_uses`), μετά δίνει Pro για `days` ή indefinite. 400 `invalid_code`
για άκυρο/χρησιμοποιημένο κωδικό, 409 `already_lifetime` (ο κωδικός δεν ξοδεύεται).
Επιστρέφει το `account`.

### GET /api/auth/sessions  (auth)
200 `[ { id, created_at, last_used_at, expires_at, user_agent, current } ]` —
μόνο ενεργά sessions, χωρίς token/hash. Το `current` δείχνει αυτό του bearer.

### POST /api/auth/sessions/:id/revoke  (auth)
Σβήνει ένα άλλο session του ίδιου account. 200 `{}`· 404 αν δεν ανήκει στον
χρήστη· 400 `current_session` για το τρέχον (χρησιμοποίησε `/logout`).

### POST /api/auth/logout_others  (auth)
Σβήνει όλα τα sessions του account **εκτός** από αυτό του token. 200
`{ revoked: <n> }`.

### Social  (auth, 60 req/min/IP)
- `GET /api/social/me` → `{ username, display_name, avatar_url, share_profile, friends_count, incoming_count, outgoing_count, has_stats }`. Το `avatar_url` είναι opaque `/api/social/avatar/<token>` — ποτέ data URL.
- `GET /api/social/avatar/<token>` (anonymous, 300/min/IP) → raster image (`image/webp|jpeg|png`) με `public, max-age=3600`· το παλιό token γίνεται 404 στο remove. Το token αλλάζει σε κάθε upload/remove και δεν προκύπτει από username.
- `POST /api/social/profile` body `{ username?, display_name?, avatar_url?, share_profile? }` — `username: ""` και `avatar_url: ""` τα καθαρίζουν· 409 `username_taken`· 400 `invalid_username` / `invalid_avatar` (data URL εικόνας ≤120KB input· η απάντηση περιέχει μόνο opaque avatar URL). Αποθηκεύονται όλα ή τίποτα, και μια εικόνα που δεν είναι webp/jpeg/png απορρίπτεται.
- `POST /api/social/report` body `{ username, reason, note? }` — manual moderation report. `reason` ∈ `spam|harassment|nudity|impersonation|other`· `note` ≤500 chars. 400 `invalid_username` / `invalid_reason` / `invalid_note`. Άγνωστος, disabled ή self target → uniform 404 (ίδιο με ανύπαρκτο). Μία ανοιχτή αναφορά per reporter/target (idempotent duplicate) → 200 `{ ok: true }`. **Δεν υπάρχει automated moderation** — η αναφορά απλώς μπαίνει στην ουρά για άνθρωπο admin.
- `POST /api/social/stats` — aggregate snapshot (level/xp/tier/altitude/badges/streaks), ποτέ raw workouts/body.
- `GET /api/social/friends` · `GET|POST /api/social/requests` · `POST /api/social/requests/{id}/accept` · `POST /api/social/friends/{id}/remove` (decline/cancel/unfriend).
- `GET /api/social/search?q=` (auth) — min 2 chars, max 40, μόνο `share_profile=1 AND disabled=0`, εκτός εαυτού, `LIMIT 8`· επιστρέφει aggregate + `friendship: "friend"|"in"|"out"|null`.
- `GET /api/social/user/{username}` (auth) — self/friend exception· `GET /api/social/public/user/{username}` (anonymous) — μόνο `share_profile=1`, uniform 404.
- `GET /api/social/leaderboard?scope=friends|global&period=all|week` — aggregate μόνο· το `week` δέχεται client-computed `week_xp`, server clamp 0..total + freshness.

### POST /api/sync/push  (auth)
Body: `{ changes: [ { tbl, rows: [ <row JSON> ] } ], cursor?: <i64> }`
Κάθε row ΠΡΕΠΕΙ να έχει `id` (uuid) και `user_id` == account id (ο server
το επιβάλλει — 400 `wrong_user` αλλιώς). Σε ΜΙΑ transaction: για κάθε row
σύγκρινε το incoming `updated_at` με το αποθηκευμένο — **last-WRITE-wins, ΟΧΙ
last-push/σειρά άφιξης**: νεότερο `updated_at` κερδίζει, ισοπαλία/παλαιότερο
αγνοείται (stale push, δεν καταναλώνει seq). Πριν τη σύγκριση, incoming
`updated_at` μπροστά από το server-now κόβεται (bounded forward-skew clamp) ΚΑΙ
στη σύγκριση ΚΑΙ στο αποθηκευμένο payload, ώστε ένα μελλοντικό-dated row να μη
«κλειδώνει» τη νίκη για πάντα. Ο νικητής: bump `accounts.last_seq`, upsert στο
sync_rows με νέο seq, `deleted` από το `payload.deleted_at`. Όριο: 5000
rows/request (413). 200: `{ cursor: <νέο max seq>, reset_required: bool }`.

**gc_floor guard στο push** (αντιστοιχεί στο pull guard): το `cursor` είναι ο
pull cursor της συσκευής. Αν `cursor > 0 && cursor < gc_floor`, ο server
**ΔΕΝ εφαρμόζει τίποτα** και απαντά `{ cursor: <τρέχον last_seq>, reset_required:
true }`. Χωρίς αυτό, επειδή ο client σπρώχνει ΠΡΙΝ τραβήξει, μια συσκευή πίσω από
το floor θα ανάσταινε GC-αρισμένο row (το `updated_at > last_push` edit φτάνει με
`existing_payload == None` και γράφεται ως νέα γραμμή) πριν προλάβει το pull-side
reset. Ο client, βλέποντας `reset_required`, κάνει destructive resync (pull από 0
+ purge ghosts) και ξαναστέλνει μόνο γνήσια νεότερα, με φρέσκο cursor πάνω από το
floor. **Συμβατότητα:** `cursor` απόν (παλιός client) ⇒ ο guard παρακάμπτεται και
το push εφαρμόζεται όπως πριν (η προστασία μένει pull-side μόνο — ίδιο προϋπάρχον
παράθυρο, καμία οπισθοδρόμηση)· `cursor == 0` (φρέσκια συσκευή/fullResync) δεν
φρενάρεται ποτέ.

### POST /api/sync/pull  (auth)
Body: `{ cursor: <i64, 0 για φρέσκια συσκευή>, limit?: <=2000 default 1000 }`
200: `{ changes: [ { tbl, rows: [...] } ], cursor: <max seq returned>, has_more: bool }`
Rows με `seq > cursor` ORDER BY seq, LIMIT· μέσα σε μία read transaction.
Tombstones (deleted=1) επιστρέφονται κανονικά — ο client κάνει bulkPut το
payload (που ήδη κουβαλά deleted_at).

### Admin (auth + role=admin, αλλιώς 403)
- GET  /api/admin/users → `[ { id, email, role, disabled, created_at, last_sync_at, row_count, sessions, auth_provider, password_set, plan, plan_expires_at, plan_source, plan_active, access } ]`. Το `access` είναι ίδιο με του `/me`.
- POST /api/admin/users/:id/disable  body `{ disabled: bool }` — disable σκοτώνει τα sessions του και ακυρώνει τη συνδρομή του.
  400 `self_disable` (δεν απενεργοποιείς τον εαυτό σου) / `last_admin` (δεν αδειάζει ποτέ η λίστα admins) — μόνο στο `disabled: true`.
- POST /api/admin/users/:id/reset_password body `{}` → 200 `{ temp_password }` (τυχαίο, ο χρήστης το αλλάζει μετά)
- POST /api/admin/users/:id/plan body `{ plan: "free"|"pro", days?: 1..3650, indefinite?: boolean }` → 200
  `{ plan, plan_expires_at, plan_active }`. Χειροκίνητη παροχή/ανάκληση Pro
  (δώρα/support)· 409 `already_lifetime` για μέρες πάνω σε «για πάντα»· το `pro` επεκτείνεται από την τρέχουσα λήξη αν είναι ενεργή· `indefinite` δίνει Pro χωρίς expiry και revoke γίνεται με `{ plan: "free" }`.
- POST /api/admin/comp_codes body `{ days?: 1..3650, indefinite?: boolean }` → 200 `{ id, code, code_prefix, days, indefinite, max_uses:1 }`. Το πλήρες `code` εμφανίζεται **μία φορά**· η DB κρατά μόνο SHA-256. Admin-only.
- GET  /api/admin/reports?status=open|reviewed|dismissed|all → `[ { id, reporter_id, reporter_username, target_account_id, target_username, reason, note, status, created_at, reviewed_at, reviewer_id } ]`. Χωρίς φίλτρο: πρόσφατα με τα `open` πρώτα (max 200). 400 `invalid_status`.
- POST /api/admin/reports/:id/review body `{ status?: "reviewed"|"dismissed" }` (default `reviewed`) → 200 `{ ok: true }`. Γράφει `reviewed_at` + `reviewer_id`. Idempotent (ξανα-σήμανση OK). Άγνωστο id → 404 `not_found`. 400 `invalid_status`. Δεν υπάρχει automation — καταγράφει ότι άνθρωπος admin κοίταξε την αναφορά.
- GET  /api/admin/stats → `{ accounts, active_accounts, disabled_accounts, admins, pro_accounts, sessions, rows, db_size_bytes, uptime_seconds }`

### Billing  (Stripe monthly + lifetime)
Dormant χωρίς `ANABASIS_STRIPE_SECRET_KEY` + `ANABASIS_STRIPE_WEBHOOK_SECRET`
και τουλάχιστον ένα price. Καμία χρέωση δεν γίνεται χωρίς αυτά.
Price env (ένα ή περισσότερα):
- `ANABASIS_STRIPE_PRICE_MONTHLY` — €10.99/month subscription (fallback:
  `ANABASIS_STRIPE_PRICE_ID`, legacy 60-day one-time).
- `ANABASIS_STRIPE_PRICE_FOUNDING` — €49.99 lifetime, πρώτοι 250.
- `ANABASIS_STRIPE_PRICE_STANDARD` — €99.99 lifetime.
Προαιρετικά: `ANABASIS_PUBLIC_URL` (default `https://anabasis.axonos.dev`),
`ANABASIS_STRIPE_LABEL_*`, `ANABASIS_STRIPE_AMOUNT_*`,
`ANABASIS_STRIPE_FOUNDING_LIMIT` (default 250), legacy
`ANABASIS_STRIPE_PRICE_LABEL` / `ANABASIS_STRIPE_DAYS` (default 60).
- `ANABASIS_STRIPE_MANAGED_PAYMENTS=1` — το Stripe ως έμπορος (αποδίδει εκείνο τον ΦΠΑ).
  Θέλει πρώτα ενεργοποίηση στο Dashboard.

Τα αιτήματα προς το Stripe δηλώνουν `Stripe-Version: 2025-03-31.basil`· τα webhooks
διαβάζονται και στην παλιά και στη νέα μορφή.
- GET  /api/billing/config → public, no secrets:
  `{ enabled, price_label, days, founding_limit, trial_days, plans: [{ id, kind,
  price_label, amount, currency, days, available, remaining }] }`. `remaining` υπάρχει
  μόνο στο founding· `available=false` όταν εξαντλήθηκε.
- POST /api/billing/checkout (auth) body `{ plan?: "monthly"|"founding"|"standard" }`
  (default `monthly`) → `{ url }` Stripe Checkout. Η πρώτη χρέωση της συνδρομής γίνεται
  όταν τελειώσει η δοκιμή ή το δώρο που τρέχει (αν μένουν πάνω από 49 ώρες). 503
  `billing_not_configured`, 400 `unknown_plan`, 409 `subscription_exists` (→ portal),
  `already_lifetime` ή `founding_sold_out`.
- POST /api/billing/portal (auth) → `{ url }` Stripe Billing Portal, και για όσους
  αγόρασαν για πάντα (αποδείξεις). 409 `no_billing_account` χωρίς καμία πληρωμή.
- POST /api/billing/webhook — υπογραφή πάνω στο RAW body, αλλιώς 400
  `invalid_signature`. Αν κάτι αποτύχει απαντά 5xx και το Stripe ξαναστέλνει. Events
  που πρέπει να είναι ενεργά στο Dashboard:
  - `checkout.session.completed`, `checkout.session.async_payment_succeeded` — αγορά. Η
    αγορά για πάντα ακυρώνει τη συνδρομή.
  - `invoice.paid`, `customer.subscription.created|updated|deleted|paused|resumed` — η
    κατάσταση διαβάζεται κάθε φορά από το Stripe, άρα η σειρά άφιξης δεν μετρά. Χρόνο
    προσθέτει μόνο πληρωμένη περίοδος (ή δοκιμή του Stripe).
  - `charge.refunded` (πλήρης), `charge.dispute.closed` (χαμένη) — σταματούν τη συνδρομή
    και την πρόσβαση, εκτός αν υπάρχει νεότερη πληρωμή.

### Υπαναχώρηση  (Ν. 2251/1994, άρθρο 3ζα)
- POST /api/billing/withdrawal (χωρίς auth) body `{ name, email, plan: "monthly"|"lifetime",
  lang?: "en"|"el" }` → `{ id: "W-XXXXXXXX", name, email, plan, created_at, emailed }`. Στέλνει
  αμέσως βεβαίωση στον καταναλωτή και ειδοποίηση στον admin. Η δήλωση μένει και όταν το email
  δεν φύγει (`emailed: false`). Ίδια ανοιχτή δήλωση ξανά → η ίδια εγγραφή. Έως 3 βεβαιώσεις τη
  μέρα ανά διεύθυνση, 100 συνολικά. 400 `invalid_name` (κενό ή πάνω από 100 χαρακτήρες),
  `invalid_email`.
- GET  /api/admin/withdrawals (admin) → `[{ id, name, email, plan, created_at, done_at,
  last_payment_at }]`, οι ανοιχτές πρώτες.
- POST /api/admin/withdrawals/:id/done (admin) → `{ ok: true }`. Μόνο σημειώνει ότι έγινε· η
  επιστροφή των χρημάτων γίνεται στο Stripe, και το `charge.refunded` κλείνει την πρόσβαση.

### GET /api/health
200 `{ ok: true, version, epoch }` — χωρίς auth, για monitoring. 503 `ok: false` όταν δεν
απαντά η βάση.

## Rate limiting

tower_governor ανά `CF-Connecting-IP` (IPv6: ανά /64· fallback η IP της σύνδεσης).
429 `rate_limited` με `Retry-After`. Burst και μετά ένα κάθε:

| Τι | Burst | Ρυθμός |
|---|---|---|
| `/api/auth/*` | 30 | 2 s |
| `email/start`, `password/reset/request`, `billing/withdrawal` | 8 | 10 λεπτά |
| `claim_admin` | 5 | 12 λεπτά |
| `/api/me`, `/api/sync/*` | 120 | 0,5 s |
| `/api/social/*`, `/api/admin/*` | 60 | 1 s |
| avatars | 300 | 1 s |
| `/api/billing/*` | 30 | 2 s |
| `billing/webhook` | 300 | 0,1 s |

Το `CF-Connecting-IP` γίνεται trusted μόνο σε loopback bind· σε άλλο bind απαιτεί ρητό
`ANABASIS_TRUST_CF_IP=1` (μόνο πίσω από trusted proxy). Συν το persistent failed-login
lockout στο accounts (πιο πάνω).

## Client-side συμβόλαιο (frontend)

- Token σε `localStorage['anabasis.auth']` = `{ token, account }` — app-level,
  όχι ανά προφίλ.
- **Binding κατά το login/signup**: το τρέχον τοπικό profile γίνεται ο
  λογαριασμός — `migrateProfileUserId(localUserId, account.id)` (transaction
  και στους 15 πίνακες + users.id + session pointer), εκτός αν ήδη ==.
  Μετά: full push (όλα τα rows του user_id), μετά pull από cursor 0.
- Sync cursors σε `localStorage['anabasis.sync']` = `{ pullCursor, lastPushAt, lastSyncAt }`.
- Push επιλογή: rows με `updated_at > lastPushAt - 5min` (client clock ΜΟΝΟ
  τοπικά — idempotent upserts, τα διπλοστάλματα είναι ακίνδυνα). Το push στέλνει
  και τον τρέχοντα `pullCursor` (gc_floor guard — βλ. /api/sync/push)· σε
  `reset_required` ο client κάνει destructive resync αντί για κανονικό pull.
- Auto-sync: στο boot, κάθε 5 λεπτά, και 15s debounce μετά από γράψιμο·
  σιωπηλά offline-tolerant (καμία ειδοποίηση σε αποτυχία δικτύου, μόνο ένδειξη
  "τελευταίο sync" στις Ρυθμίσεις).

## Deployment

- Binary: `server/target/release/anabasis-api`, port 8121 (env `ANABASIS_API_PORT`).
- DB: `~/.local/share/anabasis-server/anabasis.db` (env `ANABASIS_DB_PATH`) — WAL mode.
- Env: `ANABASIS_ADMIN_EMAIL` (πρώτη εγγραφή με αυτό το email = admin).
- Email: `ANABASIS_SMTP_*` ή τα κοινά `SMTP_*`. Το όνομα αποστολέα είναι πάντα «Anabasis»·
  άλλη διεύθυνση με `ANABASIS_SMTP_FROM`.
- Rollback: παλιότερος binary αρνείται βάση με άγνωστο migration. Πριν τον γυρίσεις πίσω
  από το 0018, με σταματημένο server: `sqlite3 anabasis.db < server/rollback/0018_access.sql`.
- systemd user unit `anabasis-api.service` + Cloudflare tunnel ingress:
  `anabasis.axonos.dev` path `/api/*` → `http://localhost:8121` ΠΡΙΝ το
  υπάρχον rule του :8120.
