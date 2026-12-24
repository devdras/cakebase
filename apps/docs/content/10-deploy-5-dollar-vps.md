---
title: Deploy on a $5/month VPS
section: Deployment
slug: deploy-5-dollar-vps
summary: Complete production runbook for deploying the 66 MB Bun 1.5 AOT binary on a $5/mo VPS with hardened systemd, Caddy auto-HTTPS, SSH tunnel for /_admin, nightly VACUUM INTO S3/R2 backups, and horizontal scaling thresholds.
order: 10
---

You don't need Kubernetes or a $200/month cloud bill to ship Cakebase in production. A single **$5/month VPS** running the **66 MB Bun 1.5 AOT binary** comfortably handles thousands of concurrent readers and hundreds of writes per second.

All deployment files referenced below live in `examples/vps-5-dollar-deploy/deploy/`.

## Recommended VPS Sizing (~$4–$6/mo)

Ubuntu 24.04 LTS, 1–2 vCPU, 1–4 GB RAM:

- **Hetzner Cloud:** `CAX11` (ARM, 2 vCPU, 4 GB RAM) or `CX22` (x86, 2 vCPU, 4 GB RAM)
- **DigitalOcean:** Basic Droplet (1 vCPU, 1 GB RAM)
- **Vultr:** Cloud Compute (1 vCPU, 1 GB RAM)

## Architecture

```text
Browser
  │  HTTPS
  ▼
Frontend / BFF (Vercel, Cloudflare, Fly, Next.js — @cakebase/sdk/proxy)
  │  injects x-cakebase-proxy-secret
  ▼
Caddy (auto Let's Encrypt HTTPS, flush_interval -1, blocks /_admin*)
  │  http://127.0.0.1:8080
  ▼
Cakebase 66 MB binary (systemd: MemoryMax=512M, ACCESS_MODE=proxy_only)
  ├── /var/lib/cakebase/app.db
  ├── /var/lib/cakebase/queue.db
  ├── /var/lib/cakebase/logs.db
  └── /var/lib/cakebase/secrets.db
  │
  ▼ Nightly hot backup (VACUUM INTO, zero downtime)
S3 / Cloudflare R2 (14-day retention)
```

## 1. Compile the 66 MB AOT Binary

Build the standalone binary (for Linux VPS, match the target architecture if cross-compiling):

```bash
bun run build:binary
# Runs: bun compile packages/core/src/cli.ts --outfile dist/cakebase
ls -lh dist/cakebase
# 66M
```

## 2. Bootstrap the VPS

Upload the deployment kit and run the idempotent setup script:

```bash
scp -r examples/vps-5-dollar-deploy/deploy root@<VPS_IP>:/root/cakebase-deploy
ssh root@<VPS_IP> "bash /root/cakebase-deploy/setup-vps.sh"
```

## 3. Generate `CAKEBASE_MASTER_KEY` & Configure `/etc/cakebase/env`

Because `bun compile` defaults to `NODE_ENV=production`, `CAKEBASE_MASTER_KEY` is mandatory at startup:

```bash
openssl rand -hex 32
```

Store it in `/etc/cakebase/env` (mode `0600`, owned by `cakebase`):

```bash
NODE_ENV=production
CAKEBASE_MASTER_KEY=<64-hex-chars>
ACCESS_MODE=proxy_only
CAKEBASE_PROXY_SECRET=<strong-random-secret>
ALLOWED_ORIGINS=https://app.example.com
```

Upload the binary and start the service:

```bash
scp ./dist/cakebase root@<VPS_IP>:/usr/local/bin/cakebase
ssh root@<VPS_IP> "chmod +x /usr/local/bin/cakebase && systemctl start cakebase"
```

## 4. Hardened `systemd` Unit (`cakebase.service`)

`examples/vps-5-dollar-deploy/deploy/cakebase.service` isolates the process with `MemoryMax=512M`, `ProtectSystem=strict`, `NoNewPrivileges=true`, and `CapabilityBoundingSet=`:

```ini
[Service]
Type=simple
User=cakebase
Group=cakebase
WorkingDirectory=/var/lib/cakebase

EnvironmentFile=/etc/cakebase/env
ExecStart=/usr/local/bin/cakebase serve --role=all --host=127.0.0.1 --port=8080 --data-dir=/var/lib/cakebase

Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=20

MemoryMax=512M
LimitNOFILE=65536
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/cakebase
CapabilityBoundingSet=
```

## 5. Caddy Auto-HTTPS & Locking Down `/_admin`

Point your DNS `A`/`AAAA` record for `api.example.com` to `<VPS_IP>`, edit the domain in `examples/vps-5-dollar-deploy/deploy/Caddyfile`, and reload Caddy:

```bash
scp examples/vps-5-dollar-deploy/deploy/Caddyfile root@<VPS_IP>:/etc/caddy/Caddyfile
ssh root@<VPS_IP> "systemctl reload caddy"
```

Key directives in the `Caddyfile`:

- **`flush_interval -1`** disables response buffering so SSE streams flush immediately.
- **Native WebSocket proxying** works automatically without extra upgrade boilerplate.
- **`/_admin*` is blocked from the public internet** — only loopback, Tailscale (`100.64.0.0/10`), and RFC1918 private subnets are allowed.

Access `/_admin` securely from your laptop via SSH tunnel:

```bash
ssh -L 8080:127.0.0.1:8080 root@<VPS_IP>
# Open http://127.0.0.1:8080/_admin
```

## 6. Connect Vercel / Cloudflare / External Frontends

Set only two environment variables in your frontend host (zero code changes):

```bash
CAKEBASE_URL=https://api.example.com
CAKEBASE_PROXY_SECRET=<same value as /etc/cakebase/env>
```

Direct browser requests to `https://api.example.com/v1/*` return `403` because `ACCESS_MODE=proxy_only` is active, while requests routed through `/api/cakebase/*` succeed transparently.

## 7. Nightly Hot Backups (`VACUUM INTO`) & Restore Drill

`examples/vps-5-dollar-deploy/deploy/backup-to-s3.sh` snapshots `app.db`, `queue.db`, `logs.db`, and `secrets.db` via `sqlite3 ... "VACUUM INTO '...'"`, compresses them with `gzip`, uploads to S3 or Cloudflare R2 (`aws s3 cp` or `rclone`), and prunes backups older than 14 days — **without stopping Cakebase**.

Verify your backups regularly with a restore drill:

```bash
tar -xzf cakebase-backup-YYYYMMDDTHHMMSSZ.tar.gz -C /tmp/restore-test
gunzip /tmp/restore-test/*.gz
sqlite3 /tmp/restore-test/app.db "PRAGMA integrity_check;"
```

## 8. Docker Compose Alternative

Prefer containers on your VPS?

```bash
docker compose -f examples/vps-5-dollar-deploy/deploy/docker-compose.vps.yml up -d
```

## 9. When to Scale Horizontally

Move beyond single-node SQLite to managed **Postgres + Redis/Valkey + S3/R2** with stateless roles (`--role=api`, `--role=worker`, `--role=admin`) when you need:

- Multi-region active-active writes
- Sustained write throughput beyond a single NVMe disk's fsync rate
- Zero-downtime multi-node rolling failover across Fly, Kubernetes, or Helm
