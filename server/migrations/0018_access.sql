-- 0018 — λογαριασμός με αποδεδειγμένο email και πλήρης κύκλος ζωής συνδρομής.
--
-- Μόνο προσθήκες. Επιστροφή στον προηγούμενο server: rollback/0018_access.sql.

-- Πότε αποδείχθηκε ότι το email ανήκει σε όποιον συνδέεται. NULL = ποτέ.
ALTER TABLE accounts ADD COLUMN email_verified_at TEXT;
UPDATE accounts SET email_verified_at = created_at
 WHERE auth_provider IN ('google', 'email') OR role = 'admin';

-- Ένας πελάτης Stripe ανά λογαριασμό (αποδείξεις, διαχείριση, επιστροφές).
ALTER TABLE accounts ADD COLUMN stripe_customer_id TEXT;
CREATE INDEX idx_accounts_stripe_customer ON accounts(stripe_customer_id);

-- Η συνδρομή έχει ακυρωθεί και τελειώνει στο τέλος της πληρωμένης περιόδου.
ALTER TABLE billing_subscriptions ADD COLUMN cancel_at_period_end INTEGER NOT NULL DEFAULT 0;

-- Εξαψήφιοι κωδικοί σύνδεσης (αντικαθιστούν τα links του login_tokens). Μένουν 24
-- ώρες και μετά τη χρήση τους, γιατί από αυτούς μετράνε τα όρια αποστολής.
CREATE TABLE email_codes (
    id          TEXT PRIMARY KEY,
    email       TEXT NOT NULL,
    code_hash   TEXT NOT NULL,
    attempts    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL,
    expires_at  TEXT NOT NULL,
    consumed_at TEXT
);
CREATE INDEX idx_email_codes_email ON email_codes(email, created_at);
CREATE INDEX idx_email_codes_created ON email_codes(created_at);

-- Δηλώσεις υπαναχώρησης (Ν. 2251/1994, άρθρο 3ζα). Χωρίς δεσμό με λογαριασμό: γίνονται
-- και χωρίς σύνδεση και μένουν ως απόδειξη, γι' αυτό επιζούν και από το rollback.
CREATE TABLE IF NOT EXISTS withdrawals (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    plan       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    emailed_at TEXT,
    done_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_email ON withdrawals(email, created_at);

-- Μία χρήση, 2 λεπτά: από την επιστροφή του Google μέχρι το session.
CREATE TABLE oauth_exchanges (
    code_hash  TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    is_new     INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL
);
