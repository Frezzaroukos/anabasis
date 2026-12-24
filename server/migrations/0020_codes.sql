-- 0020 — κωδικοί που δίνει ο διαχειριστής: δωρεάν πρόσβαση ή έκπτωση.
--
-- Μόνο προσθήκες. Επιστροφή στον προηγούμενο server: rollback/0020_codes.sql.

-- Δωρεάν ως μια ημερομηνία. (`days` = μέρες από τη χρήση, `indefinite` = ώσπου να το
-- σταματήσει ο διαχειριστής.)
ALTER TABLE comp_codes ADD COLUMN until TEXT;
-- Έκπτωση σε όποιο πακέτο διαλέξει: στην πρώτη πληρωμή ή σε κάθε πληρωμή.
ALTER TABLE comp_codes ADD COLUMN percent_off INTEGER;
ALTER TABLE comp_codes ADD COLUMN every_payment INTEGER NOT NULL DEFAULT 0;
-- Για ποιον είναι· το βλέπει μόνο ο διαχειριστής.
ALTER TABLE comp_codes ADD COLUMN note TEXT NOT NULL DEFAULT '';
-- Ως πότε μπορεί να χρησιμοποιηθεί.
ALTER TABLE comp_codes ADD COLUMN redeem_by TEXT;

CREATE TABLE code_uses (
    code_id    TEXT NOT NULL REFERENCES comp_codes(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    used_at    TEXT NOT NULL,
    -- Η έκπτωση ξοδεύτηκε σε αγορά.
    spent_at   TEXT,
    PRIMARY KEY (code_id, account_id)
);
CREATE INDEX idx_code_uses_account ON code_uses(account_id);

-- Δωρεάν μέρες που δόθηκαν πριν ανοίξουν οι συνδρομές: μπαίνουν πάνω στη δοκιμή, αλλιώς
-- θα χάνονταν όσο η εφαρμογή είναι ακόμα ανοιχτή σε όλους.
ALTER TABLE accounts ADD COLUMN bonus_days INTEGER NOT NULL DEFAULT 0;
