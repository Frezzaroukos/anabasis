-- Αναιρεί το migrations/0020_codes.sql, για επιστροφή σε παλιότερο server. Με
-- σταματημένο server, και πριν από τα 0019 και 0018 αν πας ακόμα πιο πίσω:
--   sqlite3 -bail anabasis.db < server/rollback/0020_codes.sql
-- Οι κωδικοί που δίνουν έκπτωση ή ημερομηνία σβήνονται, γιατί ο παλιός server θα τους
-- έβλεπε ως «60 μέρες δωρεάν». Η πρόσβαση που δόθηκε ήδη μένει.
BEGIN IMMEDIATE;
DELETE FROM comp_codes WHERE percent_off IS NOT NULL OR until IS NOT NULL;
DROP TABLE code_uses;
ALTER TABLE accounts DROP COLUMN bonus_days;
ALTER TABLE comp_codes DROP COLUMN redeem_by;
ALTER TABLE comp_codes DROP COLUMN note;
ALTER TABLE comp_codes DROP COLUMN every_payment;
ALTER TABLE comp_codes DROP COLUMN percent_off;
ALTER TABLE comp_codes DROP COLUMN until;
DELETE FROM _sqlx_migrations WHERE version = 20;
COMMIT;
