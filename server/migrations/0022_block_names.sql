-- 0022 — ο αποκλεισμός θυμάται το όνομα που έβλεπε όποιος απέκλεισε.
--
-- Μόνο προσθήκες. Επιστροφή στον προηγούμενο server: rollback/0022_block_names.sql.

-- Με το τωρινό όνομα του λογαριασμού η λίστα πρόδιδε κάθε αλλαγή του. Κενά και τα δύο =
-- δεν έβλεπε κανένα όνομα.
ALTER TABLE blocks ADD COLUMN username TEXT;
-- Μόνο όταν δεν υπήρχε username.
ALTER TABLE blocks ADD COLUMN display_name TEXT;

-- Όσοι αποκλεισμοί υπάρχουν κρατούν ό,τι έδειχνε η λίστα ως σήμερα, εκτός αν ο άλλος έχει
-- αποκλείσει κι εκείνος.
UPDATE blocks SET
    username = (SELECT a.username FROM accounts a WHERE a.id = blocked_id),
    display_name = (SELECT a.display_name FROM accounts a
                    WHERE a.id = blocked_id AND a.username IS NULL)
WHERE NOT EXISTS (SELECT 1 FROM blocks other
                  WHERE other.blocker_id = blocks.blocked_id
                    AND other.blocked_id = blocks.blocker_id);
