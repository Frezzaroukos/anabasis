-- Αναιρεί το migrations/0023_agreement.sql, για επιστροφή σε παλιότερο server. Με
-- σταματημένο server, και πριν από τα προηγούμενα αν πας ακόμα πιο πίσω:
--   sqlite3 -bail anabasis.db < server/rollback/0023_agreement.sql
-- Χάνεται το πότε συμφώνησε ο καθένας: όταν ξαναγυρίσεις μπροστά, ρωτιέται πάλι.
BEGIN IMMEDIATE;
ALTER TABLE accounts DROP COLUMN agreed_terms;
ALTER TABLE accounts DROP COLUMN agreed_at;
DELETE FROM _sqlx_migrations WHERE version = 23;
COMMIT;
