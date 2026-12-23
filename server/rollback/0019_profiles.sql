-- Αναιρεί το migrations/0019_profiles.sql, για επιστροφή σε παλιότερο server. Με
-- σταματημένο server, και πριν από το rollback/0018_access.sql αν πας ακόμα πιο πίσω:
--   sqlite3 -bail anabasis.db < server/rollback/0019_profiles.sql
-- Χάνονται βιογραφικά, σύνδεσμοι πρόσκλησης και αποκλεισμοί. Λογαριασμοί, φίλοι,
-- προπονήσεις και πληρωμές μένουν.
BEGIN IMMEDIATE;
DELETE FROM email_codes WHERE account_id IS NOT NULL;
ALTER TABLE email_codes DROP COLUMN account_id;
ALTER TABLE billing_subscriptions DROP COLUMN plan;
DROP TABLE blocks;
ALTER TABLE profile_stats DROP COLUMN ladders;
ALTER TABLE accounts DROP COLUMN moderated_reason;
ALTER TABLE accounts DROP COLUMN moderated_at;
ALTER TABLE accounts DROP COLUMN trial_notice_at;
DROP INDEX idx_accounts_invite;
ALTER TABLE accounts DROP COLUMN invite_token;
ALTER TABLE accounts DROP COLUMN lang;
ALTER TABLE accounts DROP COLUMN search_name;
ALTER TABLE accounts DROP COLUMN bio;
DELETE FROM _sqlx_migrations WHERE version = 19;
COMMIT;
