-- 0021 — τι πληρώθηκε χωριστά από τι χαρίστηκε, μία δοκιμή ανά άνθρωπο, και όρια στις
-- προσπάθειες που δεν παρακάμπτονται. Επιστροφή: rollback/0021_paid_gifts_and_limits.sql.

-- Τα `plan*` του λογαριασμού λένε πια μόνο τι πληρώθηκε. Όσο ήταν μαζί, ένα δώρο έκανε μια
-- πληρωμένη περίοδο να αντέχει και στην επιστροφή των χρημάτων της.
ALTER TABLE accounts ADD COLUMN gift_open INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN gift_until TEXT;
UPDATE accounts
   SET gift_open = plan_expires_at IS NULL, gift_until = plan_expires_at,
       plan = 'free', plan_expires_at = NULL, plan_source = NULL
 WHERE plan = 'pro' AND plan_source IS NOT 'stripe';

-- Ως πότε είναι πληρωμένη η κάθε συνδρομή.
ALTER TABLE billing_subscriptions ADD COLUMN paid_through TEXT;
UPDATE billing_subscriptions SET paid_through = current_period_end
 WHERE status IN ('active', 'trialing', 'past_due');

-- Επιστροφές, και όσες έφτασαν πριν από την αγορά τους.
CREATE TABLE refunded_payments (
    payment_intent TEXT PRIMARY KEY,
    refunded_at    TEXT NOT NULL
);
INSERT OR IGNORE INTO refunded_payments
SELECT payment_intent, created_at FROM billing_events
 WHERE kind = 'refund' AND payment_intent IS NOT NULL;

-- Ό,τι έχουμε ήδη χειριστεί, είτε ήρθε από το webhook είτε το ζητήσαμε εμείς.
CREATE TABLE stripe_events (
    event_id   TEXT PRIMARY KEY,
    handled_at TEXT NOT NULL
);

-- Πότε άρχισε η δοκιμή κάθε ανθρώπου. Στη θέση του email μένει το αποτύπωμά του, και
-- ξεχνιέται έναν χρόνο αφού σβηστεί ο λογαριασμός.
CREATE TABLE trial_starts (
    email_key    TEXT PRIMARY KEY,
    started_at   TEXT NOT NULL,
    forget_after TEXT
);
-- Νωρίτερα από την εγγραφή, αν ο ίδιος άνθρωπος είχε ξανάρθει.
ALTER TABLE accounts ADD COLUMN trial_from TEXT;

-- Λάθος κωδικοί ανά email και δίκτυο. Μετρούσαν πάνω στον λογαριασμό: όποιος ήξερε το
-- email σου σε κλείδωνε έξω, και άγνωστο email απαντούσε αλλιώς από γνωστό.
CREATE TABLE login_failures (
    who          TEXT NOT NULL,
    network      TEXT NOT NULL,
    failures     INTEGER NOT NULL,
    last_at      TEXT NOT NULL,
    locked_until TEXT,
    PRIMARY KEY (who, network)
);
ALTER TABLE accounts DROP COLUMN failed_logins;
ALTER TABLE accounts DROP COLUMN locked_until;

-- Για τι είναι ο κωδικός (sign_in, new_email, confirm) και από ποιο δίκτυο ζητήθηκε.
ALTER TABLE email_codes ADD COLUMN purpose TEXT NOT NULL DEFAULT 'sign_in';
ALTER TABLE email_codes ADD COLUMN network TEXT NOT NULL DEFAULT '';
ALTER TABLE email_codes ADD COLUMN provider TEXT;
UPDATE email_codes SET purpose = 'new_email' WHERE account_id IS NOT NULL;

-- Κάθε email που έφυγε την τελευταία μέρα: ο πάροχος έχει ένα όριο για όλα μαζί.
CREATE TABLE sent_mail (
    kind       TEXT NOT NULL,
    recipient  TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_sent_mail_created ON sent_mail(created_at);

-- Ο λογαριασμός Google μένει ο ίδιος και όταν αλλάξει το email.
ALTER TABLE accounts ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX idx_accounts_google ON accounts(google_sub) WHERE google_sub IS NOT NULL;

-- Η δήλωση έγινε από τον συνδεδεμένο κάτοχο του email.
ALTER TABLE withdrawals ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0;
