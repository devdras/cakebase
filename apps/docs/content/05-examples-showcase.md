---
title: Examples Showcase
section: Examples
slug: examples-showcase
summary: Compare and run all 8 tested Cakebase example apps covering PocketBase and Supabase migrations, realtime games, desktop apps, and $5 VPS deployment.
order: 5
---

Every example in `examples/` is typechecked, linted, and tested against Bun 1.5 with no Docker Compose required.

## All 8 Examples

| Example                              | Mode                         | Port                        | Replaces                              | Highlights                                                                               |
| ------------------------------------ | ---------------------------- | --------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `examples/pocketbase-beszel-monitor` | Library (`createCakebase()`) | `8091`                      | PocketBase Beszel (Go)                | 3-file SQLite, OTLP `logs.db`, `AlertEngine`, dual SSE streams, `bun compile`            |
| `examples/pocketbase-realtime-blog`  | Appliance (`cakebase.toml`)  | `8092`                      | PocketBase Realtime Blog              | Declarative TOML schemas, AST RLS, ClamAV (`423`), `Bun.Image` WebP, i18n                |
| `examples/supabase-slack-clone`      | Proxy-Only BFF               | `3003` (BFF) / `8093` (API) | Supabase Slack Clone                  | `ACCESS_MODE=proxy_only`, `@cakebase/sdk/proxy`, AST org RLS, `/ws/chat/:channelId`      |
| `examples/supabase-saas-starter`     | Library                      | `8094`                      | Supabase + Stripe Starter             | Argon2id + TOTP MFA, durable trial->paid workflow, AI Gateway caps, OpenFeature rollback |
| `examples/realtime-arena-game`       | Library + Native WS          | `8095`                      | Custom Node/Socket.io server          | 30Hz authoritative loop, `branchTopic()`, live OpenFeature tuning, durable XP workflow   |
| `examples/vps-5-dollar-deploy`       | Full-Stack Kit               | `3000` (BFF) / `8080` (API) | Managed PaaS / multi-container stack  | `systemd` unit, `Caddyfile`, SSH tunnel `/_admin`, `VACUUM INTO` S3/R2 backups           |
| `examples/electron-sidecar-app`      | Electron + AOT Sidecar       | `PORT=0` (ephemeral)        | `better-sqlite3` / `electron-rebuild` | Compiled sidecar, `proxy_only`, per-launch `proxySecret`, `safeStorage`, WAL persistence |
| `examples/bun-desktop-app`           | In-Process Library + Desktop | `8096` (or `0`)             | Electron / Node.js desktop stack      | In-process `createCakebase()`, Electrobun `BrowserWindow`, Tauri config, `Bun.WebView`   |

## Run & Test Commands

```bash
# 1. Beszel Server Monitor
bun run examples/pocketbase-beszel-monitor/src/server.ts
bun test examples/pocketbase-beszel-monitor

# 2. Realtime Blog + Media CMS
bun run examples/pocketbase-realtime-blog/src/server.ts
bun test examples/pocketbase-realtime-blog

# 3. Slack Clone (Proxy-Only BFF)
bun run examples/supabase-slack-clone/src/server.ts
bun test examples/supabase-slack-clone

# 4. SaaS Starter
bun run examples/supabase-saas-starter/src/server.ts
bun test examples/supabase-saas-starter

# 5. Neon Orb Arena (30Hz Multiplayer Game)
bun run examples/realtime-arena-game/src/server.ts
bun test examples/realtime-arena-game

# 6. $5/month VPS Deployment Kit (API + BFF)
bun run examples/vps-5-dollar-deploy/src/server.ts
bun run examples/vps-5-dollar-deploy/src/bff-app.ts
bun test examples/vps-5-dollar-deploy

# 7. Electron Sidecar Desktop App
bun run --cwd examples/electron-sidecar-app build:sidecar
bun test examples/electron-sidecar-app

# 8. In-Process Bun Desktop App (Electrobun / Tauri)
bun run examples/bun-desktop-app/src/desktop.ts
bun test examples/bun-desktop-app
```

See [PocketBase Migration](/docs/from-pocketbase), [Supabase Migration](/docs/from-supabase), [Realtime & Games](/docs/realtime-and-games), and the [$5/month VPS Runbook](/docs/deploy-5-dollar-vps) for targeted walkthroughs.
