-- Αναιρεί το migrations/0018_access.sql, για επιστροφή σε παλιότερο server: εκείνος
-- αρνείται να ξεκινήσει σε βάση με migration που δεν γνωρίζει. Με σταματημένο server:
--   sqlite3 anabasis.db < server/rollback/0018_access.sql
-- Λογαριασμοί, δεδομένα, πληρωμές και δηλώσεις υπαναχώρησης μένουν. Ξαναπροχωράς
-- απλώς ξεκινώντας τον νέο.
BEGIN IMMEDIATE;
DROP TABLE oauth_exchanges;
DROP TABLE email_codes;
ALTER TABLE billing_subscriptions DROP COLUMN cancel_at_period_end;
DROP INDEX idx_accounts_stripe_customer;
ALTER TABLE accounts DROP COLUMN stripe_customer_id;
ALTER TABLE accounts DROP COLUMN email_verified_at;
DELETE FROM _sqlx_migrations WHERE version = 18;
COMMIT;
