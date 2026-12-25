-- Αναιρεί το migrations/0024_selling.sql, για επιστροφή σε παλιότερο server. Με σταματημένο
-- server, και πριν από τα προηγούμενα αν πας ακόμα πιο πίσω:
--   sqlite3 -bail anabasis.db < server/rollback/0024_selling.sql
-- Οι δηλώσεις και οι αγορές μένουν. Χάνεται μόνο ποια email επιβεβαίωσης έφυγαν.
BEGIN IMMEDIATE;
DROP TABLE purchase_notices;
ALTER TABLE withdrawals DROP COLUMN stopped_subscription;
ALTER TABLE withdrawals DROP COLUMN charges_stopped_at;
DELETE FROM _sqlx_migrations WHERE version = 24;
COMMIT;
