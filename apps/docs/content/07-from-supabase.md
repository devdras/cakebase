---
title: Migrating from Supabase
section: Migrations
slug: from-supabase
summary: Concept mapping table from Supabase to Cakebase, replacing Postgres triggers and Edge Functions with durable workflows, and walkthroughs of Slack Clone and SaaS Starter.
order: 7
---

Supabase bundles 10+ Docker containers (Postgres, GoTrue, PostgREST, Realtime, Storage, Studio, Kong, etc.). Cakebase delivers the same developer capabilities in a **single Bun 1.5 process** locally (zero Docker!) while staying horizontally scalable on Postgres, Redis/Valkey, and S3 in production.

## Concept Mapping Table

| Supabase                                     | Cakebase                                                                                          | Key Improvement                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Docker Compose (10+ services)                | Single Bun 1.5 process / 66 MB AOT binary                                                         | Zero-friction local startup & $5 VPS hosting                 |
| Public anon key exposed in browser           | `ACCESS_MODE=proxy_only` + `@cakebase/sdk/proxy`                                                  | `x-cakebase-proxy-secret` never reaches the browser          |
| GoTrue Auth + custom MFA tables              | Built-in Argon2id, branch-scoped JWT, rotating refresh, TOTP, OAuth2/PKCE, WebAuthn, S2S API keys | Reuse-family revocation & branch isolation out of the box    |
| Postgres RLS SQL policies                    | Sandboxed AST RLS (`row.org_id in auth.orgIds \|\| hasRole('admin')`)                             | Portable across SQLite, Postgres, and MySQL                  |
| Database triggers + Edge Functions           | Explicit `defineRpc` & durable `defineWorkflow`                                                   | No hidden triggers; built-in retries, sleep, and event waits |
| Phoenix Realtime server                      | Native `Bun.serve` WebSockets (`/ws/realtime`) + SSE                                              | `branchTopic()` prevents cross-branch leaks                  |
| Supabase Storage + `sharp`                   | `Bun.s3` / local FS + ClamAV quarantine (`423`) + native `Bun.Image`                              | Zero `sharp` native build issues                             |
| Third-party LaunchDarkly / Userlane / AI SDK | Built-in OpenFeature OFREP, Onboarding Tours, AI Gateway                                          | One runtime, one bill, unified telemetry                     |

## Replacing Triggers & Edge Functions with Durable Workflows

A common Supabase pattern chains Postgres triggers -> `pg_net` -> Edge Functions -> cron jobs for things like trial expiration or Stripe webhooks. Failures in the middle of that chain are notoriously hard to debug.

In Cakebase, you model the entire lifecycle as **one readable `defineWorkflow`**:

1. `step.run(...)` executes side effects once and memoizes the result in `queue.db`.
2. `step.sleep(...)` suspends durably across restarts for minutes, days, or weeks.
3. `step.waitForEvent(...)` pauses until an explicit RPC (like `completeCheckoutWebhook`) emits the matching event (`stripe/invoice.paid`).

If a step throws, Cakebase retries it automatically with backoff and routes exhausted runs to the Dead-Letter Queue (DLQ) visible in `/_admin`.

## Walkthrough 1: Slack Clone (`examples/supabase-slack-clone`)

Replaces the Supabase Slack Clone with a private BFF topology:

- **Private backend (`:8093`):** Runs with `ACCESS_MODE=proxy_only`. Direct browser requests fail with `403`.
- **BFF proxy (`:3003`):** Uses `@cakebase/sdk/proxy` (`createNextProxy`) to forward `/api/cakebase/*` and inject `x-cakebase-proxy-secret` server-side.
- **Multi-tenant AST RLS:**
  ```text
  row.org_id in auth.orgIds || hasRole('admin')
  ```
- **Native WebSocket chat:** `/ws/chat/:channelId` scoped by `branchTopic()`.
- **Idempotency:** Duplicate sends are safely deduplicated via the `Idempotency-Key` header.

Run and verify:

```bash
bun run examples/supabase-slack-clone/src/server.ts
# BFF + Dark Chat SPA: http://127.0.0.1:3003
bun test examples/supabase-slack-clone
```

## Walkthrough 2: SaaS Starter (`examples/supabase-saas-starter`)

Replaces `vercel/nextjs-subscription-payments` / Supabase + Stripe SaaS Starter in a single process (`:8094`):

- **Auth stack:** Argon2id passwords, TOTP MFA, rotating refresh tokens with reuse-family revocation, and S2S API keys.
- **Durable billing lifecycle:** `subscriptionLifecycle` workflow (`step.run` -> `step.sleep` -> `step.waitForEvent("stripe/invoice.paid")`), resumed by explicit `completeCheckoutWebhook` RPC.
- **Avatar pipeline:** Magic-byte validation -> quarantine `423` -> ClamAV TCP scan -> native `Bun.Image` WebP resize.
- **AI Gateway:** Versioned `"copilot"` prompt with hard per-tenant token budget caps (`429` returned _before_ calling upstream providers).
- **Feature flags + auto-rollback:** OpenFeature OFREP flags with an OTLP 5xx alert rule that automatically rolls back `ai_assistant`.
- **Onboarding tours:** `"welcome-saas"` tour served via `/v1/tours/active`.

Run and verify:

```bash
bun run examples/supabase-saas-starter/src/server.ts
# SaaS Starter: http://127.0.0.1:8094
bun test examples/supabase-saas-starter
```
