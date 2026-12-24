# Cakebase

A **Bun 1.5 native**, single-binary Backend-as-a-Service (BaaS) and composable backend library (`createCakebase()`).

- **Dual-Mode:** Run `cakebase dev` / `cakebase serve` as a standalone appliance, or import `createCakebase()` to statically bundle typed RPCs (`defineRpc`) and durable workflows (`defineWorkflow`) into one executable.
- **Zero External Tooling:** Built directly on `Bun.serve`, `Bun.SQL`, `Bun.s3`, `Bun.redis`, `Bun.password`, `Bun.Image`, `Bun.markdown.html()`, `bun:sqlite`, `bun check`, `bun lint`, `bun fmt`, and `bun compile` (**66 MB AOT binary**).
- **3-File Local WAL SQLite:** Isolates `app.db`, `queue.db`, and `logs.db` so metrics and queues never lock application CRUD.
- **Leak-Proof Branching:** First-class `tenantId` & `branch` context, CoW database branches, trapped emails/webhooks (`_cakebase_branch_sink`), and disabled cron on non-`main` branches.
- **AI & Proxy Ready:** `ACCESS_MODE=proxy_only|direct`, `@cakebase/sdk/proxy` adapters (Next.js 16 `proxy.ts`, TanStack Start, SvelteKit, Nuxt, SolidStart), AI Gateway token caps, and Dual-Mode MCP (`/_mcp/dev`, `/_mcp/v1`) with hard kill switches.

## Quickstart & Bun 1.5 Native Commands

```bash
# Run workspace tests
bun test

# Typecheck, lint, and format (zero external tools)
bun run typecheck        # bun check -b
bun lint                 # Built-in Bun 1.5 linter
bun fmt --check          # Built-in Bun 1.5 formatter

# Build & run the zero-dependency docs site (http://127.0.0.1:4173)
bun run build:docs
bun run --cwd apps/docs dev

# Build the embedded Admin UI
bun run build:ui

# Compile standalone 66 MB AOT binary
bun run build:binary     # bun compile packages/core/src/cli.ts --outfile dist/cakebase
```

> **Note:** `bun compile` defaults to `NODE_ENV=production`. Set `CAKEBASE_MASTER_KEY=$(openssl rand -hex 32)` when launching the compiled binary.

## Download Prebuilt Binaries

Prebuilt binaries for **Linux** (`x64`, `arm64`), **macOS** (`Apple Silicon / darwin-arm64`), and **Windows** (`x64`) are published on [GitHub Releases](https://github.com/devdras/cakebase/releases):

```bash
# macOS (Apple Silicon) / Linux (x64, arm64)
# Replace TAG (e.g. v0.1.0) and TARGET (darwin-arm64, linux-x64, linux-arm64)
curl -fsSL "https://github.com/devdras/cakebase/releases/latest/download/cakebase-v0.1.0-darwin-arm64.tar.gz" | tar -xz
./cakebase --version
```

```powershell
# Windows (x64)
Invoke-WebRequest -Uri "https://github.com/devdras/cakebase/releases/latest/download/cakebase-v0.1.0-windows-x64.zip" -OutFile cakebase.zip
Expand-Archive cakebase.zip -DestinationPath . -Force
.\cakebase.exe --version
```

Verify downloads against `checksums.txt` attached to each release.

## Documentation Site

`apps/docs` has **zero external dependencies** — all 12 Markdown guides are rendered natively with `Bun.markdown.html()`, bundled with `Bun.build()`, and served by `Bun.serve()`:

```bash
bun run --cwd apps/docs dev
# Open http://127.0.0.1:4173
```

## Examples (`examples/`)

| Example                                                                              | Description                                                                                                      | Run Command                                                |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [`examples/pocketbase-beszel-monitor`](examples/pocketbase-beszel-monitor/README.md) | Beszel server monitoring hub redo (Library Mode, 3-file SQLite, OTLP `logs.db`, alerts)                          | `bun run examples/pocketbase-beszel-monitor/src/server.ts` |
| [`examples/pocketbase-realtime-blog`](examples/pocketbase-realtime-blog/README.md)   | Realtime Blog + Media CMS redo (Appliance Mode, AST RLS, ClamAV, `Bun.Image` WebP, i18n)                         | `bun run examples/pocketbase-realtime-blog/src/server.ts`  |
| [`examples/supabase-slack-clone`](examples/supabase-slack-clone/README.md)           | Multi-tenant Slack clone (`proxy_only` BFF, org AST RLS, `/ws/chat/:channelId`, `Idempotency-Key`)               | `bun run examples/supabase-slack-clone/src/server.ts`      |
| [`examples/supabase-saas-starter`](examples/supabase-saas-starter/README.md)         | SaaS Starter redo (Argon2id/TOTP, durable billing workflow, AI budget caps, OpenFeature rollback)                | `bun run examples/supabase-saas-starter/src/server.ts`     |
| [`examples/realtime-arena-game`](examples/realtime-arena-game/README.md)             | Neon Orb Arena multiplayer game (30Hz server-authoritative WS, live flag tuning, durable XP workflow)            | `bun run examples/realtime-arena-game/src/server.ts`       |
| [`examples/vps-5-dollar-deploy`](examples/vps-5-dollar-deploy/README.md)             | Full-stack $5/mo VPS kit (hardened `systemd`, `Caddyfile`, SSH tunnel `/_admin`, `VACUUM INTO` S3/R2 backups)    | `bun run examples/vps-5-dollar-deploy/src/server.ts`       |
| [`examples/electron-sidecar-app`](examples/electron-sidecar-app/README.md)           | Electron Notes app with compiled AOT sidecar (`proxy_only`, `safeStorage`, IPC preload, zero `electron-rebuild`) | `bun test examples/electron-sidecar-app`                   |
| [`examples/bun-desktop-app`](examples/bun-desktop-app/README.md)                     | In-process Library Mode desktop app (Electrobun native window + Tauri config + `Bun.WebView` headless E2E)       | `bun run examples/bun-desktop-app/src/desktop.ts`          |

## Deploying on a $5/month VPS

See [`examples/vps-5-dollar-deploy/README.md`](examples/vps-5-dollar-deploy/README.md) for the complete runbook using the **66 MB AOT binary**, hardened `systemd`, Caddy auto-HTTPS (`flush_interval -1`), Tailscale/SSH-tunneled `/_admin`, and nightly hot `VACUUM INTO` backups to S3 or Cloudflare R2.

## Architecture Overview

| Package                  | Responsibility                                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core`          | `createCakebase()` entrypoint, config loader, CLI (`dev`, `serve`, `migrate`, `branch`, `link`, `pull`, `promote`, `secrets`, `mcp`) |
| `packages/db`            | `Bun.SQL` adapter + 3-file local `bun:sqlite`, 2-track migrations, CoW branching, `VACUUM INTO` backups                              |
| `packages/secrets`       | Envelope-encrypted vault (AES-256-GCM), `build_public` vs `runtime_secret` scopes                                                    |
| `packages/storage`       | `Bun.s3` + local FS, magic-byte validation, ClamAV quarantine (`423`), `Bun.Image` WebP pipeline                                     |
| `packages/queue`         | Durable queue, retries, DLQ, cron leases, Inngest-style `workflow_steps` memoization                                                 |
| `packages/rpc`           | `defineRpc` and `defineWorkflow` with Zod/Standard Schema                                                                            |
| `packages/auth`          | Argon2id, branch-scoped JWT, rotating refresh tokens, OAuth2/PKCE, WebAuthn, TOTP, AST RLS                                           |
| `packages/product`       | OpenFeature OFREP flags, SSE invalidation, `/v1/events/track`, i18n, onboarding tours                                                |
| `packages/observability` | OTLP ingestion, `sendBeacon` telemetry, PII scrubbing, live SSE tail, `AlertEngine` auto-rollback                                    |
| `packages/ai`            | AI Gateway (metering, budget caps, versioned prompts) + Dual-Mode MCP (`/_mcp/dev`, `/_mcp/v1`)                                      |
| `packages/server`        | `Bun.serve` HTTP/SSE/WS router, `ACCESS_MODE`, `ALLOWED_ORIGINS`, `Idempotency-Key`, embedded `/_admin`                              |
| `packages/sdk`           | Isomorphic `@cakebase/sdk` (`/server`, `/proxy`, `/client`)                                                                          |
| `apps/admin-ui`          | Embedded Admin SPA served at `/_admin`                                                                                               |
| `apps/docs`              | Zero-dependency searchable docs site built with `Bun.markdown.html()`                                                                |
