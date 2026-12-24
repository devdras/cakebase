---
title: Core Concepts
section: Core Concepts
slug: core-concepts
summary: 3-file WAL SQLite architecture, first-class tenantId and branch context, CoW branching, leak-proof branches, worktree dev daemon, and 2-track migrations.
order: 3
---

Cakebase is built around five foundational primitives that make local development effortless, multi-branch AI agent workflows safe, and single-node deployments remarkably resilient.

## 1. 3-File WAL SQLite Architecture

Traditional SQLite BaaS engines cram user records, background job queues, and high-volume request logs into a single database file. Under write bursts, metrics or log ingestion locks out user CRUD.

Cakebase splits local storage into **three isolated WAL-mode SQLite databases** per branch:

| File       | Responsibility                                                     | Why It's Isolated                                         |
| ---------- | ------------------------------------------------------------------ | --------------------------------------------------------- |
| `app.db`   | Collections, user records, auth, orgs, API keys, schema metadata   | Keeps transactional app reads/writes fast and uncontended |
| `queue.db` | Durable job queue, DLQ, cron leases, `workflow_steps` memoization  | Heavy retry/polling loops never block API CRUD            |
| `logs.db`  | OTLP logs, traces, browser `sendBeacon` telemetry, alert snapshots | High-frequency telemetry ingestion never stalls `app.db`  |

Secrets live separately in the encrypted vault (`secrets.db`), protected by envelope encryption (master KEK -> per-project DEK using AES-256-GCM).

> **Note:** In-memory `:memory:` SQLite silently ignores `PRAGMA journal_mode = WAL`. Always use a real file path in tests or benchmarks that rely on WAL concurrency.

## 2. First-Class `tenantId` & `branch` Context

Every request entering Cakebase carries a normalized `RequestContext` containing `tenantId` and `branch`. This context is propagated consistently across:

- **Database** — Routes to the matching branch database pool (with LRU eviction via `maxOpenBranches` and `idleTtlMs`).
- **Storage** — Prefixes object keys under `branches/<name>/` for copy-on-write isolation.
- **Auth** — Embeds the `branch` claim directly inside JWTs so a staging token cannot be replayed against `main`.
- **Realtime** — Scopes SSE and WebSocket topics via `branchTopic(ctx, channel)` so branches never cross-talk.
- **Queues & Logs** — Tags jobs, workflow executions, and OTLP logs with the originating branch and tenant.

## 3. Copy-on-Write (CoW) Database Branching

Creating a database branch is instantaneous and safe:

```bash
cakebase branch create feat-billing --from=main
cakebase branch list
cakebase branch diff main feat-billing
cakebase branch delete feat-billing
```

Under the hood, Cakebase picks the best branching strategy for your dialect:

- **Local SQLite (APFS / Btrfs / XFS):** Uses `COPYFILE_FICLONE` for near-instant copy-on-write clones, falling back to `VACUUM INTO` for atomic, lock-free snapshots.
- **Postgres:** Supports template-database clones.
- **Neon:** Supports serverless API branching.

## 4. Leak-Proof Non-`main` Branches

Preview branches and developer worktrees should **never** accidentally email real customers or fire production Stripe/Slack webhooks.

On any branch where `branch !== "main"`:

- **Outbound emails & webhooks** are automatically trapped into an internal `_cakebase_branch_sink` table instead of hitting external SMTP or HTTP endpoints.
- **Recurring cron schedules** are disabled by default so preview branches don't double-run daily billing or cleanup jobs.

You can inspect trapped messages in the Admin UI or query the sink during E2E tests to assert email/webhook payloads without sending real network traffic.

## 5. Multi-Worktree Shared `cakebase dev` Daemon

When running multiple Git worktrees in parallel (for example, several AI coding agents working on separate branches), port collisions on `:8080` become painful.

`cakebase dev` solves this with a shared local daemon:

- The first `cakebase dev` process becomes the daemon listening on `127.0.0.1:8080` and writes a discovery lock file (using `realpathSync` to handle macOS `/var` -> `/private/var` symlinks cleanly).
- Subsequent worktrees attach to the existing daemon automatically instead of fighting for port `8080`.
- Requests routed to `<branch>.localhost:8080` automatically target the matching branch context.

## 6. Two-Track Migrations

Cakebase separates internal engine upgrades from your application schema:

1. **System migrations (Track 1):** Versioned internal migrations for auth, queues, workflow steps, secrets, flags, and observability tables. Managed automatically on startup.
2. **User collection migrations (Track 2):** Declarative JSON/TOML diffs computed from your `collections/` directory (or `collections` array in Library Mode).

Preview pending changes safely before applying:

```bash
cakebase migrate --dry-run --branch=main
cakebase migrate --branch=main
```

Export and import full branch state as JSON:

```bash
cakebase export --branch=main --out=export.json
cakebase import export.json --branch=feat-billing
```
