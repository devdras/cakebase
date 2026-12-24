---
title: Examples Showcase
section: Examples
slug: examples-showcase
summary: Tour all 8 real, tested example apps in examples/ covering PocketBase migrations, Supabase migrations, realtime multiplayer games, desktop apps, and $5 VPS deployment.
order: 5
---

Every example in `examples/` is a working, typechecked, linted, and tested Cakebase application you can run directly with Bun 1.5 — no Docker Compose required.

## All 8 Examples at a Glance

| Example                              | Mode                         | Port                          | Replaces                              | Key Capabilities Demonstrated                                                                                      |
| ------------------------------------ | ---------------------------- | ----------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `examples/pocketbase-beszel-monitor` | Library (`createCakebase()`) | `8091`                        | PocketBase Beszel (Go)                | 3-file SQLite, OTLP `logs.db`, `AlertEngine`, dual SSE streams, `bun compile`                                      |
| `examples/pocketbase-realtime-blog`  | Appliance (`cakebase.toml`)  | `8092`                        | PocketBase Realtime Blog              | Declarative TOML schemas, AST RLS, ClamAV quarantine (`423`), `Bun.Image` WebP, i18n                               |
| `examples/supabase-slack-clone`      | Proxy-Only BFF               | `3003` (BFF) / `8093` (API)   | Supabase Slack Clone                  | `ACCESS_MODE=proxy_only`, `@cakebase/sdk/proxy`, AST org RLS, `/ws/chat/:channelId`, `Idempotency-Key`             |
| `examples/supabase-saas-starter`     | Library                      | `8094`                        | Supabase + Stripe Starter             | Argon2id + TOTP MFA + refresh rotation, durable trial->paid workflow, AI Gateway caps, OpenFeature rollback, tours |
| `examples/realtime-arena-game`       | Library + Native WS          | `8095`                        | Custom Node/Socket.io game server     | 30Hz server-authoritative loop, `branchTopic()`, live OpenFeature tuning, durable XP workflow, `sendBeacon`        |
| `examples/vps-5-dollar-deploy`       | Full-Stack Kit               | `3000` (BFF) / `8080` (API)   | Managed PaaS / 10-container stack     | Hardened `systemd` unit, `Caddyfile` auto-HTTPS, SSH tunnel `/_admin`, `VACUUM INTO` S3/R2 backups                 |
| `examples/electron-sidecar-app`      | Electron + AOT Sidecar       | `PORT=0` (ephemeral)          | `better-sqlite3` / `electron-rebuild` | Compiled sidecar, `ACCESS_MODE=proxy_only`, per-launch `proxySecret`, `safeStorage`, IPC preload, WAL persistence  |
| `examples/bun-desktop-app`           | In-Process Library + Desktop | `8096` (or `0` in Electrobun) | Electron / Node.js desktop stack      | True in-process `createCakebase()`, Electrobun native `BrowserWindow`, Tauri config, `Bun.WebView` headless E2E    |

## Running Each Example

### 1. Beszel Server Monitor (`examples/pocketbase-beszel-monitor`)

```bash
bun run examples/pocketbase-beszel-monitor/src/server.ts
# Dashboard: http://127.0.0.1:8091
bun test examples/pocketbase-beszel-monitor
```

Demonstrates replacing PocketBase's single-file SQLite hub with Cakebase's isolated 3-file WAL layout so heartbeat bursts never block `systems` CRUD. See the [PocketBase Migration Guide](/docs/from-pocketbase).

### 2. Realtime Blog + Media CMS (`examples/pocketbase-realtime-blog`)

```bash
bun run examples/pocketbase-realtime-blog/src/server.ts
# Blog CMS: http://127.0.0.1:8092
bun test examples/pocketbase-realtime-blog
```

Demonstrates declarative `cakebase.toml` + `collections/*.toml`, dynamically loaded `functions/blog.ts`, ClamAV `zINSTREAM` scanning, native `Bun.Image` WebP resizing, and i18n fallback chains (`fr-CA -> fr -> en`).

### 3. Slack Clone (`examples/supabase-slack-clone`)

```bash
bun run examples/supabase-slack-clone/src/server.ts
# BFF + Dark Chat SPA: http://127.0.0.1:3003
bun test examples/supabase-slack-clone
```

Demonstrates hiding the Cakebase backend (`:8093`) with `ACCESS_MODE=proxy_only` behind `@cakebase/sdk/proxy` (`createNextProxy`) so `x-cakebase-proxy-secret` never leaks into browser code.

### 4. SaaS Starter (`examples/supabase-saas-starter`)

```bash
bun run examples/supabase-saas-starter/src/server.ts
# SaaS Starter: http://127.0.0.1:8094
bun test examples/supabase-saas-starter
```

Demonstrates replacing GoTrue, Stripe Edge Functions, Storage + `sharp`, LaunchDarkly, and Userlane with one cohesive Bun 1.5 process. See the [Supabase Migration Guide](/docs/from-supabase).

### 5. Neon Orb Arena (`examples/realtime-arena-game`)

```bash
bun run examples/realtime-arena-game/src/server.ts
# Open two tabs at http://127.0.0.1:8095/
bun test examples/realtime-arena-game
```

Demonstrates a playable 2D HTML5 Canvas arena game running at 30Hz over native `Bun.serve` WebSockets with live OpenFeature balance changes mid-match. See [Realtime & Games](/docs/realtime-and-games).

### 6. $5/month VPS Deployment Kit (`examples/vps-5-dollar-deploy`)

```bash
# Terminal 1: Backend (ACCESS_MODE=direct locally)
bun run examples/vps-5-dollar-deploy/src/server.ts

# Terminal 2: Full-stack BFF + Tasks UI
bun run examples/vps-5-dollar-deploy/src/bff-app.ts
# Open http://127.0.0.1:3000/

bun test examples/vps-5-dollar-deploy
```

Includes production-ready `deploy/setup-vps.sh`, `deploy/cakebase.service`, `deploy/Caddyfile`, `deploy/backup-to-s3.sh`, and `deploy/docker-compose.vps.yml`. See the [$5/month VPS Runbook](/docs/deploy-5-dollar-vps).

### 7. Electron Sidecar Desktop App (`examples/electron-sidecar-app`)

```bash
bun run --cwd examples/electron-sidecar-app build:sidecar
bun test examples/electron-sidecar-app
```

Electron embeds Node.js rather than Bun, so Cakebase runs as a compiled Bun 1.5 AOT sidecar spawned by Electron Main on `PORT=0` with `ACCESS_MODE=proxy_only`, a random per-launch `CAKEBASE_PROXY_SECRET`, and `safeStorage` key encryption — completely avoiding `electron-rebuild` native-addon pain (`better-sqlite3`, `sharp`, `argon2`).

### 8. In-Process Bun Desktop App (`examples/bun-desktop-app`)

```bash
bun run examples/bun-desktop-app/src/desktop.ts
# Preview UI: http://127.0.0.1:8096/
bun test examples/bun-desktop-app
```

Runs `createCakebase()` **100% in-process** inside a Bun-native desktop shell (**Electrobun** `BrowserWindow` for native OS windows, plus a Tauri `externalBin` comparison config). Its E2E test launches Bun 1.5's built-in headless **`Bun.WebView`**, creates a task via the real DOM, reloads the page, and verifies SQLite persistence with zero Playwright dependency.
