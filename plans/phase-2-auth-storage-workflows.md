# Phase 2: Auth, Storage, `Bun.Image`, Durable Workflows & Bun RPC

## Goal

Production security boundary, `Bun.s3` + `Bun.Image` + ClamAV quarantine pipeline, Inngest-style durable workflows, and explicit Bun RPCs.

## Parallel Workstreams

1. **Auth, RLS & Access Modes (`packages/auth`, `packages/server`):**
   - `Bun.password` (Argon2id), JWT (with `branch` claim) + rotating refresh tokens, OAuth2/OIDC, WebAuthn, TOTP, multi-tenant orgs, S2S API keys, localized email templates (trapped in branch sink on non-`main` branches).
   - Sandboxed expression RLS engine + `Idempotency-Key` middleware.
   - `ACCESS_MODE=proxy_only|direct`, `ALLOWED_ORIGINS` strict CORS/Origin enforcement, optional Turnstile hook.
2. **Storage, `Bun.Image` & ClamAV (`packages/storage`):**
   - `Bun.s3` + local FS adapter with branch-prefixed CoW writes (`branches/<name>/`), magic-byte validation, presigned direct uploads.
   - Image render route (`GET /v1/storage/render/:bucket/*path`) using `Bun.Image` (`maxPixels`, `autoOrient`, WebP/JPEG/PNG negotiation on Linux), width allowlist/HMAC signing, and `_cache/` storage.
   - Quarantine-first ClamAV scanner (raw TCP/Unix socket `INSTREAM` client) refusing downloads until `scan_status = "clean"`.
3. **Durable Queues, Cron & Bun RPC (`packages/queue`, `packages/rpc`):**
   - Multi-backend queue (`queue.db` SQLite, Postgres `SKIP LOCKED`, `Bun.redis`) with BullMQ-inspired API, retries, DLQ, and distributed cron leases.
   - Inngest-style durable execution: `workflow_steps` memoization supporting `step.run`, `step.sleep` (frees worker immediately), and `step.waitForEvent`.
   - `@cakebase/fn` (`defineRpc`, `defineWorkflow`) with Zod validation, static (compiled) + dynamic (appliance) loading, per-RPC timeouts, and typed client codegen.

## Exit Criteria

- E2E test: Upload file -> quarantine -> mock `clamd` scan -> clean -> resize to WebP via `Bun.Image`.
- E2E test: Workflow runs `step.run`, sleeps via `step.sleep`, resumes, and completes without re-running step 1.
