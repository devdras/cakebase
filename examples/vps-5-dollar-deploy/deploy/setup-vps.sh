#!/usr/bin/env bash
# ==============================================================================
# Idempotent Ubuntu/Debian bootstrap script for a $5/month VPS
# Usage: sudo bash deploy/setup-vps.sh
# ==============================================================================
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
	echo "Please run as root (sudo bash deploy/setup-vps.sh)" >&2
	exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "[1/6] Installing required packages (ufw, sqlite3, gzip, curl, caddy)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends ufw sqlite3 gzip curl ca-certificates openssl gnupg

echo "[2/6] Configuring firewall (SSH, HTTP, HTTPS only)..."
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "[3/6] Creating system user `cakebase` and data directories..."
if ! id -u cakebase >/dev/null 2>&1; then
	useradd --system --home-dir /var/lib/cakebase --shell /usr/sbin/nologin cakebase
fi
install -d -o cakebase -g cakebase -m 0750 /var/lib/cakebase
install -d -o root -g cakebase -m 0750 /etc/cakebase

echo "[4/6] Generating /etc/cakebase/env if missing..."
if [[ ! -f /etc/cakebase/env ]]; then
	MASTER_KEY="$(openssl rand -hex 32)"
	PROXY_SECRET="$(openssl rand -hex 32)"
	cat > /etc/cakebase/env <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
CAKEBASE_DATA_DIR=/var/lib/cakebase
CAKEBASE_MASTER_KEY=${MASTER_KEY}
ACCESS_MODE=proxy_only
CAKEBASE_PROXY_SECRET=${PROXY_SECRET}
ALLOWED_ORIGINS=https://app.example.com
BACKUP_S3_BUCKET=
BACKUP_RETENTION_DAYS=14
EOF
	chown root:cakebase /etc/cakebase/env
	chmod 0640 /etc/cakebase/env
	echo "  Created /etc/cakebase/env with fresh cryptographic keys."
else
	echo "  /etc/cakebase/env already exists; leaving untouched."
fi

echo "[5/6] Installing systemd service and backup script..."
install -m 0644 "${SCRIPT_DIR}/cakebase.service" /etc/systemd/system/cakebase.service
install -m 0750 "${SCRIPT_DIR}/backup-to-s3.sh" /usr/local/bin/cakebase-backup.sh
systemctl daemon-reload
systemctl enable cakebase.service

echo "[6/6] Registering nightly backup cron job (03:15 UTC)..."
CRON_LINE="15 3 * * * set -a; source /etc/cakebase/env; set +a; /usr/local/bin/cakebase-backup.sh >> /var/log/cakebase-backup.log 2>&1"
(crontab -l 2>/dev/null | grep -v "cakebase-backup.sh" || true; echo "${CRON_LINE}") | crontab -

echo ""
echo "Bootstrap complete!"
echo "Next steps:"
echo "  1. Copy the compiled 66 MB Bun 1.5 binary to /usr/local/bin/cakebase (chmod +x)"
echo "  2. Edit /etc/cakebase/env (set ALLOWED_ORIGINS and BACKUP_S3_BUCKET or BACKUP_RCLONE_REMOTE)"
echo "  3. Copy deploy/Caddyfile to /etc/caddy/Caddyfile and replace api.example.com"
echo "  4. Start services: systemctl start cakebase && systemctl reload caddy"
echo "  5. Access /_admin securely: ssh -L 8080:127.0.0.1:8080 root@<VPS_IP>"
