-- 0019 — προφίλ, φίλοι με σύνδεσμο, αποκλεισμός, ετήσια συνδρομή.
--
-- Μόνο προσθήκες. Επιστροφή στον προηγούμενο server: rollback/0019_profiles.sql.

ALTER TABLE accounts ADD COLUMN bio TEXT;
-- Το όνομα χωρίς τόνους και κεφαλαία, για την αναζήτηση: το lower() της SQLite
-- αλλάζει μόνο λατινικά.
ALTER TABLE accounts ADD COLUMN search_name TEXT;
UPDATE accounts SET search_name = lower(display_name);
-- Γλώσσα της εφαρμογής του, για τα email που δεν ζήτησε ο ίδιος εκείνη τη στιγμή.
ALTER TABLE accounts ADD COLUMN lang TEXT;
-- Ο σύνδεσμος με τον οποίο καλεί φίλους. Αλλάζει όποτε το ζητήσει.
ALTER TABLE accounts ADD COLUMN invite_token TEXT;
CREATE UNIQUE INDEX idx_accounts_invite ON accounts(invite_token) WHERE invite_token IS NOT NULL;
-- Πότε του γράψαμε ότι τελειώνει η δοκιμή (μία φορά).
ALTER TABLE accounts ADD COLUMN trial_notice_at TEXT;
-- Αιτιολόγηση όταν ο διαχειριστής αφαιρεί το περιεχόμενο ενός προφίλ (DSA, άρθρο 17).
-- Μένει μέχρι να τη διαβάσει ο ίδιος.
ALTER TABLE accounts ADD COLUMN moderated_at TEXT;
ALTER TABLE accounts ADD COLUMN moderated_reason TEXT;

-- Σε ποιο σκαλί βρίσκεται σε κάθε skill: JSON [{skill, done, total}]. Τα level, tier και
-- altitude_m του 0004 δεν γράφονται πια: το υψόμετρο βγαίνει από το xp.
ALTER TABLE profile_stats ADD COLUMN ladders TEXT NOT NULL DEFAULT '[]';

CREATE TABLE blocks (
    blocker_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX idx_blocks_blocked ON blocks(blocked_id);

ALTER TABLE billing_subscriptions ADD COLUMN plan TEXT NOT NULL DEFAULT 'monthly';

-- Κωδικός για αλλαγή email: ισχύει μόνο για τον λογαριασμό που τον ζήτησε και δεν
-- συνδέει κανέναν.
ALTER TABLE email_codes ADD COLUMN account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE;
