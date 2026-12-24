---
title: Deploy on a $5/month VPS
section: Deployment
slug: deploy-5-dollar-vps
summary: Production runbook for deploying the 66 MB Cakebase binary on a $5/mo VPS with systemd, Caddy auto-HTTPS, SSH-tunneled /_admin, and nightly VACUUM INTO backups.
order: 10
---

A single **$5/month VPS** (Ubuntu 24.04, 1–2 vCPU, 1–4 GB RAM) running the **66 MB Bun 1.5 AOT binary** comfortably handles thousands of readers and hundreds of writes per second. All scripts live in `examples/vps-5-dollar-deploy/deploy/`.

## 1. Compile the Binary

```bash
bun run build:binary
# Outputs dist/cakebase (~66 MB, NODE_ENV=production by default)
```

## 2. Bootstrap the VPS

```bash
scp -r examples/vps-5-dollar-deploy/deploy root@<VPS_IP>:/root/cakebase-deploy
ssh root@<VPS_IP> "bash /root/cakebase-deploy/setup-vps.sh"
```

## 3. Configure `/etc/cakebase/env` & Start

Generate a 32-byte hex master key (`openssl rand -hex 32`) and save `/etc/cakebase/env` (`chmod 0600`):

```bash
NODE_ENV=production
CAKEBASE_MASTER_KEY=<64-hex-chars>
ACCESS_MODE=proxy_only
CAKEBASE_PROXY_SECRET=<strong-random-secret>
ALLOWED_ORIGINS=https://app.example.com
```

Upload the binary and start `systemd`:

```bash
scp ./dist/cakebase root@<VPS_IP>:/usr/local/bin/cakebase
ssh root@<VPS_IP> "chmod +x /usr/local/bin/cakebase && systemctl start cakebase"
```

## 4. Hardened `systemd` Unit

`examples/vps-5-dollar-deploy/deploy/cakebase.service` locks down the process with `MemoryMax=512M`, `ProtectSystem=strict`, `NoNewPrivileges=true`, and `CapabilityBoundingSet=`:

```ini
[Service]
User=cakebase
EnvironmentFile=/etc/cakebase/env
ExecStart=/usr/local/bin/cakebase serve --role=all --host=127.0.0.1 --port=8080 --data-dir=/var/lib/cakebase
Restart=always
MemoryMax=512M
ProtectSystem=strict
ReadWritePaths=/var/lib/cakebase
NoNewPrivileges=true
CapabilityBoundingSet=
```

## 5. Caddy Auto-HTTPS & Locked `/_admin`

Upload `examples/vps-5-dollar-deploy/deploy/Caddyfile` with your domain and reload Caddy:

```bash
scp examples/vps-5-dollar-deploy/deploy/Caddyfile root@<VPS_IP>:/etc/caddy/Caddyfile
ssh root@<VPS_IP> "systemctl reload caddy"
```

The `Caddyfile` sets `flush_interval -1` (prevents SSE buffering), proxies WebSockets natively, and blocks `/_admin*` from the public internet. Open Admin UI over an SSH tunnel:

```bash
ssh -L 8080:127.0.0.1:8080 root@<VPS_IP>
# http://127.0.0.1:8080/_admin
```

## 6. Nightly `VACUUM INTO` S3/R2 Backups

`examples/vps-5-dollar-deploy/deploy/backup-to-s3.sh` hot-snapshots `app.db`, `queue.db`, `logs.db`, and `secrets.db` via `VACUUM INTO`, compresses them, uploads to S3/R2, and prunes backups older than 14 days without downtime.

Verify backups periodically:

```bash
tar -xzf cakebase-backup-YYYYMMDDTHHMMSSZ.tar.gz -C /tmp/restore-test
gunzip /tmp/restore-test/*.gz
sqlite3 /tmp/restore-test/app.db "PRAGMA integrity_check;"
```

## 7. Connect Your Frontend

Set two environment variables on Vercel, Cloudflare, or Fly (see [Local to Hosted](/docs/local-to-hosted) for proxy adapters):

```bash
CAKEBASE_URL=https://api.example.com
CAKEBASE_PROXY_SECRET=<same value as /etc/cakebase/env>
```

Prefer Docker Compose on the VPS? Run `docker compose -f examples/vps-5-dollar-deploy/deploy/docker-compose.vps.yml up -d`.

## When to Scale Beyond SQLite

| Need                                  | Recommended Setup                                             |
| ------------------------------------- | ------------------------------------------------------------- |
| Single node, low-to-medium write load | Default 3-file WAL SQLite (`--role=all`)                      |
| Multi-replica API/worker separation   | Postgres + Redis/Valkey + S3/R2 (`--role=api\|worker\|admin`) |
| Multi-region active-active writes     | Managed distributed Postgres + object storage                 |
