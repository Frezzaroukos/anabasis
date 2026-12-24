-- Αναιρεί το migrations/0022_block_names.sql, για επιστροφή σε παλιότερο server. Με
-- σταματημένο server, και πριν από τα προηγούμενα αν πας ακόμα πιο πίσω:
--   sqlite3 -bail anabasis.db < server/rollback/0022_block_names.sql
-- Οι αποκλεισμοί μένουν· ο παλιός server δείχνει ξανά το τωρινό όνομα του καθενός.
BEGIN IMMEDIATE;
ALTER TABLE blocks DROP COLUMN display_name;
ALTER TABLE blocks DROP COLUMN username;
DELETE FROM _sqlx_migrations WHERE version = 22;
COMMIT;
