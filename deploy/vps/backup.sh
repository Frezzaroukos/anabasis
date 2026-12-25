#!/usr/bin/env bash
# Κάθε νύχτα: συνεπές αντίγραφο της βάσης, έλεγχος ότι ανοίγει, και κρυπτογραφημένο αντίγραφο
# εκτός του server. Οι ρυθμίσεις του restic (αποθήκη, κλειδιά, κωδικός) είναι στο restic.env.
set -euo pipefail
umask 077
DB=/var/lib/anabasis/anabasis.db
OUT=/var/lib/anabasis/snapshots
SNAP="$OUT/anabasis-$(date +%F).db"

rm -f "$SNAP"
sqlite3 "$DB" ".backup '$SNAP'"
[ "$(sqlite3 "$SNAP" 'pragma integrity_check')" = ok ] || { echo "το αντίγραφο δεν ανοίγει" >&2; exit 1; }
find "$OUT" -name 'anabasis-*.db' -mtime +7 -delete

if [ -s /etc/anabasis/restic.env ]; then
  set -a; . /etc/anabasis/restic.env; set +a
  restic snapshots >/dev/null 2>&1 || restic init
  restic backup --quiet --tag anabasis "$OUT" /etc/anabasis
  restic forget --quiet --tag anabasis --keep-daily 7 --keep-weekly 5 --keep-monthly 6 --prune
else
  echo "χωρίς restic.env: το αντίγραφο έμεινε μόνο σε αυτόν τον server" >&2
fi
