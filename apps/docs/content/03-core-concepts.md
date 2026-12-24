---
title: Core Concepts
section: Start Here
slug: core-concepts
summary: Understand Cakebase's 3-file WAL SQLite layout, tenant and branch request context, leak-proof CoW branching, multi-worktree dev daemon, and 2-track migrations.
order: 3
---

Cakebase keeps its runtime model intentionally small: three isolated SQLite files, explicit request context headers, and copy-on-write database branches.

## 3-File WAL SQLite Isolation

Every branch stores data in three separate WAL-mode SQLite files (plus `secrets.db` for encrypted keys):

| File       | Responsibility                                  | Why Isolated                                     |
| ---------- | ----------------------------------------------- | ------------------------------------------------ |
| `app.db`   | Collections, auth users, sessions, flags, i18n  | Hot CRUD reads/writes stay fast and uncontended  |
| `queue.db` | Background jobs, workflow runs, memoized steps  | Heavy worker polling never blocks API writes     |
| `logs.db`  | OTLP logs, traces, metrics, alert rules, panels | Log ingestion bursts never bloat application I/O |

When scaling horizontally, set `CAKEBASE_DATABASE_URL` to a `postgres://` or `mysql://` URL — see [Deploy on a $5/month VPS](/docs/deploy-5-dollar-vps#when-to-scale-beyond-sqlite).

## `tenantId` & `branch` Request Context

Every HTTP and WebSocket request resolves a `{ tenantId, branch }` context before hitting storage, auth, or realtime:

- `x-cakebase-branch` selects the branch (defaults to `main`).
- `x-cakebase-tenant` scopes queries and realtime topics to a tenant.
- JWTs embed the `branch` claim so a token minted on `staging` cannot be replayed against `main`.

## Copy-on-Write Branching & Leak-Proof Branches

Create isolated branches in milliseconds with CoW snapshots of the database files:

```bash
cakebase branch create feat-billing --from=main
cakebase branch diff main feat-billing
cakebase branch delete feat-billing
```

Every non-`main` branch is **leak-proof by default**:

- Outbound emails and webhooks are trapped in `_cakebase_branch_sink` instead of hitting external providers.
- Recurring cron workflows are disabled on non-`main` branches.
- Inspect trapped payloads in the Admin UI (`/_admin`) or by querying `_cakebase_branch_sink`.

## Multi-Worktree `cakebase dev`

Running `cakebase dev` in separate Git worktrees shares one lightweight daemon, routes each worktree to its own branch, and avoids port conflicts across parallel feature branches.

## 2-Track Migrations

Cakebase separates schema evolution into two predictable tracks:

1. **Admin UI & declarative schemas** — Create collections visually in `/_admin` (stored per-branch in `_cakebase_collections`) or declaratively in `collections/*.toml` / `.json` (validated via `parseCollectionSchema()` and applied idempotently with pre-migration `VACUUM INTO` backups and lock files).
2. **Dry-run & promotion** — Preview plans safely with `cakebase migrate --dry-run --branch=main` and promote diffs across environments with `cakebase promote` (see [Local to Hosted](/docs/local-to-hosted)).
