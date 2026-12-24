# Cakebase — Master Architecture Specification

## 1. Overview

**Cakebase** is a Bun-native, single-binary, PocketOne-style Backend-as-a-Service (BaaS) and composable backend library (`createCakebase()`). It boots locally with zero external dependencies, scales horizontally across Postgres/MySQL/Redis/S3, and compiles into a standalone executable via `bun build --compile` with an embedded Admin UI.

### Core Principles

- **Dual-Mode (Appliance + Library):** Run `cakebase dev` / `cakebase serve` as a standalone appliance, OR import `createCakebase()` from `@cakebase/core` to statically bundle your RPCs, workflows, and schemas into one custom executable.
- **Explicit Control Flow:** No database triggers or hidden hooks. All custom logic, background jobs, cron tasks, and Prod MCP tools use one primitive: typed Bun RPCs (`defineRpc`) and Inngest-style durable workflows (`defineWorkflow`).
- **AI-First by Design:** Built-in Dual-Mode MCP (Dev + Prod), AI Gateway with token metering/budget caps, and multi-worktree local daemon routing so parallel Claude/Gemini agents never collide.
- **Proxy-First & Direct Access:** Configurable via `ACCESS_MODE=proxy_only|direct` to sit privately behind Next.js/TanStack Start/SvelteKit/Nuxt or serve browser/mobile clients directly.

## 2. Monorepo Layout (Bun Workspaces + Turborepo)

- `packages/core` — `createCakebase()` library entrypoint, config loader, CLI (`cakebase dev`, `serve --role=all|api|worker|admin`, `migrate`, `branch`, `link`, `pull`, `promote`, `export`, `import`), graceful `SIGTERM` shutdown, `tenantId`/`branch` context.
- `packages/db` — Unified `Bun.SQL` adapter (SQLite, Postgres, MySQL) + 3-file local `bun:sqlite` (`app.db`, `queue.db`, `logs.db`), 2-track migration engine (versioned system migrations + declarative JSON/TOML user collection diffs), distributed migration locks, `VACUUM INTO` backups, CoW branching (`COPYFILE_FICLONE` / `VACUUM INTO` / Postgres template / Neon API), LRU branch pool eviction. Optional MSSQL/Oracle external connectors.
- `packages/secrets` — Envelope-encrypted secrets vault (master KEK -> per-project DEK via AES-256-GCM), strict `build_public` vs `runtime_secret` separation, key rotation, audit logging.
- `packages/storage` — `Bun.s3` (S3/R2/MinIO) + local FS adapter with branch-prefixed CoW writes (`branches/<name>/`), magic-byte validation, presigned direct uploads, `Bun.Image` optimization pipeline (WebP/JPEG/PNG negotiation on Linux, `maxPixels`, `autoOrient`, width allowlist/HMAC, `_cache/`), and quarantine-first ClamAV streaming (`INSTREAM` TCP/Unix socket).
- `packages/queue` — Multi-backend durable queue & cron (`queue.db` SQLite, Postgres `SKIP LOCKED`, `Bun.redis`), BullMQ-inspired API, retries, DLQ, distributed cron leases, and Inngest-style durable execution (`workflow_steps` memoization for `step.run`, `step.sleep`, `step.waitForEvent`).
- `packages/rpc` — `@cakebase/fn` (`defineRpc`, `defineWorkflow` with Zod/Standard Schema), static + dynamic loader, in-process / Bun `Worker` execution with per-RPC timeouts, and typed client codegen.
- `packages/auth` — `Bun.password` (Argon2id), JWT (with `branch` claim) + rotating refresh tokens, OAuth2/OIDC, WebAuthn/Passkeys, TOTP, multi-tenant orgs, S2S API keys, sandboxed expression RLS engine, Turnstile hook, localized email templates (trapped in branch sink on non-`main` branches).
- `packages/product` — OpenFeature OFREP (`/ofrep/v1/evaluate/flags`) + SSE invalidation + `/v1/events/track` + branch flag overrides + cohort-to-branch routing; i18n namespaces/ETag bundles/dev missing-key capture; Userlane-style onboarding tours.
- `packages/observability` — OTLP ingestion (`/v1/otlp/logs`, `/v1/otlp/traces`), browser `sendBeacon` telemetry, pre-storage PII scrubbing, hot `logs.db` + SSE live tail, real-time & scheduled alert engine (with OpenFeature auto-rollback action), optional cold Parquet/DataFusion addon (`addons/analytics-rs` via `napi-rs`).
- `packages/ai` — AI Gateway (provider routing/fallbacks for Gemini/Claude/OpenAI/local, tenant token metering, hard budget caps, versioned prompts) + `@modelcontextprotocol/sdk` Dual-Mode MCP (`/_mcp/dev` + `cakebase mcp stdio`; `/_mcp/v1` opt-in Prod MCP with OAuth/JWT + RLS + HITL via `step.waitForEvent`).
- `packages/server` — `Bun.serve` HTTP/WS/SSE router, embedded Admin UI (`/_admin` via static file imports), PocketOne-style hostname/branch routing, `ACCESS_MODE=proxy_only|direct`, `ALLOWED_ORIGINS` strict CORS/Origin enforcement, `Idempotency-Key` middleware, `/healthz` & `/readyz`.
- `apps/admin-ui` — Embedded Admin SPA (Svelte 5 or SolidJS) with branch switcher, collections, auth/orgs, queues/workflows/DLQ, storage, secrets vault, SSE log viewer, flags, tours, i18n, and custom `uPlot` dashboards.
- `packages/sdk` — Isomorphic `@cakebase/sdk` (`/server`, `/proxy` for Next.js 16 `proxy.ts`, TanStack Start, SvelteKit, Nuxt, SolidStart; `/client` with TanStack Query `queryOptions`/`mutationOptions`, jittered WS/SSE reconnect, `sendBeacon`, tour overlay).
- `packages/control-plane` — (Phase 4) Managed Cloud orchestrator dogfooded on Cakebase (physically isolated from customer data plane), driving Fly Machines (`sit`/`uat`/`preprod`/`prod`), Fly Sprites (ephemeral PR previews + idle hibernation), Kubernetes/BYOC, and single-use microVM frontend builds.

## 3. Packaging & Docker Strategy

- **Single-File Binary:** `bun build --compile` (~95–110 MB, zero external runtime dependencies).
- **Docker Images:**
  - `cakebase:latest` (`gcr.io/distroless/cc-debian12` or `oven/bun:alpine`, ~115–130 MB) — full single-container BaaS + Admin UI + Bun RPCs.
  - `docker-compose.yml` — Multi-container reference stack (stateless `api` replicas, `worker` container, `clamd` sidecar, Postgres, Redis, private `admin` replica).
