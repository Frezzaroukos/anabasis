# Το Anabasis σε δικό του server

Ένας μικρός Debian 13 αρκεί (2 πυρήνες, 4 GB). Προς τον κόσμο ανοίγει μόνο το SSH: το site φτάνει μέσα από Cloudflare Tunnel, όπως και σήμερα. Οι προπονήσεις στις συσκευές δεν επηρεάζονται· όση ώρα κρατά η αλλαγή, η εφαρμογή δουλεύει χωρίς σύνδεση και συγχρονίζει μετά.

| Αρχείο | Τι κάνει |
|---|---|
| `install.sh` | στήνει χρήστη, φακέλους, υπηρεσίες, firewall, ενημερώσεις ασφαλείας, νυχτερινό αντίγραφο |
| `release.sh <host> api\|web` | ανεβάζει νέα έκδοση, και γυρίζει μόνο του πίσω αν το API δεν απαντήσει |
| `backup.sh` | συνεπές αντίγραφο της βάσης κάθε νύχτα, και κρυπτογραφημένο εκτός server |

## Μία φορά, χωρίς να καταλάβει κανείς τίποτα

```bash
H=root@<διεύθυνση>
scp -r deploy/vps $H:/root/ && ssh $H bash /root/vps/install.sh
scp <ρυθμίσεις του API> $H:/etc/anabasis/api.env      # χωρίς παλιά ANABASIS_DB_PATH και PORT
scp <ρυθμίσεις του restic> $H:/etc/anabasis/restic.env
npm run build:staged && deploy/vps/release.sh $H web && deploy/vps/release.sh $H api
cloudflared tunnel create anabasis-vps                # τα διαπιστευτήρια πάνε στο /etc/cloudflared του server
```

Στο `/etc/cloudflared/config.yml` του server: `^/api($|/)` → `http://localhost:8121`, τα υπόλοιπα → `http://localhost:8120`.

## Η αλλαγή, περίπου δύο λεπτά

```bash
systemctl --user stop anabasis-api                    # από εδώ και πέρα κανείς δεν γράφει στην παλιά βάση
sqlite3 <παλιά βάση> ".backup '/tmp/metafora.db'"
ssh $H systemctl stop anabasis-api
scp /tmp/metafora.db $H:/var/lib/anabasis/anabasis.db
ssh $H 'cd /var/lib/anabasis && rm -f anabasis.db-wal anabasis.db-shm && chown anabasis: anabasis.db && chmod 600 anabasis.db && systemctl start anabasis-api && sqlite3 anabasis.db "pragma integrity_check; select count(*) from sync_rows"'
cloudflared tunnel route dns --overwrite-dns anabasis-vps <domain>
```

Οι γραμμές πρέπει να είναι όσες ήταν και στην παλιά βάση.

## Πίσω

Όσο δεν έχει γραφτεί τίποτα στον νέο server: `cloudflared tunnel route dns --overwrite-dns <παλιό tunnel> <domain>` και `systemctl --user start anabasis-api`. Αν έχουν γραφτεί προπονήσεις εκεί, πρώτα φέρνεις πίσω τη βάση του με τον ίδιο τρόπο.
