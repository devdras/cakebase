# Beszel Monitor (PocketBase Redo on Cakebase)

A minimal redo of [`henrygd/beszel`](https://github.com/henrygd/beszel) (lightweight server monitoring hub) built in **Cakebase Compiled Library Mode** (`createCakebase()`).

## Architecture Comparison

| Capability              | PocketBase Beszel (Go)                                                  | Cakebase Beszel Monitor (Bun 1.5)                                                                         |
| ----------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Runtime & Embedding     | Go single binary + PocketBase                                           | Bun 1.5 TypeScript library (`createCakebase()`) or single binary (`bun compile`)                          |
| SQLite Storage Layout   | **Single SQLite file** (metrics + state contend on the same write lock) | **3-file WAL SQLite** (`app.db`, `queue.db`, `logs.db`) — heartbeat telemetry never blocks `systems` CRUD |
| Telemetry & Time Series | Custom stats collection rows                                            | Built-in `observability.ingestOtlpLogs()` + `queryTimeSeries()`                                           |
| Alerting                | Polling loop + custom email/webhook code                                | Built-in `AlertEngine` stream rules (`evaluateLogEntry`)                                                  |
| Staging Safety          | Risk of firing real prod webhooks from test/dev                         | Non-`main` branches trap outbound webhooks into `_cakebase_branch_sink`                                   |
| Realtime Dashboard      | PocketBase SSE collections                                              | Dual SSE streams: `/v1/realtime/collections/systems` + `/_admin/api/logs/stream` (zero external CDNs)     |
| Server Logic            | JS hooks / Go event callbacks                                           | Explicit Zod-typed RPCs via `defineRpc` (`registerSystem`, `ingestAgentHeartbeat`, `listSystemSummary`)   |

## RPCs

- `registerSystem` — inserts a monitored host into `systems`.
- `ingestAgentHeartbeat` — validates CPU/RAM/disk/net/statusCode with Zod, updates `systems`, publishes a live realtime collection event, appends structured telemetry into `logs.db`, broadcasts on `logStream`, and evaluates stream alert rules.
- `listSystemSummary` — returns all hosts plus aggregated time-series metrics from `logs.db`.

## Commands

Run locally:

```bash
bun run examples/pocketbase-beszel-monitor/src/server.ts
# Dashboard: http://127.0.0.1:8091
```

Run tests & checks:

```bash
bun test examples/pocketbase-beszel-monitor
bun check -p examples/pocketbase-beszel-monitor
bun lint examples/pocketbase-beszel-monitor
```

Compile to a standalone binary:

```bash
bun compile examples/pocketbase-beszel-monitor/src/server.ts --outfile beszel-monitor
# Note: bun compile defaults to NODE_ENV=production, so provide CAKEBASE_MASTER_KEY at runtime
```
