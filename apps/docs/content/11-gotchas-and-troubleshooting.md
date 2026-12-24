---
title: Gotchas & Troubleshooting
section: Operations
slug: gotchas
summary: 16 real engineering gotchas in Cakebase and Bun 1.5 — from 403 proxy_only and 423 ClamAV quarantine to bun compile NODE_ENV=production and SSE proxy buffering.
order: 11
---

A field guide to the **16 most common gotchas** you can hit with Cakebase and Bun 1.5, why each happens, and the exact fix.

## 1. `ACCESS_MODE=proxy_only` Returns `403` to Direct Calls & `ALLOWED_ORIGINS` CORS Mismatches

- **Symptom:** Browser or `curl` calls directly to `https://api.example.com/v1/*` return `403`, or cross-origin browser requests fail CORS checks.
- **Why:** In `proxy_only` mode, Cakebase intentionally rejects requests missing the valid `x-cakebase-proxy-secret` header. In `direct` mode, strict `Origin` matching rejects origins not listed in `ALLOWED_ORIGINS`.
- **Fix:** Route browser traffic through `@cakebase/sdk/proxy` (which injects `x-cakebase-proxy-secret` server-side) or set `ACCESS_MODE=direct` with an exact comma-separated `ALLOWED_ORIGINS`.

## 2. JWT `branch` Claim Mismatch (`401` on Cross-Branch Replay)

- **Symptom:** A valid JWT minted on `staging` or `feat-auth` returns `401` when sent to `main` (or vice versa).
- **Why:** Every JWT embeds the `branch` claim to prevent cross-branch token replay.
- **Fix:** Re-authenticate on the target branch or ensure your `x-cakebase-branch` header matches the branch that issued the token.

## 3. Leak-Proof Non-`main` Branches Trap Emails/Webhooks & Disable Cron

- **Symptom:** Outbound emails or webhooks never arrive on `feat-*` or `staging`, and recurring cron jobs never fire.
- **Why:** Non-`main` branches are leak-proof by design: outbound emails/webhooks are trapped in `_cakebase_branch_sink`, and recurring cron schedules are disabled.
- **Fix:** Inspect trapped payloads in `_cakebase_branch_sink` (or the Admin UI) during testing. Real outbound delivery and cron only run on `main`.

## 4. Storage `423 Locked` (Quarantine Pending) and `403` (Infected)

- **Symptom:** Downloading a freshly uploaded file returns `423 Locked` or `403 Forbidden`.
- **Why:** Cakebase uses quarantine-first ClamAV scanning via `zINSTREAM\0`. Files cannot be served until scanned (`423` = scan pending), and infected files are permanently blocked (`403`).
- **Fix:** Wait for the ClamAV scan worker to mark the object `clean`. In local dev/tests, ensure your scanner or mock scan step completes before requesting the download URL.

## 5. `Bun.Image` Positional `resize(w, h)`, Pre-Decode Metadata, `maxPixels` & HMAC `sig`

- **Symptom:** Calling `img.resize({ width: 320 })` fails, `img.width` / `img.height` return `-1`, huge images are rejected, or `/v1/storage/render` rejects unsigned URLs.
- **Why:** In Bun 1.5, `img.resize(width, height, options?)` takes **positional** arguments, and `.width`/`.height` are `-1` before `await img.metadata()` decodes the header. `maxPixels` blocks decompression bombs, and HMAC `sig` prevents unauthorized resize amplification.
- **Fix:** Always call `const meta = await img.metadata()` first and use `img.resize(w, h)`. Configure `renderSigningSecret` for signed image URLs.

## 6. Durable Workflow Replay Determinism

- **Symptom:** Emails send twice, duplicate rows appear, or random UUIDs change after a workflow wakes from `step.sleep()` or restarts.
- **Why:** Workflows replay their handler from the top on wake/retry, returning cached results only for memoized `step.run(...)` calls.
- **Fix:** Put **every** side effect (DB writes, HTTP calls, `Date.now()`, `crypto.randomUUID()`) strictly inside `ctx.step.run("stable-id", async () => ...)`.

## 7. `bun compile` Defaults to `NODE_ENV=production`

- **Symptom:** A freshly compiled binary refuses to start complaining about `CAKEBASE_MASTER_KEY`, and `/_mcp/dev` stays disabled even with `MCP_DEV_ENABLED=true`.
- **Why:** `bun compile` sets `NODE_ENV=production` automatically (unless `--development` is passed). Production mode requires `CAKEBASE_MASTER_KEY` and **hard-blocks Dev MCP** as a security invariant.
- **Fix:** Pass `CAKEBASE_MASTER_KEY=$(openssl rand -hex 32)` at runtime. Never expect Dev MCP to run inside a production-compiled binary.

## 8. Reverse-Proxy SSE Buffering

- **Symptom:** SSE collection streams (`/v1/realtime/collections/:name`) or live logs (`/_admin/api/logs/stream`) appear frozen until the connection closes.
- **Why:** Reverse proxies buffer chunked responses by default.
- **Fix:** Set `flush_interval -1` in Caddy. In Nginx, set `proxy_buffering off;` and respect `X-Accel-Buffering: no`.

## 9. Single-VPS SQLite vs Horizontal Multi-Replica Scaling

- **Symptom:** Running multiple replicas with `--role=api` and `--role=worker` against local SQLite files causes split-brain state or lock errors.
- **Why:** Local 3-file SQLite lives on a single disk and is meant for `--role=all` on one machine.
- **Fix:** Use Postgres (`CAKEBASE_DATABASE_URL=postgres://...`), Redis/Valkey, and S3/R2 when splitting into multi-replica `--role=api|worker|admin` deployments.

## 10. `<branch>.localhost` DNS Quirks & macOS `/var` -> `/private/var` Symlink

- **Symptom:** Multi-worktree daemon discovery fails to match the same directory path on macOS, or a tool doesn't resolve `feat-x.localhost`.
- **Why:** On macOS, `/var` is a symlink to `/private/var`, so naive string comparison breaks lockfile matching. Some minimal HTTP clients don't resolve `*.localhost` subdomains.
- **Fix:** Cakebase uses `realpathSync` for daemon discovery. If a client won't resolve `<branch>.localhost`, send requests to `http://127.0.0.1:8080` with the `x-cakebase-branch: <branch>` header instead.

## 11. `build_public` vs `runtime_secret` Scope Errors (`SecretScopeError`)

- **Symptom:** Reading a secret during a build step throws `SecretScopeError`.
- **Why:** Cakebase enforces strict separation between `build_public` and `runtime_secret` scopes so server secrets never leak into frontend build artifacts.
- **Fix:** Pass `--allowed-scopes=runtime_secret` only in trusted runtime contexts, or store intentionally public config under `--scope=build_public`.

## 12. `:memory:` SQLite Silently Ignores `PRAGMA journal_mode = WAL`

- **Symptom:** WAL concurrency tests behave like single-writer serialized mode when using `:memory:`.
- **Why:** SQLite does not support WAL on in-memory databases and silently keeps `memory` journal mode.
- **Fix:** Use a temporary directory file path (e.g. `mkdtempSync`) in tests that verify WAL mode or `VACUUM INTO`.

## 13. Bun 1.5 `bun test` Requires `await` on Async Assertions

- **Symptom:** `expect(asyncFn()).rejects.toThrow()` passes erroneously or produces unhandled rejection warnings.
- **Why:** In Bun 1.5, async matchers (`.rejects`, `.resolves`) **must** be awaited.
- **Fix:** Always write `await expect(asyncFn()).rejects.toThrow()`.

## 14. Route Specificity & Wildcard Shadowing

- **Symptom:** A catch-all route like `/_admin/*` catches requests intended for `/_admin/api/*`.
- **Why:** Cakebase's `Router` scores static segments (`+30`), params (`+20`), and wildcards (`+1`), favoring exact/static routes — but overlapping wildcards at the same depth can shadow each other if poorly structured.
- **Fix:** Register explicit static/param prefixes like `/_admin/api/logs/stream` instead of stacking broad wildcards.

## 15. WebSocket Topic Branch Isolation (`branchTopic()`)

- **Symptom:** Realtime broadcasts on `feat-ui` show up in `main` browser tabs.
- **Why:** Subscribing directly to raw strings like `ws.subscribe("room:1")` bypasses branch and tenant scoping.
- **Fix:** Always compute topics with `branchTopic(ws.data.requestContext, channel)`.

## 16. `AlertEngine` Rule ID Conflicts on Cloned `logs.db` & `renderSigningSecret`

- **Symptom:** Cloned branch snapshots collide on existing alert rule IDs, or image resize requests fail signature verification.
- **Why:** Cloning `logs.db` carries over existing alert rule rows, and `/v1/storage/render` requires a signing secret when HMAC enforcement is enabled.
- **Fix:** Generate unique rule IDs per branch when seeding alerts after a clone, and configure `renderSigningSecret` explicitly before calling signed render URLs.
