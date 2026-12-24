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
  με σωστό HTTP status (400/401/402/403/409/413/423/429/500/502/507). Τα `code` είναι σταθερά:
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
  last_seq INTEGER NOT NULL DEFAULT 0,  -- per-account sync counter
  gc_floor INTEGER NOT NULL DEFAULT 0,  -- max seq με GC-αρισμένο tombstone (0006)
  created_at TEXT NOT NULL,
  last_sync_at TEXT,
  auth_provider TEXT,        -- 'password' | 'google' | 'email' (0003)
  password_set INTEGER NOT NULL DEFAULT 0, -- 0 = random unusable hash (0009)
  plan TEXT NOT NULL DEFAULT 'free',       -- τι πληρώθηκε: 'free' | 'pro' (0010)
  plan_expires_at TEXT,      -- ως πότε είναι πληρωμένο· NULL με 'pro' = για πάντα
  plan_source TEXT,          -- 'stripe' ή NULL
  gift_open INTEGER NOT NULL DEFAULT 0,    -- τι χαρίστηκε, χωριστά (0021): χωρίς λήξη
  gift_until TEXT,                         --   ή ως τότε
  trial_from TEXT,           -- αρχή της δοκιμής, αν ο ίδιος είχε ξανάρθει (0021)
  google_sub TEXT UNIQUE,    -- ο λογαριασμός Google, και μετά από αλλαγή email (0021)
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
  plan TEXT,                 -- 'monthly' | 'yearly' | 'founding' | 'standard' | 'refund' (0012)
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
  plan TEXT NOT NULL DEFAULT 'monthly',             -- 'monthly' | 'yearly' (0019)
  paid_through TEXT,                                -- ως πότε είναι πληρωμένη (0021)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)
email_codes(                 -- migration 0018· εξαψήφιοι κωδικοί σύνδεσης
  id TEXT PK, email TEXT, code_hash TEXT, attempts INTEGER,
  created_at TEXT, expires_at TEXT, consumed_at TEXT,
  account_id TEXT,           -- (0019) όποιος ζητήθηκε από συνδεδεμένο δεν συνδέει κανέναν
  purpose TEXT,              -- (0021) 'sign_in' | 'new_email' | 'confirm'
  network TEXT, provider TEXT -- (0021) από πού ζητήθηκε, για τα όρια
)
stripe_events(event_id PK, handled_at)               -- (0021) ό,τι χειριστήκαμε ήδη
refunded_payments(payment_intent PK, refunded_at)    -- (0021) και όσες ήρθαν πριν από την αγορά
trial_starts(email_key PK, started_at, forget_after) -- (0021) αποτύπωμα email, όχι το email
login_failures(who, network, failures, last_at, locked_until)  -- (0021)
sent_mail(kind, recipient, created_at)               -- (0021) τα email της τελευταίας μέρας
friendships(requester_id, addressee_id, status 'pending'|'accepted', …)  -- migration 0004
blocks(blocker_id, blocked_id, created_at, username, display_name)      -- migrations 0019, 0022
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
το ζωγραφίζει. Κάθε απάντηση με λογαριασμό έχει `access: { allowed, level, until, gift }`
(`gift` = τη χάρισε ο διαχειριστής):

| `level` | Πότε |
|---|---|
| `open` | server χωρίς υποχρεωτική συνδρομή, ή πριν ανοίξουν οι συνδρομές |
| `admin` | διαχειριστής |
| `lifetime` | Pro χωρίς λήξη |
| `pro` | Pro με λήξη· συνδρομή που ανανεώνεται έχει 3 μέρες περιθώριο ώσπου να πληρωθεί |
| `trial` | πρώτες `ANABASIS_TRIAL_DAYS` μέρες από την εγγραφή (default 14, `0` = καμία) |
| `expired` | τίποτα από τα παραπάνω: `allowed: false` |

- `ANABASIS_REQUIRE_PLAN` (`1`/`0`)· χωρίς τιμή, ενεργό όπου υπάρχουν πληρωμές.
- `ANABASIS_PLANS_FROM=2027-02-01` — πότε ανοίγουν οι συνδρομές. Ως τότε όλοι
  χρησιμοποιούν την εφαρμογή και δεν πουλιέται τίποτα· εκείνη τη μέρα αρχίζει η δοκιμή
  και για όσους έχουν ήδη λογαριασμό. `later` = δεν έχει οριστεί ακόμα, `always` = ανοιχτές.
  Όπου απαιτείται συνδρομή, χωρίς μία από τις τρεις τιμές ο server **δεν ξεκινά**.
- **Μία δοκιμή ανά άνθρωπο.** Το ίδιο email, το `+κάτι` του και, στο Gmail, οι τελείες του
  συνεχίζουν την πρώτη δοκιμή, και μετά από διαγραφή. Μένει μόνο ένα αποτύπωμα (HMAC) του
  email, και σβήνεται έναν χρόνο μετά τη διαγραφή.
- Το πληρωμένο και το χαρισμένο κρατιούνται χωριστά και ισχύει το μεγαλύτερο. Επιστροφή
  χρημάτων αφαιρεί μόνο ό,τι είχε πληρωθεί, το τέλος ενός δώρου μόνο το δώρο.
- Τρεις μέρες πριν τελειώσει η δοκιμή φεύγει ένα email σε όποιον δεν έχει πακέτο.
- **Κλείνουν με 402 `plan_required`:** `sync/push` (3 μέρες μετά τη λήξη, για να ανέβει
  ό,τι γράφτηκε offline) και, από τα κοινωνικά, `stats`, `friends`, `requests`,
  `invite`, `search`, `user/{username}`.
- **Δεν κλείνουν ποτέ:** `sync/pull`, `/me`, όλα τα `/auth`, οι πληρωμές, το δικό του
  προφίλ, αφαίρεση φίλου, αποκλεισμός, αναφορά. Τα δεδομένα του ανήκουν στον χρήστη.

## Endpoints

### POST /api/auth/email/start
Body: `{ email, lang?: "en"|"el" }`. Στέλνει εξαψήφιο κωδικό· ίδια ροή για νέο και παλιό
λογαριασμό. 200 `{ request_id, resend_in }`: το `request_id` συνοδεύει τον κωδικό στον έλεγχο,
και `resend_in` είναι τα δευτερόλεπτα ως τον επόμενο. Μέσα στο λεπτό δεν στέλνει δεύτερο,
ακόμα κι αν τα αιτήματα έρθουν μαζί. 400 `invalid_email` / `email_login_unavailable`,
429 `too_many_codes`, 502 `email_send_failed`.

Όρια κωδικών: 12 τη μέρα ανά διεύθυνση και δίκτυο, 30 ανά διεύθυνση, 40 την ώρα ανά πάροχο
IPv6 (/48). Όλα τα email μαζί έχουν όριο 480 τη μέρα (ο πάροχος δέχεται 500): ως 250 πάνε σε
διευθύνσεις χωρίς λογαριασμό, και από τα 400 και μετά φεύγουν μόνο ειδοποιήσεις ασφαλείας.

### POST /api/auth/email/verify
Body: `{ email, code, request_id }`. 200 `{ token, account, is_new }`. 400 `wrong_code`,
`expired_code` (10 λεπτά, 5 προσπάθειες, μία χρήση, ή άλλο `request_id`), 403 `disabled`. Αν ο
λογαριασμός υπήρχε με αναπόδεικτο email, ο παλιός κωδικός και οι παλιές συνδέσεις του σβήνονται.

### POST /api/auth/confirm/start  (auth)
Χωρίς body. Κωδικός στο email του λογαριασμού → `{ request_id, resend_in }`. Δεν συνδέει
κανέναν· είναι για το `proof` παρακάτω.

### Απόδειξη (`proof`)
Ό,τι δεν γυρίζει πίσω θέλει τον κάτοχο, όχι όποιον βρήκε ανοιχτή τη συσκευή του. Το `proof`
είναι `{ password }` ή `{ code, request_id }` από το `confirm/start`. 400 `proof_required`,
`wrong_password`, `wrong_code`, `expired_code`· 423 `locked` μετά από 5 λάθος κωδικούς
πρόσβασης, μόνο σε αυτή τη σύνδεση.

### GET /api/auth/oauth/providers
`{ google, email_code, password_signup }` — τι προσφέρει αυτός ο server.

### GET /api/auth/oauth/google/start → callback → POST /api/auth/oauth/exchange
Το callback γυρίζει πάντα στην εφαρμογή: `/login?google=done` μαζί με cookie μίας χρήσης
(2 λεπτά, `HttpOnly`), ή `/login?error=<code>` (`invalid_state`, `oauth_denied`,
`email_not_verified`, `oauth_provider_error`, `disabled`). Το `exchange` (ίδιο origin, χωρίς
body) δίνει `{ token, account, is_new }` ή 400 `invalid_state`. Το token δεν μπαίνει σε URL.

### POST /api/auth/signup
Body: `{ email, password }`. Μόνο με `ANABASIS_PASSWORD_SIGNUP=1` και όταν ο server δεν έχει ούτε
email ούτε Google· αλλιώς 403 `signup_needs_email`. Password ≥ 8 chars. Αν το email == env
`ANABASIS_ADMIN_EMAIL` → role 'admin' (ισχύει σε κάθε τρόπο εγγραφής). 200 `{ token, account,
is_new }`, 409 `email_taken`.

### POST /api/auth/login
Body: `{ email, password }`. 200 ίδιο σχήμα με signup.
401 `bad_credentials` (ίδιο μήνυμα για άγνωστο email/λάθος pass — no user enumeration).
423 `locked` μετά από 5 λάθη, ανά email **και δίκτυο**: 1 λεπτό, μετά 2, 4, ως μία ώρα. Απαντά
ίδια σε σωστό, λάθος και άγνωστο. Πάνω από 50 λάθη τη μέρα από όλα τα δίκτυα μαζί, μπαίνει
κανείς μόνο με κωδικό στο email ή Google. 403 `disabled`.

### POST /api/auth/logout  (auth)
Σβήνει το session row. 200 `{}`.

### POST /api/auth/delete_account  (auth)
Body: `{ confirm_email, proof }`. Το email πρέπει να ταιριάζει με του session
(case-insensitive). Διαγράφει μόνιμα account, sessions, sync rows, το
gc_graveyard ίχνος του χρήστη, social profile/friendships και κωδικούς email σε μία
transaction (GDPR). Πρώτα ακυρώνει τη συνδρομή στο Stripe· αν δεν γίνει, 502
`billing_provider_error` και δεν σβήνεται τίποτα. Οι γραμμές πληρωμών μένουν ως
παραστατικά. 200 `{}` ή 400 `confirmation_mismatch`.

### GET /api/me  (auth)
200 `{ id, email, username, display_name, avatar_url, friend_requests, role, created_at,
last_sync_at, auth_provider, password_set, plan, plan_expires_at, plan_source, plan_active,
access, subscription, has_billing, discount, agreed_at, server_time }` — το ίδιο `account` που δίνουν όλες οι
συνδέσεις. `server_time`: από εκεί μετρά μια συσκευή χωρίς δίκτυο, όχι από το ρολόι της.
`subscription` = `{ plan: "monthly"|"yearly", status, cancel_at_period_end,
current_period_end }` ή `null`. `has_billing` = υπάρχει πελάτης Stripe, άρα και portal.
Με `Accept-Language: el` ή `en` κρατά τη γλώσσα της εφαρμογής για τα email.

### POST /api/auth/email/change/start  (auth)
Body: `{ email, proof, lang? }` → `{ request_id, resend_in }`. Στέλνει κωδικό στη νέα διεύθυνση,
με τα όρια του `email/start`. Δεν λέει αν η διεύθυνση έχει ήδη λογαριασμό.

### POST /api/auth/email/change/verify  (auth)
Body: `{ email, code, request_id }` → το `account` με το νέο email. Ειδοποιεί την παλιά
διεύθυνση, και κλείνει τις άλλες συνδέσεις και κάθε σύνδεσμο που είχε σταλεί εκεί.
400 `wrong_code` / `expired_code`, 409 `email_taken`.

### POST /api/auth/change_password  (auth)
Body: `{ current_password, new_password }`. Ακυρώνει όλα τα ΑΛΛΑ sessions.
Κάθε νέος κωδικός ανακοινώνεται με email. 400 `password_not_set` αν ο λογαριασμός είναι passwordless — χρησιμοποίησε
`/set_password` πρώτα. 400 `wrong_password` για λάθος τωρινό κωδικό (όχι 401: το session
είναι ζωντανό).

### POST /api/auth/set_password  (auth)
Body: `{ new_password, proof }`. Μόνο για λογαριασμούς χωρίς κωδικό (Google/email).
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

### POST /api/auth/agree  (auth)
Body: `{ terms: "YYYY-MM-DD" }`, η ημερομηνία των Όρων που είδε. Κρατά πότε δήλωσε ότι είναι 16 και
πάνω και τους δέχτηκε. Επιστρέφει το `account`. Όσο το `agreed_at` του είναι `null`, η εφαρμογή
ανοίγει μόνο αυτή την ερώτηση. 400 `invalid_terms`.

### GET /api/auth/codes/:code
Χωρίς auth: τι δίνει ένας κωδικός του διαχειριστή (`offer`, βλ. Admin). 400 `invalid_code` για
άγνωστο, εξαντλημένο, ληγμένο ή ακυρωμένο, χωρίς διάκριση.

### POST /api/auth/redeem_code  (auth)
Body: `{ code }`. Πεζά, κενά και παύλες δεν παίζουν ρόλο. Επιστρέφει το `account`, με `discount:
{ percent, every_payment }` αν περιμένει έκπτωση για την επόμενη αγορά. Ο ίδιος κωδικός δεύτερη φορά
από τον ίδιο λογαριασμό δεν αλλάζει τίποτα και δεν είναι σφάλμα. 400 `invalid_code`. 409
`already_lifetime`, `already_covered` (έχει ήδη για περισσότερο) ή `subscription_active` (θα πλήρωνε
και θα είχε δώρο μαζί): ο κωδικός τότε δεν ξοδεύεται.

### GET /api/auth/sessions  (auth)
200 `[ { id, created_at, last_used_at, expires_at, user_agent, current } ]` —
μόνο ενεργά sessions, χωρίς token/hash. Το `current` δείχνει αυτό του bearer.

### POST /api/auth/sessions/:id/revoke  (auth)
Σβήνει ένα άλλο session του ίδιου account. 200 `{}`· 404 αν δεν ανήκει στον
χρήστη· 400 `current_session` για το τρέχον (χρησιμοποίησε `/logout`).

### POST /api/auth/logout_others  (auth)
Σβήνει όλα τα sessions του account **εκτός** από αυτό του token. 200
`{ revoked: <n> }`.

### Προφίλ και φίλοι  (auth, 60 req/min/IP)
Κανείς δεν βρίσκεται χωρίς `share_profile`, φιλία ή δικό του αίτημα, και ο αποκλεισμός
απαντά όπως ο άγνωστος: 404 `not_found`. Όλες οι λίστες δίνουν τον ίδιο τύπο:

`Person` = `{ account_id, username, display_name, avatar_url, bio, altitude_m, week_m,
streak_days, longest_streak_days, badges: [id], ladders: [{ skill, done, total }],
friendship: "self"|"friend"|"in"|"out"|null }`. Ποτέ email, προπονήσεις ή βάρη.
Σε όποιον έστειλε αίτημα (`out`) και δεν έχει πάρει απάντηση, ένα κλειστό προφίλ δίνει μόνο
`account_id` και `username`· τα υπόλοιπα είναι `null`, `0` ή `[]`.

- `GET /api/social/me` → `{ username, display_name, avatar_url, bio, share_profile,
  friends_count, incoming_count, outgoing_count, moderation: { at, reason } | null }`.
- `POST /api/social/profile` body `{ username?, display_name?, avatar_url?, bio?,
  share_profile?, moderation_seen? }` — ό,τι λείπει μένει, το `""` σβήνει. Όλα ή τίποτα.
  Όνομα έως 40 χαρακτήρες, βιογραφικό έως 160, μία γραμμή, χωρίς αόρατους
  χαρακτήρες. 409 `username_taken` (και για όσα μοιάζουν δικά μας: `anabasis`, `support`…)· 400
  `invalid_username` (3–20, `a-z 0-9 _`), `invalid_avatar` (data URL έως 120KB με αληθινό
  webp/jpeg/png, όπως δηλώνεται, έως 512×512).
- `GET /api/social/avatar/<token>` (χωρίς auth, 300/min) → η εικόνα. Το token αλλάζει με
  κάθε νέα εικόνα.
- `POST /api/social/stats` body `{ xp, week_xp, streak_days, longest_streak_days, badges,
  ladders }` → `{ altitude_m }`. 10 xp = 1 m, έως 500.000 m και 3.000 m την εβδομάδα.
  Άγνωστα σήματα και αδύνατα σκαλιά πετιούνται.
- `GET /api/social/friends` → `[Person]`: πρώτα τα εκκρεμή αιτήματα, μετά οι φίλοι, έως 1000.
- `POST /api/social/requests` body `{ username }` → `{ status: "pending"|"accepted" }`·
  409 `already_friends`, `too_many_sent` (200 δικά μου περιμένουν απάντηση),
  `too_many_received` (300 περιμένουν τον άλλο). `POST /requests/{id}/accept`.
  `POST /friends/{id}/remove` (απόρριψη, ακύρωση, διαγραφή)· η διαγραφή φίλου αλλάζει και τον σύνδεσμο πρόσκλησής μου.
- `GET /api/social/invite` → `{ token }`, ο σύνδεσμός μου (`/i/<token>`).
  `POST /invite/reset` → νέος, ο παλιός σβήνει. `GET /public/invite/{token}` (χωρίς auth) →
  `{ username, display_name, avatar_url, altitude_m }`. `POST /invite/{token}/accept` →
  φίλοι αμέσως: ο ένας έδωσε τον σύνδεσμο, ο άλλος τον άνοιξε. 409 `own_invite` στον δικό μου.
- `GET /api/social/blocks` → `[{ account_id, username, display_name }]`, έως 1000, με το όνομα
  που έβλεπα όταν απέκλεισα (`display_name` μόνο χωρίς username, και τα δύο `null` αν δεν
  έβλεπα κανένα)· `POST /blocks/{id}`, `POST /blocks/{id}/remove`. Ο άλλος δεν ειδοποιείται,
  και ο σύνδεσμος πρόσκλησής μου αλλάζει.
- `GET /api/social/search?q=` — από 2 γράμματα, μόνο ανοιχτά προφίλ, έως 8. Πρώτα το ακριβές
  username, μετά όσα ονόματα αρχίζουν έτσι, μετά οι παλιότεροι λογαριασμοί.
- `GET /api/social/user/{username}` · `GET /api/social/public/user/{username}` (χωρίς
  auth, `account_id` και `friendship` πάντα `null`).
- `POST /api/social/report` body `{ account_id, reason, note? }` — `reason` ∈
  `spam|harassment|nudity|impersonation|other`, `note` έως 500. Μία ανοιχτή αναφορά ανά
  ζευγάρι. Τη διαβάζει άνθρωπος.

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
sync_rows με νέο seq, `deleted` από το `payload.deleted_at`. Row που κόπηκε στο
server-now και κατά τα άλλα είναι ίδιο με το αποθηκευμένο δεν αλλάζει τίποτα.
200: `{ cursor: <νέο max seq>, reset_required: bool }`.

Όλα ή τίποτα: με οποιοδήποτε σφάλμα δεν έχει γραφτεί κανένα row. Τα όρια:

| Κωδικός | Πότε | Τι κάνει ο client |
|---|---|---|
| 413 `payload_too_large` | πάνω από 5000 rows ή 4 MB στο request | στέλνει μικρότερα |
| 413 `row_too_large` | ένα row πάνω από 64 KB | αφήνει έξω αυτό το row |
| 507 `quota_exceeded` | νέα rows πάνω από 100.000 ή 50 MB στον λογαριασμό | σταματά ώσπου να διαγραφούν δεδομένα |

Αλλαγές και διαγραφές όσων υπάρχουν περνούν και από γεμάτο λογαριασμό, αρκεί να μη
στέλνονται μαζί με νέα rows. Όσες μεγαλώνουν τα rows περνούν ως τα 55 MB.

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
Rows με `seq > cursor` ORDER BY seq, LIMIT· μέσα σε μία read transaction. Η σελίδα
κλείνει και στα 2 MB, άρα μπορεί να έχει λιγότερα rows από το `limit` (πάντα τουλάχιστον
ένα, αν υπάρχει): τι μένει το λέει μόνο το `has_more`.
Tombstones (deleted=1) επιστρέφονται κανονικά — ο client κάνει bulkPut το
payload (που ήδη κουβαλά deleted_at).

### Admin (auth + role=admin, αλλιώς 403)
- GET  /api/admin/users → `[ { id, email, role, disabled, created_at, last_sync_at, row_count, sessions, auth_provider, password_set, plan, plan_expires_at, plan_source, plan_active, access } ]`. Το `access` είναι ίδιο με του `/me`.
- POST /api/admin/users/:id/disable  body `{ disabled: bool }` — disable σκοτώνει τα sessions του και ακυρώνει τη συνδρομή του.
  400 `self_disable` (δεν απενεργοποιείς τον εαυτό σου) / `last_admin` (δεν αδειάζει ποτέ η λίστα admins) — μόνο στο `disabled: true`.
- POST /api/admin/users/:id/reset_password body `{}` → 200 `{ temp_password }` (τυχαίο, ο χρήστης το αλλάζει μετά)
- POST /api/admin/users/:id/plan body `{ plan: "free" }` ή `{ plan: "pro", days | until: "YYYY-MM-DD" | indefinite: true }`
  → 200 `{ access }`. Αγγίζει μόνο τα δώρα: οι μέρες μπαίνουν μετά από ό,τι έχει ήδη, το `until`
  ορίζει την τελευταία μέρα, το `free` τελειώνει το δώρο αμέσως, το `indefinite` ακυρώνει και τη
  συνδρομή που τρέχει. 409 `already_lifetime` για μέρες πάνω σε «για πάντα», `subscription_active`
  για δώρο με λήξη σε όποιον έχει συνδρομή που ανανεώνεται.
- POST /api/admin/users/:id/email body `{ email }` → `{ email }`. Για όποιον έχασε το παλιό του email.
  Ειδοποιεί την παλιά διεύθυνση και κλείνει όλες τις συνδέσεις. 400 `invalid_email`, 409 `email_taken`.
- GET  /api/admin/codes → οι 200 νεότεροι κωδικοί: `[{ id, prefix, offer, note, redeem_by, max_uses, uses,
  created_at, revoked, live, used_by: [{ account_id, email, used_at, spent }] }]`.
- POST /api/admin/codes body `{ offer, note?, max_uses?: 1..10000, redeem_by?: "YYYY-MM-DD" }` → 200, ο
  κωδικός μαζί με το `code: "ANB-XXXXX-XXXXX"`, που φαίνεται **μόνο εδώ**: στη βάση μένει το αποτύπωμά του.
  `offer` = `{ kind: "days", days }` · `{ kind: "until", until }` · `{ kind: "open" }` (ώσπου να το
  σταματήσει ο διαχειριστής) · `{ kind: "discount", percent: 1..95, every_payment }`.
- POST /api/admin/codes/:id/revoke → δεν τον χρησιμοποιεί άλλος και η έκπτωση που δεν ξοδεύτηκε χάνεται.
  Όποιος πήρε δωρεάν πρόσβαση την κρατά· τελειώνει από το `/users/:id/plan`.
- GET  /api/admin/reports?status=open|reviewed|dismissed|all → `[ { id, reporter_id, reporter_username, target_account_id, target_username, reason, note, status, created_at, reviewed_at, reviewer_id } ]`. Χωρίς φίλτρο: πρόσφατα με τα `open` πρώτα (max 200). 400 `invalid_status`.
- POST /api/admin/reports/:id/review body `{ status?: "reviewed"|"dismissed", clear_profile?: bool }`
  (default `reviewed`) → 200 `{ ok: true }`. Με `clear_profile` αφαιρούνται username, όνομα,
  εικόνα και βιογραφικό, το προφίλ γίνεται ιδιωτικό, και ο χρήστης βλέπει τον λόγο
  (`moderation` στο `/social/me`). 404 για άγνωστο id, 400 `invalid_status`.
- GET  /api/admin/stats → `{ accounts, active_accounts, disabled_accounts, admins, pro_accounts, sessions, rows, db_size_bytes, uptime_seconds }`

### Πληρωμές  (Stripe)
Ανενεργές χωρίς `ANABASIS_STRIPE_SECRET_KEY`, `ANABASIS_STRIPE_WEBHOOK_SECRET` και
τουλάχιστον μία τιμή. Κάθε πακέτο πουλιέται αν έχει το id της τιμής του στο Stripe:

| Μεταβλητή | Πακέτο |
|---|---|
| `ANABASIS_STRIPE_PRICE_MONTHLY` | 4,99 € τον μήνα |
| `ANABASIS_STRIPE_PRICE_YEARLY` | 29,99 € τον χρόνο |
| `ANABASIS_STRIPE_PRICE_FOUNDING` | 49,99 € μία φορά, για τους πρώτους 250 |
| `ANABASIS_STRIPE_PRICE_STANDARD` | 99,99 € μία φορά |

Το ποσό που δείχνει η εφαρμογή το ρωτά ο server από το Stripe όταν ξεκινά. Τιμή που δεν
υπάρχει, δεν είναι ενεργή, δεν είναι σε ευρώ ή έχει άλλη διάρκεια δεν πουλιέται. Τα
`ANABASIS_STRIPE_AMOUNT_<ΠΑΚΕΤΟ>` (λεπτά) ισχύουν μόνο αν το Stripe δεν απαντήσει.
- `ANABASIS_PUBLIC_URL` (default `https://anabasis.axonos.dev`),
  `ANABASIS_STRIPE_FOUNDING_LIMIT` (default 250).
- `ANABASIS_STRIPE_MANAGED_PAYMENTS=1` — το Stripe ως έμπορος (αποδίδει εκείνο τον ΦΠΑ).
  Θέλει πρώτα ενεργοποίηση στο Dashboard.

Τα αιτήματα προς το Stripe δηλώνουν `Stripe-Version: 2025-03-31.basil`· τα webhooks
διαβάζονται και στην παλιά και στη νέα μορφή.
- GET  /api/billing/config → public, no secrets:
  `{ enabled, opens_at, founding_limit, trial_days, plans: [{ id, kind, amount, currency,
  available, remaining }] }`. `enabled` = αγοράζει κανείς τώρα· `opens_at` = πότε ανοίγουν
  (`null` αν είναι ανοιχτές ή δεν έχει οριστεί). `remaining` υπάρχει μόνο στο founding·
  `available=false` όταν εξαντλήθηκε.
- POST /api/billing/checkout (auth) body `{ plan?: "monthly"|"yearly"|"founding"|"standard" }`
  (default `monthly`) → `{ url }` Stripe Checkout. Η πρώτη χρέωση της συνδρομής γίνεται
  όταν τελειώσει η δοκιμή ή το δώρο που τρέχει (αν μένουν πάνω από 49 ώρες). 503
  `billing_not_configured`, 400 `unknown_plan`, 409 `payments_closed`,
  `subscription_exists` (→ portal), `already_lifetime` ή `founding_sold_out`.
  Η σελίδα πληρωμής κλείνει σε 32 λεπτά.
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
  - `charge.refunded` (πλήρης), `charge.dispute.closed` (χαμένη) — αφαιρούν ό,τι έδινε αυτή η
    πληρωμή, και σταματούν τη συνδρομή αν ήταν η τελευταία της.
- Κάθε event μετρά μία φορά. Κάθε ώρα, και πριν από αγορά, portal και διαγραφή, ο server ζητά
  ο ίδιος τα events που δεν του ήρθαν (`GET /v1/events`), και ξαναδιαβάζει όσες συνδρομές
  πέρασαν την ημερομηνία τους.
- Δεύτερη συνδρομή στον ίδιο λογαριασμό, ή σε λογαριασμό που δεν υπάρχει, ακυρώνεται μόνη της και
  ο διαχειριστής παίρνει email. Συνδρομή για άλλο προϊόν του ίδιου Stripe αγνοείται.

### Υπαναχώρηση  (Ν. 2251/1994, άρθρο 3ζα)
- POST /api/billing/withdrawal (χωρίς auth) body `{ name, email, plan: "monthly"|"yearly"|"lifetime",
  lang?: "en"|"el" }` → `{ id: "W-XXXXXXXX", name, email, plan, created_at, emailed }`. Στέλνει
  αμέσως βεβαίωση στον καταναλωτή και ειδοποίηση στον admin. Η δήλωση μένει και όταν το email
  δεν φύγει (`emailed: false`). Ίδια ανοιχτή δήλωση ξανά → η ίδια εγγραφή. Έως 3 βεβαιώσεις τη
  μέρα ανά διεύθυνση, 100 συνολικά. 400 `invalid_name` (κενό ή πάνω από 100 χαρακτήρες),
  `invalid_email`.
- GET  /api/admin/withdrawals (admin) → `[{ id, name, email, plan, created_at, done_at,
  last_payment_at, confirmed }]`, οι ανοιχτές πρώτες. `confirmed` = την έστειλε συνδεδεμένος με
  αυτό το email· αλλιώς ο διαχειριστής ρωτά πρώτα.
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
| `email/start`, `confirm/start`, `email/change/start`, `password/reset/request`, `billing/withdrawal` | 30 | 1 λεπτό |
| `/api/me`, `/api/sync/*` | 120 | 0,5 s |
| `/api/social/*`, `/api/admin/*` | 60 | 1 s |
| avatars | 300 | 1 s |
| `/api/billing/*` | 30 | 2 s |
| `billing/webhook` | 300 | 0,1 s |

Το `CF-Connecting-IP` γίνεται trusted μόνο σε loopback bind· σε άλλο bind απαιτεί ρητό
`ANABASIS_TRUST_CF_IP=1` (μόνο πίσω από trusted proxy). Ένα ολόκληρο γυμναστήριο βγαίνει από την
ίδια IP, γι' αυτό τα στενά όρια για κωδικούς και email είναι μέσα στη βάση (πιο πάνω).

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
