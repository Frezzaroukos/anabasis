-- Αναιρεί το migrations/0021_paid_gifts_and_limits.sql, για επιστροφή σε παλιότερο server.
-- Με σταματημένο server, και πριν από το rollback/0020_codes.sql αν πας ακόμα πιο πίσω:
--   sqlite3 -bail anabasis.db < server/rollback/0021_paid_gifts_and_limits.sql
-- Τα δώρα που κρατούν περισσότερο από ό,τι πληρώθηκε ξαναγίνονται «pro». Χάνονται ποιος
-- είχε ξανακάνει δοκιμή και ποιο Google ανήκει σε ποιον (ξαναβρίσκεται από το email).
BEGIN IMMEDIATE;
DROP INDEX idx_accounts_google;
ALTER TABLE withdrawals DROP COLUMN confirmed;
ALTER TABLE accounts DROP COLUMN google_sub;
DROP TABLE sent_mail;
ALTER TABLE email_codes DROP COLUMN provider;
ALTER TABLE email_codes DROP COLUMN network;
DELETE FROM email_codes WHERE purpose = 'confirm';
ALTER TABLE email_codes DROP COLUMN purpose;
ALTER TABLE accounts ADD COLUMN locked_until TEXT;
ALTER TABLE accounts ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
DROP TABLE login_failures;
ALTER TABLE accounts DROP COLUMN trial_from;
DROP TABLE trial_starts;
DROP TABLE stripe_events;
DROP TABLE refunded_payments;
ALTER TABLE billing_subscriptions DROP COLUMN paid_through;
UPDATE accounts SET plan = 'pro', plan_expires_at = NULL, plan_source = 'admin'
 WHERE gift_open = 1 AND NOT (plan = 'pro' AND plan_expires_at IS NULL);
UPDATE accounts SET plan = 'pro', plan_expires_at = gift_until, plan_source = 'admin'
 WHERE gift_open = 0 AND gift_until IS NOT NULL
   AND (plan = 'free' OR plan_expires_at < gift_until);
ALTER TABLE accounts DROP COLUMN gift_until;
ALTER TABLE accounts DROP COLUMN gift_open;
DELETE FROM _sqlx_migrations WHERE version = 21;
COMMIT;
