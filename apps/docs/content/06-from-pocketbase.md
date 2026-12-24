---
title: Migrating from PocketBase
section: Migrations
slug: from-pocketbase
summary: Concept mapping table from PocketBase to Cakebase, eliminating single-SQLite write contention, replacing JS hooks with typed RPCs/workflows, and walkthroughs of Beszel Monitor and Realtime Blog.
order: 6
---

If you love PocketBase's single-binary simplicity but have hit single-SQLite write contention, untyped Goja JS hooks, or painful horizontal scaling, Cakebase gives you the same zero-dependency developer experience with a TypeScript/Bun 1.5 native architecture.

## Concept Mapping Table

| PocketBase                                | Cakebase                                                                    | Key Improvement                                           |
| ----------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------- |
| Single `data.db` SQLite file              | 3-file WAL SQLite (`app.db`, `queue.db`, `logs.db`)                         | Telemetry/queue writes never lock application CRUD        |
| Goja embedded JS hooks (`onRecordCreate`) | Explicit `defineRpc` & `defineWorkflow`                                     | Full TypeScript types, Zod validation, no hidden triggers |
| PocketBase filter rules                   | Sandboxed AST RLS (`row.author_id == auth.userId`)                          | Strict expression evaluator with org & role helpers       |
| Admin UI SQLite schema changes            | Declarative `collections/*.toml` + 2-track migrations                       | Version-controllable schemas + `--dry-run` diffs          |
| Direct disk file uploads + Go thumbs      | Magic-byte check + ClamAV `423` quarantine + `Bun.Image` WebP               | Safe against spoofed MIME types & malware                 |
| PocketBase SSE (`/api/realtime`)          | SSE (`/v1/realtime/collections/:name`) + native WS (`/ws/realtime`)         | Branch-isolated `branchTopic()` pub/sub                   |
| Single-node only                          | Same codebase scales to Postgres / Redis / S3 (`--role=api\|worker\|admin`) | Clear upgrade path when traffic outgrows one VPS          |

## Eliminating Single-SQLite Lock Contention

In PocketBase, storing high-frequency metrics, logs, or job queue rows in the same SQLite file as user records causes write locks under bursts. Cakebase isolates these workloads into three separate WAL files automatically:

- **`app.db`** handles collections, auth, and transactional CRUD.
- **`queue.db`** handles background jobs, retries, DLQ, cron leases, and workflow steps.
- **`logs.db`** handles OTLP metrics/logs, telemetry beacons, and alert evaluation.

You don't need to configure anything — `createCakebase()` and `cakebase dev` create all three files automatically.

## Replacing JS Hooks with Typed RPCs & Workflows

Instead of attaching hidden `onRecordAfterCreate` callbacks in PocketBase:

1. **Expose a typed RPC** with `defineRpc` to validate input with Zod, perform the DB write, and explicitly emit realtime events or enqueue jobs.
2. **Delegate retries and delayed work** to `defineWorkflow`, where every `step.run`, `step.sleep`, and `step.waitForEvent` call is memoized in `queue.db`.

This eliminates mystery side effects and makes unit testing straightforward.

## Walkthrough 1: Beszel Monitor (`examples/pocketbase-beszel-monitor`)

A minimal redo of `henrygd/beszel` built in **Cakebase Library Mode**:

- **3 explicit RPCs:**
  - `registerSystem` — registers a monitored host in `systems`.
  - `ingestAgentHeartbeat` — validates CPU/RAM/disk/net/statusCode via Zod, updates `systems`, publishes a realtime collection event, logs structured telemetry to `logs.db`, broadcasts on `logStream`, and evaluates `AlertEngine` stream rules.
  - `listSystemSummary` — returns hosts plus aggregated time-series metrics from `logs.db`.
- **Dual SSE dashboard:** Connects to `/v1/realtime/collections/systems` and `/_admin/api/logs/stream`.
- **Branch-safe alerting:** On non-`main` branches, outbound alert webhooks are trapped in `_cakebase_branch_sink` instead of paging production channels.

Run and verify:

```bash
bun run examples/pocketbase-beszel-monitor/src/server.ts
# Dashboard: http://127.0.0.1:8091
bun test examples/pocketbase-beszel-monitor
```

## Walkthrough 2: Realtime Blog + Media CMS (`examples/pocketbase-realtime-blog`)

A redo of PocketBase's iconic Realtime Blog built in **Cakebase Appliance Mode**:

- **Declarative config:** `cakebase.toml` + `collections/*.toml` loaded directly from disk.
- **AST RLS rule:**
  ```text
  row.status == 'published' || row.author_id == auth.userId || hasRole('admin')
  ```
- **Media security & optimization:** Uploads pass magic-byte validation, enter quarantine (`423 Locked`), get scanned by ClamAV (`zINSTREAM\0`), and are served via native `Bun.Image` as resized WebP/JPEG/PNG with `Accept` negotiation.
- **Built-in i18n:** Serves localized bundles with automatic fallback (`fr-CA -> fr -> en`).
- **Dynamic functions:** `functions/blog.ts` exports `publishPost` and `getBlogStats`.

Run and verify:

```bash
bun run examples/pocketbase-realtime-blog/src/server.ts
# Blog CMS: http://127.0.0.1:8092
bun test examples/pocketbase-realtime-blog
```
