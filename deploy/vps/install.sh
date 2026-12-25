#!/usr/bin/env bash
# Στήνει έναν καινούριο Debian 13 για το Anabasis. Τρέχει ως root, και ξανατρέχει χωρίς ζημιά.
# Προς τον κόσμο ανοίγει μόνο το SSH: το site φτάνει μέσα από το Cloudflare Tunnel.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
[ "$(id -u)" = 0 ] || { echo "θέλει root" >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get install -yq --no-install-recommends python3 sqlite3 curl ca-certificates rsync restic ufw unattended-upgrades

id anabasis >/dev/null 2>&1 || useradd --system --home-dir /var/lib/anabasis --shell /usr/sbin/nologin anabasis
install -d -o anabasis -g anabasis -m 0700 /var/lib/anabasis /var/lib/anabasis/snapshots
install -d -m 0755 /opt/anabasis /opt/anabasis/bin /opt/anabasis/site
install -d -m 0700 /etc/anabasis
[ -e /etc/anabasis/api.env ] || install -m 0600 /dev/null /etc/anabasis/api.env

install -m 0755 backup.sh /opt/anabasis/bin/anabasis-backup
install -m 0644 units/*.service units/*.timer /etc/systemd/system/

# Οι ενημερώσεις ασφαλείας μπαίνουν μόνες τους, και η επανεκκίνηση γίνεται νύχτα αν χρειάζεται.
cat > /etc/apt/apt.conf.d/52anabasis <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "05:00";
APT

# Ο κωδικός στο SSH κλείνει μόνο αν υπάρχει ήδη κλειδί: αλλιώς θα κλειδωνόμασταν έξω.
if [ -s /root/.ssh/authorized_keys ] && [ -d /etc/ssh/sshd_config.d ]; then
  printf 'PasswordAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/10-anabasis.conf
  systemctl try-reload-or-restart ssh || true
fi
if [ -z "${ANABASIS_NO_FIREWALL:-}" ]; then
  ufw default deny incoming
  ufw default allow outgoing
  ufw limit OpenSSH || ufw limit 22/tcp
  ufw --force enable
fi

systemctl daemon-reload
systemctl enable --now anabasis-backup.timer
systemctl enable anabasis-web anabasis-api
echo "Έτοιμος. Επόμενο: /etc/anabasis/api.env, και μετά από τον υπολογιστή σου deploy/vps/release.sh"
