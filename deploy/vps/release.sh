#!/usr/bin/env bash
# Νέα έκδοση στον server, από τον υπολογιστή σου:
#   deploy/vps/release.sh <host> api     ο server (χτίζεται σε Debian, όπως εκεί που θα τρέξει·
#                                        ή έτοιμος, με ANABASIS_API_BIN)
#   deploy/vps/release.sh <host> web     η εφαρμογή (το ελεγμένο dist-staging)
# Πριν αλλάξει το API κρατά αντίγραφο της βάσης· αν δεν απαντήσει, γυρίζει μόνο του πίσω.
set -euo pipefail
HOST=${1:?ποιος server;}
WHAT=${2:?api ή web;}
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
read -ra SSH <<< "${ANABASIS_SSH:-ssh}"  # στην πρόβα δείχνει σε container
COPY=${ANABASIS_COPY:-rsync}

send() { # αρχεία → φάκελος στον server
  if [ "$COPY" = rsync ]; then rsync -az --delete-after "${@:1:$#-1}" "$HOST:${*: -1}"; else "$COPY" "$HOST" "$@"; fi
}

case $WHAT in
  api)
    BUILD="$HOME/.cache/anabasis-debian"
    BIN="${ANABASIS_API_BIN:-$BUILD/target/release/anabasis-api}"
    if [ -z "${ANABASIS_API_BIN:-}" ]; then
      mkdir -p "$BUILD/target" "$BUILD/cargo"
      docker run --rm --user "$(id -u):$(id -g)" -e CARGO_HOME=/cargo -v "$BUILD/cargo:/cargo" -v "$BUILD/target:/target" \
        -v "$ROOT/server:/src:ro" -w /src rust:1-trixie cargo build --release --locked --target-dir /target
    fi
    send "$BIN" /opt/anabasis/bin/new/
    "${SSH[@]}" "$HOST" bash -s <<'REMOTE'
set -euo pipefail
cd /opt/anabasis/bin; DB=/var/lib/anabasis/anabasis.db
healthy() { for _ in $(seq 100); do curl -sf -m 1 http://127.0.0.1:8121/api/health >/dev/null && return 0; sleep 0.1; done; return 1; }
systemctl stop anabasis-api
if [ -e "$DB" ]; then sqlite3 "$DB" ".backup '/var/lib/anabasis/snapshots/prin.db'"; chown anabasis: /var/lib/anabasis/snapshots/prin.db; fi
[ -e anabasis-api ] && mv -f anabasis-api previous
install -m 0755 new/anabasis-api anabasis-api
systemctl start anabasis-api
if healthy; then echo "Το API απαντά."; exit 0; fi
journalctl -u anabasis-api -n 15 --no-pager -o cat >&2
[ -e previous ] || { echo "Δεν απαντά, και δεν υπάρχει προηγούμενο για επιστροφή." >&2; exit 1; }
systemctl stop anabasis-api
mv -f previous anabasis-api
# Το νέο μπορεί να άλλαξε τη βάση: γυρίζει μαζί με το πρόγραμμα.
if [ -e /var/lib/anabasis/snapshots/prin.db ]; then rm -f "$DB-wal" "$DB-shm"; install -o anabasis -g anabasis -m 0600 /var/lib/anabasis/snapshots/prin.db "$DB"; fi
systemctl reset-failed anabasis-api; systemctl start anabasis-api
healthy && echo "Δεν απάντησε, γύρισε το προηγούμενο." >&2
exit 1
REMOTE
    ;;
  web)
    [ -f "$ROOT/dist-staging/index.html" ] || { echo "πρώτα: npm run build:staged" >&2; exit 1; }
    send "$ROOT/dist-staging/" /opt/anabasis/site/dist-staging/
    send "$ROOT/serve.py" /opt/anabasis/site/
    send "$ROOT/scripts/promote.sh" "$ROOT/scripts/rollback.sh" /opt/anabasis/site/scripts/
    "${SSH[@]}" "$HOST" bash -s <<'REMOTE'
set -euo pipefail
/opt/anabasis/site/scripts/promote.sh
systemctl restart anabasis-web
for _ in $(seq 50); do
  curl -sf -m 1 http://127.0.0.1:8120/el/ >/dev/null && { echo "Το site απαντά."; exit 0; }
  sleep 0.1
done
journalctl -u anabasis-web -n 15 --no-pager -o cat >&2
exit 1
REMOTE
    ;;
  *) echo "api ή web" >&2; exit 64 ;;
esac
