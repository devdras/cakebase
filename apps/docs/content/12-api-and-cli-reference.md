---
title: API & CLI Reference
section: Operations
slug: reference
summary: Lookup tables for cakebase CLI commands, HTTP/SSE/WS routes, environment variables, @cakebase/sdk exports, and Bun 1.5 native tooling.
order: 12
---

Pure lookup tables for the Cakebase CLI, HTTP/SSE/WebSocket routes, environment variables, SDK exports, and Bun 1.5 monorepo tooling.

## CLI Commands

| Command                              | Flags                                                                                        |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `cakebase serve`                     | `[--role=all\|api\|worker\|admin] [--port=8080] [--host=127.0.0.1] [--data-dir=./.cakebase]` |
| `cakebase dev`                       | `[--port=8080] [--data-dir=./.cakebase]`                                                     |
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

## HTTP, SSE & WebSocket Routes

| Method / Protocol          | Path                                | Purpose                                                                                                                                   |
| -------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`                      | `/healthz`                          | Liveness probe                                                                                                                            |
| `GET`                      | `/readyz`                           | Readiness probe                                                                                                                           |
| `GET`                      | `/_admin`                           | Embedded Admin UI SPA                                                                                                                     |
| `GET`                      | `/_admin/api/collections`           | List effective collections for the active branch (`x-cakebase-branch`)                                                                    |
| `POST`                     | `/_admin/api/collections`           | Create a collection (`name`, `fields[]`, optional `rls`, `mcpExpose`, `indexes`), applies Track 2 migration (`201`)                       |
| `PATCH`                    | `/_admin/api/collections/:name`     | Add new fields (`ALTER TABLE ADD COLUMN`) and update `rls` / `mcpExpose` / `indexes` (`200`)                                              |
| `DELETE`                   | `/_admin/api/collections/:name`     | Drop a dynamic collection table and remove it from `_cakebase_collections` (`200`; blocks `_cakebase_*` with `400` and static with `409`) |
| `GET`                      | `/_admin/api/logs/stream`           | Live SSE log tail                                                                                                                         |
| `GET` / `POST`             | `/_admin/api/flags`                 | List / update OpenFeature flags                                                                                                           |
| `GET` / `POST`             | `/_admin/api/secrets`               | List secret metadata / store secret                                                                                                       |
| `GET`                      | `/_admin/api/i18n/namespaces`       | List i18n namespaces                                                                                                                      |
| `GET`                      | `/_admin/api/branches/diff?a=&b=`   | Diff two branches                                                                                                                         |
| `POST`                     | `/v1/auth/login` / `/register`      | Authenticate / register (`GET /v1/auth/me` for profile)                                                                                   |
| `GET`                      | `/v1/collections`                   | List collection schemas                                                                                                                   |
| `GET` / `POST`             | `/v1/collections/:name`             | List / create records                                                                                                                     |
| `GET` / `PATCH` / `DELETE` | `/v1/collections/:name/:id`         | Read / update / delete a single record                                                                                                    |
| `POST`                     | `/v1/rpc/:name`                     | Invoke an explicit Zod-validated RPC                                                                                                      |
| `POST`                     | `/v1/workflows/:name/trigger`       | Trigger a durable workflow                                                                                                                |
| `POST`                     | `/v1/workflows/events/:event`       | Send an event to resume `step.waitForEvent`                                                                                               |
| `SSE GET`                  | `/v1/realtime/collections/:name`    | Collection change stream                                                                                                                  |
| `WS`                       | `/ws/realtime`                      | Broadcast & channel WebSocket                                                                                                             |
| `POST`                     | `/ofrep/v1/evaluate/flags`          | OpenFeature OFREP flag evaluation (`/:key` for single)                                                                                    |
| `GET`                      | `/v1/i18n/:locale/:namespace`       | Fetch i18n bundle with fallback chain                                                                                                     |
| `GET`                      | `/v1/tours/active`                  | Active onboarding tours                                                                                                                   |
| `POST`                     | `/v1/otlp/logs` / `/v1/otlp/traces` | OTLP ingestion into `logs.db`                                                                                                             |
| `POST`                     | `/v1/telemetry/beacon`              | Browser `navigator.sendBeacon` telemetry                                                                                                  |
| `GET` / `POST`             | `/v1/ai/prompts`                    | Versioned AI Gateway prompts                                                                                                              |
| `GET`                      | `/v1/storage/render`                | Signed `Bun.Image` resize endpoint                                                                                                        |
| `MCP`                      | `/_mcp/dev`                         | Dev MCP (hard-blocked in `NODE_ENV=production`)                                                                                           |
| `MCP`                      | `/_mcp/v1`                          | Prod MCP (`MCP_PROD_ENABLED=true`, JWT + RLS + HITL)                                                                                      |

## Environment Variables & Headers

| Name                    | Default          | Purpose                                          |
| ----------------------- | ---------------- | ------------------------------------------------ |
| `CAKEBASE_DATA_DIR`     | `./.cakebase`    | Directory for SQLite files and `.master.key`     |
| `CAKEBASE_DATABASE_URL` | _(SQLite local)_ | `postgres://` or `mysql://` connection string    |
| `CAKEBASE_PORT`         | `8080`           | Listen port                                      |
| `CAKEBASE_ROLE`         | `all`            | `all`, `api`, `worker`, or `admin`               |
| `CAKEBASE_MASTER_KEY`   | _(auto in dev)_  | Required in `NODE_ENV=production` (64 hex chars) |
| `ACCESS_MODE`           | `direct`         | `proxy_only` or `direct`                         |
| `ALLOWED_ORIGINS`       | —                | Allowed CORS `Origin` values (comma-separated)   |
| `CAKEBASE_URL`          | —                | Upstream URL for `@cakebase/sdk/proxy`           |
| `CAKEBASE_PROXY_SECRET` | —                | Shared secret sent as `x-cakebase-proxy-secret`  |
| `MCP_DEV_ENABLED`       | `false`          | Enable `/_mcp/dev` outside production            |
| `MCP_PROD_ENABLED`      | `false`          | Enable `/_mcp/v1` customer-facing MCP            |
| `NODE_ENV`              | `development`    | `bun compile` defaults to `production`           |
| `x-cakebase-branch`     | `main`           | Request branch context header                    |
| `x-cakebase-tenant`     | —                | Request tenant context header                    |
| `Idempotency-Key`       | —                | Deduplicate retryable mutation requests          |

## `@cakebase/sdk` Exports

| Import Path            | Key Exports                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `@cakebase/sdk`        | Root barrel re-export                                                                                                                     |
| `@cakebase/sdk/server` | `createServerClient`, `CakebaseClientError`, `CakebaseServerClientOptions`                                                                |
| `@cakebase/sdk/proxy`  | `forwardToCakebase`, `createNextProxy`, `createTanStackProxy`, `createSvelteKitHandle`, `createNuxtHandler`, `createSolidStartMiddleware` |
| `@cakebase/sdk/client` | `createBrowserClient`, `createJitteredStream`, `computeJitteredBackoffMs`, `TourOverlayController`                                        |

## Bun 1.5 Native Tooling (Contributors)

| Command                                                        | Purpose                                     |
| -------------------------------------------------------------- | ------------------------------------------- |
| `bun test`                                                     | Run workspace test suite                    |
| `bun check -b`                                                 | Workspace TypeScript typecheck              |
| `bun lint`                                                     | Built-in Bun 1.5 linter                     |
| `bun fmt` / `bun fmt --check`                                  | Format / check formatting                   |
| `bun compile packages/core/src/cli.ts --outfile dist/cakebase` | Compile 66 MB standalone production binary  |
| `bun run build:ui`                                             | Build & embed `apps/admin-ui`               |
| `bun run build:docs`                                           | Build `apps/docs` via `Bun.markdown.html()` |
