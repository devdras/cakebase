---
title: Gotchas & Troubleshooting
section: Operations
slug: gotchas
summary: Scannable Symptom -> Cause -> Fix guide for the 16 most common Cakebase and Bun 1.5 gotchas.
order: 11
---

A quick **Symptom -> Cause -> Fix** reference for the 16 real gotchas in Cakebase and Bun 1.5.

## 1. `ACCESS_MODE=proxy_only` Returns `403`

- **Symptom:** Direct browser or `curl` calls to `/v1/*` return `403`, or CORS rejects requests.
- **Cause:** `proxy_only` requires `x-cakebase-proxy-secret`; `direct` mode checks `ALLOWED_ORIGINS` strictly.
- **Fix:** Route traffic through `@cakebase/sdk/proxy`, or set `ACCESS_MODE=direct` with exact `ALLOWED_ORIGINS`.

## 2. JWT `branch` Claim Mismatch (`401`)

- **Symptom:** A valid JWT from `staging` returns `401` on `main`.
- **Cause:** JWTs embed the `branch` claim to block cross-branch token replay.
- **Fix:** Re-authenticate on the target branch or send a matching `x-cakebase-branch` header.

## 3. Non-`main` Branches Trap Emails & Disable Cron

- **Symptom:** Outbound emails/webhooks never arrive and cron jobs never fire on `feat-*` branches.
- **Cause:** Non-`main` branches are leak-proof: payloads go to `_cakebase_branch_sink` and cron is disabled.
- **Fix:** Inspect trapped payloads in `_cakebase_branch_sink` or `/_admin`. Real delivery runs on `main`.

## 4. Storage `423 Locked` or `403 Forbidden`

- **Symptom:** Downloading a newly uploaded file returns `423` or `403`.
- **Cause:** Quarantine-first ClamAV scanning blocks downloads until clean (`423` = pending, `403` = infected).
- **Fix:** Wait for scan status `clean` before requesting the download URL.

## 5. `Bun.Image` Positional `resize(w, h)` & Pre-Decode Metadata

- **Symptom:** `img.resize({ width: 320 })` fails, `.width`/`.height` return `-1`, or `/v1/storage/render` rejects unsigned URLs.
- **Cause:** Bun 1.5 `resize(width, height, options?)` uses positional arguments; metadata is `-1` before `await img.metadata()`; HMAC `sig` blocks resize amplification.
- **Fix:** Await `img.metadata()` first, pass positional `img.resize(w, h)`, and configure `renderSigningSecret`.

## 6. Durable Workflow Replay Determinism

- **Symptom:** Duplicate emails/rows or changing UUIDs after `step.sleep()` or restart.
- **Cause:** Workflows replay `run(ctx, step)` from the top and return cached results only for `step.run(...)`.
- **Fix:** Wrap every side effect (`Date.now()`, `crypto.randomUUID()`, HTTP, DB writes) inside `step.run("stable-id", async () => ...)`.

## 7. `bun compile` Defaults to `NODE_ENV=production`

- **Symptom:** Compiled binary exits demanding `CAKEBASE_MASTER_KEY`, and `/_mcp/dev` stays disabled.
- **Cause:** `bun compile` sets `NODE_ENV=production`, which requires `CAKEBASE_MASTER_KEY` and hard-blocks Dev MCP.
- **Fix:** Pass `CAKEBASE_MASTER_KEY=$(openssl rand -hex 32)` at runtime. Do not run Dev MCP in production binaries.

## 8. Reverse-Proxy SSE Buffering

- **Symptom:** `/v1/realtime/collections/:name` or `/_admin/api/logs/stream` looks frozen until closed.
- **Cause:** Proxies buffer chunked responses by default.
- **Fix:** Set `flush_interval -1` in Caddy, or `proxy_buffering off;` in Nginx.

## 9. Multi-Replica SQLite Split-Brain

- **Symptom:** Lock errors or diverging state across multiple `--role=api`/`worker` processes.
- **Cause:** Local 3-file SQLite is single-disk only (`--role=all`).
- **Fix:** Switch to Postgres (`CAKEBASE_DATABASE_URL=postgres://...`), Redis/Valkey, and S3/R2.

## 10. `<branch>.localhost` DNS & macOS `/var` -> `/private/var`

- **Symptom:** Worktree daemon lookup misses or a client fails to resolve `feat-x.localhost`.
- **Cause:** macOS symlinks `/var` to `/private/var`, and some minimal HTTP clients skip `*.localhost` resolution.
- **Fix:** Cakebase uses `realpathSync`. If needed, call `http://127.0.0.1:8080` with `x-cakebase-branch: <branch>`.

## 11. `SecretScopeError` (`build_public` vs `runtime_secret`)

- **Symptom:** Reading a secret throws `SecretScopeError`.
- **Cause:** Build steps cannot read `runtime_secret` keys to prevent secret leaks in frontend bundles.
- **Fix:** Use `--scope=build_public` for public values or pass `--allowed-scopes=runtime_secret` only at runtime.

## 12. `:memory:` SQLite Ignores WAL Mode

- **Symptom:** Concurrency tests serialize unexpectedly on `:memory:`.
- **Cause:** SQLite silently ignores `PRAGMA journal_mode = WAL` on in-memory databases.
- **Fix:** Use a temp directory file path (`mkdtempSync`) when testing WAL or `VACUUM INTO`.

## 13. Bun 1.5 `bun test` Requires `await` on Async Matchers

- **Symptom:** `expect(asyncFn()).rejects.toThrow()` falsely passes or warns about unhandled rejections.
- **Cause:** In Bun 1.5, `.rejects` and `.resolves` assertions must be awaited.
- **Fix:** Always write `await expect(asyncFn()).rejects.toThrow()`.

## 14. Route Specificity & Wildcard Shadowing

- **Symptom:** A catch-all `/_admin/*` route intercepts `/_admin/api/*`.
- **Cause:** Broad wildcards at the same depth can shadow each other.
- **Fix:** Register explicit static/param prefixes instead of stacking broad wildcards.

## 15. WebSocket Cross-Branch Leaks

- **Symptom:** Events from `feat-ui` appear in `main` browser tabs.
- **Cause:** Subscribing directly to raw strings like `"room:1"` bypasses branch/tenant scoping.
- **Fix:** Always compute topics with `branchTopic(ws.data.requestContext, channel)`.

## 16. `AlertEngine` Rule ID Conflicts on Cloned `logs.db`

- **Symptom:** Cloned branch snapshots collide on existing alert rule IDs.
- **Cause:** Cloning `logs.db` copies existing alert rule rows verbatim.
- **Fix:** Generate unique rule IDs per branch when seeding alerts after a clone.
