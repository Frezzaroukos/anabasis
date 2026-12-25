-- 0024 — Όσα ζητά ο νόμος όταν πουλάμε: η υπαναχώρηση σταματά τις χρεώσεις, και κάθε αγορά
-- επιβεβαιώνεται με email.
--
-- Μόνο προσθήκες. Επιστροφή στον προηγούμενο server: rollback/0024_selling.sql.

-- Πότε βεβαιωθήκαμε ότι δεν θα ξαναχρεωθεί. Κενό = το Stripe δεν απάντησε, ξαναδοκιμάζουμε.
ALTER TABLE withdrawals ADD COLUMN charges_stopped_at TEXT;
-- Υπήρχε συνδρομή και σταμάτησε: το γράφει η βεβαίωση.
ALTER TABLE withdrawals ADD COLUMN stopped_subscription INTEGER NOT NULL DEFAULT 0;
UPDATE withdrawals SET charges_stopped_at = created_at;

-- Ένα μήνυμα ανά αγορά, όσες φορές κι αν ξανάρθει το ίδιο γεγονός από το Stripe.
CREATE TABLE purchase_notices (
    reference      TEXT PRIMARY KEY,
    account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    plan           TEXT NOT NULL,
    -- Σε λεπτά: η τιμή του πακέτου και όσα πληρώθηκαν εκείνη τη στιγμή.
    price          INTEGER NOT NULL,
    paid_now       INTEGER NOT NULL,
    percent_off    INTEGER,
    every_payment  INTEGER NOT NULL DEFAULT 0,
    next_charge_at TEXT,
    created_at     TEXT NOT NULL,
    sent_at        TEXT
);
CREATE INDEX purchase_notices_waiting ON purchase_notices (created_at) WHERE sent_at IS NULL;
CREATE INDEX purchase_notices_account ON purchase_notices (account_id);
