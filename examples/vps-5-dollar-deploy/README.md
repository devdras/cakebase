# $5/month VPS Deployment Kit (Local → Hosted)

Go from **100% local development** to a hardened **$5/month VPS** (Hetzner CX22/CAX11, DigitalOcean Basic, Vultr) running a single **66 MB Bun 1.5 AOT binary** with **zero app code changes**.

## Architecture

```
Browser
  │
  ▼ HTTPS
Frontend / BFF (Vercel, Cloudflare, Fly, Next.js — src/bff-app.ts)
  │  @cakebase/sdk/proxy injects X-Cakebase-Proxy-Secret
  ▼ HTTPS (api.example.com)
Caddy (auto Let's Encrypt HTTPS, flush_interval -1 for SSE, blocks /_admin*)
  │  http://127.0.0.1:8080
  ▼
Cakebase binary (systemd: MemoryMax=512M, ACCESS_MODE=proxy_only)
  ├── /var/lib/cakebase/app.db
  ├── /var/lib/cakebase/queue.db
  ├── /var/lib/cakebase/logs.db
  └── /var/lib/cakebase/secrets.db
  │
  ▼ Nightly hot backup (VACUUM INTO, never stops the server!)
S3 / Cloudflare R2 (14-day retention)
```

## 1. Run 100% Locally

```bash
cp .env.local.example .env

# Terminal 1: Backend (ACCESS_MODE=direct)
bun run examples/vps-5-dollar-deploy/src/server.ts

# Terminal 2: Full-stack BFF + Tasks UI (uses @cakebase/sdk/proxy + @cakebase/sdk/server)
bun run examples/vps-5-dollar-deploy/src/bff-app.ts
```

Open `http://127.0.0.1:3000/`.

## 2. Provision a $5/month VPS

Recommended plans (~$4–$6/mo, 1–2 vCPU, 1–4 GB RAM, Ubuntu 24.04):

- **Hetzner Cloud** `CAX11` (ARM, 2 vCPU, 4 GB RAM) or `CX22` (x86, 2 vCPU, 4 GB RAM)
- **DigitalOcean** Basic Droplet (1 vCPU, 1 GB RAM)
- **Vultr** Cloud Compute (1 vCPU, 1 GB RAM)

Bootstrap the server idempotently:

```bash
scp -r examples/vps-5-dollar-deploy/deploy root@<VPS_IP>:/root/cakebase-deploy
ssh root@<VPS_IP> "bash /root/cakebase-deploy/setup-vps.sh"
```

Copy the compiled single binary:

```bash
scp ./dist/cakebase root@<VPS_IP>:/usr/local/bin/cakebase
ssh root@<VPS_IP> "chmod +x /usr/local/bin/cakebase && systemctl start cakebase"
```

Configure Caddy:

```bash
# Point DNS A/AAAA record for api.example.com -> <VPS_IP>
# Edit domain name in /etc/caddy/Caddyfile
scp examples/vps-5-dollar-deploy/deploy/Caddyfile root@<VPS_IP>:/etc/caddy/Caddyfile
ssh root@<VPS_IP> "systemctl reload caddy"
```

## 3. Connect Your Frontend (Zero Code Changes!)

In Vercel, Cloudflare Pages, Fly, or your Next.js host, set only environment variables (see `.env.vps.example`):

```bash
CAKEBASE_URL=https://api.example.com
CAKEBASE_PROXY_SECRET=<same value as /etc/cakebase/env>
```

Because `ACCESS_MODE=proxy_only` is enabled on the VPS, direct browser calls to `https://api.example.com/v1/*` return `403`, while requests proxied through `/api/cakebase/*` succeed transparently.

## 4. Access `/_admin` Securely via SSH Tunnel

Caddy blocks public access to `/_admin*` and only allows loopback, Tailscale (`100.64.0.0/10`), and private RFC1918 subnets.

```bash
ssh -L 8080:127.0.0.1:8080 root@<VPS_IP>
```

Then open `http://127.0.0.1:8080/_admin` locally.

## 5. Nightly Hot Backups & Restore Drill

`deploy/backup-to-s3.sh` uses `sqlite3 ... "VACUUM INTO '...'"` on `app.db`, `queue.db`, `logs.db`, and `secrets.db`, compresses them with `gzip`, uploads to S3 or Cloudflare R2 (`aws s3 cp` or `rclone`), and prunes backups older than 14 days — **without stopping Cakebase**.

Test a restore locally or in staging:

```bash
tar -xzf cakebase-backup-YYYYMMDDTHHMMSSZ.tar.gz -C /tmp/restore-test
gunzip /tmp/restore-test/*.gz
sqlite3 /tmp/restore-test/app.db "PRAGMA integrity_check;"
```

## 6. Alternative: Docker Compose

```bash
docker compose -f deploy/docker-compose.vps.yml up -d
```

## 7. When to Scale Beyond Single-Node SQLite

A single $5 VPS running SQLite WAL easily handles thousands of concurrent readers and hundreds of writes/sec. Consider scaling to managed Postgres + multi-replica roles (`--role=api`, `--role=worker`) when you need:

- Multi-region active-active writes
- High-concurrency sustained write throughput beyond a single disk's fsync rate
- Zero-downtime multi-node rolling failover

## Run Verification Tests

```bash
bun test examples/vps-5-dollar-deploy
```
