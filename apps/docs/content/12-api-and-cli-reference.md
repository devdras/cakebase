---
title: API & CLI Reference
section: Operations
slug: reference
summary: Complete reference for cakebase CLI commands, HTTP/SSE/WebSocket endpoints, environment variables, Bun 1.5 native scripts (bun check, bun lint, bun fmt, bun compile), and @cakebase/sdk exports.
order: 12
---

Quick lookup tables for the Cakebase CLI, server endpoints, environment variables, workspace scripts, and SDK packages.

## CLI Command Matrix

Verified against `packages/core/src/cli.ts`:

| Command                              | Flags & Notes                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `cakebase serve`                     | `[--role=all\|api\|worker\|admin] [--port=8080] [--host=127.0.0.1] [--data-dir=./.cakebase]` |
| `cakebase dev`                       | `[--port=8080] [--data-dir=./.cakebase]` — multi-worktree shared daemon                      |
| `cakebase migrate`                   | `[--dry-run] [--branch=main] [--data-dir=./.cakebase]`                                       |
| `cakebase branch list`               | `[--data-dir=./.cakebase]`                                                                   |
| `cakebase branch create <name>`      | `[--from=main] [--data-dir=./.cakebase]`                                                     |
| `cakebase branch delete <name>`      | `[--data-dir=./.cakebase]`                                                                   |
| `cakebase branch diff <a> <b>`       | `[--data-dir=./.cakebase]`                                                                   |
| `cakebase secrets set <key> <value>` | `[--scope=runtime_secret\|build_public] [--branch=main] [--project=default]`                 |
| `cakebase secrets get <key>`         | `[--branch=main] [--project=default] [--allowed-scopes=runtime_secret,build_public]`         |
| `cakebase secrets list`              | `[--branch=main] [--project=default]`                                                        |
| `cakebase secrets delete <key>`      | `[--branch=main] [--project=default]`                                                        |
| `cakebase secrets rotate`            | `[--project=default]`                                                                        |
| `cakebase export`                    | `[--branch=main] [--out=export.json]`                                                        |
| `cakebase import <file.json>`        | `[--branch=main]`                                                                            |
| `cakebase link`                      | `--env <env> --url <url> [--token=<token>] [--branch=main]`                                  |
| `cakebase pull`                      | `[--env=<env>]`                                                                              |
| `cakebase promote`                   | `--from=<branch> --to=<branch> [--dry-run]`                                                  |
| `cakebase mcp stdio`                 | `[--data-dir=./.cakebase]` (blocked when `NODE_ENV=production`)                              |
| `cakebase --help \| --version`       | Print usage or version (`0.1.0`)                                                             |

## HTTP, SSE & WebSocket Endpoints

| Protocol / Method | Path                                | Purpose                                                   |
| ----------------- | ----------------------------------- | --------------------------------------------------------- |
| `GET`             | `/healthz`                          | Liveness probe                                            |
| `GET`             | `/readyz`                           | Readiness probe                                           |
| `GET`             | `/_admin`                           | Embedded Admin UI SPA                                     |
| `GET`             | `/_admin/api/logs/stream`           | Live SSE log tail                                         |
| `GET` / `POST`    | `/_admin/api/flags`                 | List / update OpenFeature flags (broadcasts invalidation) |
| `GET`             | `/_admin/api/secrets?scope=...`     | List secret metadata (no plaintext values returned)       |
| `GET`             | `/_admin/api/i18n/namespaces`       | List i18n namespaces                                      |
| `GET`             | `/_admin/api/branches/diff?a=&b=`   | Schema diff between two branches                          |
| `GET`             | `/v1/collections`                   | List collection schemas                                   |
| `GET` / `POST`    | `/v1/collections/:name`             | List / create records (branch & tenant scoped)            |
| `SSE GET`         | `/v1/realtime/collections/:name`    | PocketBase-style collection change stream                 |
| `WS`              | `/ws/realtime`                      | Supabase-style broadcast & channel WebSocket              |
| `POST`            | `/ofrep/v1/evaluate/flags`          | OpenFeature OFREP flag evaluation                         |
| `POST`            | `/v1/events/track`                  | Product event tracking                                    |
| `GET`             | `/v1/tours/active`                  | Active Userlane-style onboarding tours                    |
| `POST`            | `/v1/otlp/logs` / `/v1/otlp/traces` | OTLP observability ingestion into `logs.db`               |
| `POST`            | `/v1/telemetry/beacon`              | Browser `navigator.sendBeacon` telemetry                  |
| `GET` / `POST`    | `/v1/ai/prompts`                    | Versioned AI Gateway prompts                              |
| `GET`             | `/v1/storage/render`                | `Bun.Image` optimized resize endpoint (WebP/JPEG/PNG)     |
| `MCP`             | `/_mcp/dev`                         | Dev MCP (hard-blocked in `NODE_ENV=production`)           |
| `MCP`             | `/_mcp/v1`                          | Opt-in Prod MCP (JWT + RLS + HITL `step.waitForEvent`)    |

## Environment Variables

Verified against `packages/core/src/config.ts`:

| Variable                | Default                   | Purpose                                                                   |
| ----------------------- | ------------------------- | ------------------------------------------------------------------------- |
| `CAKEBASE_DATA_DIR`     | `./.cakebase`             | Directory storing `app.db`, `queue.db`, `logs.db`, and `.master.key`      |
| `CAKEBASE_DATABASE_URL` | _(SQLite local)_          | `postgres://...` or `mysql://...` connection string (auto-infers dialect) |
| `CAKEBASE_PORT`         | `8080`                    | HTTP/WS listen port                                                       |
| `CAKEBASE_ROLE`         | `all`                     | Process role: `all`, `api`, `worker`, or `admin`                          |
| `CAKEBASE_MASTER_KEY`   | _(auto-generated in dev)_ | **Required in `NODE_ENV=production`** (64 hex chars / 32 bytes)           |
| `ACCESS_MODE`           | `direct`                  | `proxy_only` (requires `x-cakebase-proxy-secret`) or `direct`             |
| `ALLOWED_ORIGINS`       | —                         | Comma-separated list of allowed CORS `Origin` values                      |
| `CAKEBASE_URL`          | —                         | Upstream URL used by `@cakebase/sdk/proxy` in frontend/BFF                |
| `CAKEBASE_PROXY_SECRET` | —                         | Shared secret injected server-side as `x-cakebase-proxy-secret`           |
| `MCP_DEV_ENABLED`       | `false`                   | Enables `/_mcp/dev` outside production (hard-blocked in prod)             |
| `MCP_PROD_ENABLED`      | `false`                   | Enables `/_mcp/v1` customer-facing MCP                                    |
| `NODE_ENV`              | `development`             | `bun compile` defaults to `production`                                    |

## Request Headers

| Header                    | Purpose                                                               |
| ------------------------- | --------------------------------------------------------------------- |
| `x-cakebase-branch`       | Target branch context (defaults to `main`)                            |
| `x-cakebase-tenant`       | Target tenant ID context                                              |
| `x-cakebase-proxy-secret` | Trusted secret injected by `@cakebase/sdk/proxy` in `proxy_only` mode |
| `Idempotency-Key`         | Deduplicates retryable mutations                                      |

## Root Workspace Scripts (Bun 1.5 Native)

From root `package.json`:

```bash
bun test                 # Run workspace tests
bun run typecheck        # bun check -b
bun lint                 # Built-in Bun 1.5 linter
bun format               # bun fmt
bun format:check         # bun fmt --check
bun run build:ui         # Build & embed apps/admin-ui
bun run build:docs       # Build apps/docs via Bun.markdown.html()
bun run build:binary     # bun compile packages/core/src/cli.ts --outfile dist/cakebase
```

## `@cakebase/sdk` Exports

- `@cakebase/sdk` — Root barrel export
- `@cakebase/sdk/server` — Server/BFF HTTP client (`CakebaseClientError`, `CakebaseServerClientOptions`)
- `@cakebase/sdk/proxy` — `forwardToCakebase`, `createNextProxy`, `createTanStackProxy`, `createSvelteKitHandle`, `createNuxtHandler`, `createSolidStartMiddleware`
- `@cakebase/sdk/client` — Browser client, TanStack Query helpers, `computeJitteredBackoffMs`, `sendBeacon`
