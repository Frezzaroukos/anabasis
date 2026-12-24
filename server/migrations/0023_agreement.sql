-- 0023 — πότε δήλωσε ο κάτοχος ότι είναι 16 και πάνω και δέχτηκε τους Όρους.
--
-- Μόνο προσθήκες. Επιστροφή στον προηγούμενο server: rollback/0023_agreement.sql.

-- Κενό = δεν τον ρωτήσαμε ακόμα· η εφαρμογή τον ρωτά μία φορά, πριν ανοίξει.
ALTER TABLE accounts ADD COLUMN agreed_at TEXT;
-- Η ημερομηνία των Όρων που είδε.
ALTER TABLE accounts ADD COLUMN agreed_terms TEXT;
