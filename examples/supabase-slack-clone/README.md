# Cakebase Slack Clone (Supabase Slack Clone Redo)

A multi-tenant Slack clone built on **Cakebase** replacing the Supabase Slack Clone stack with:

- **`ACCESS_MODE=proxy_only`** private backend behind a **`@cakebase/sdk/proxy`** BFF (`createNextProxy`)
- **Sandboxed AST Row-Level Security (RLS)** (`row.org_id in auth.orgIds || hasRole('admin')`)
- **Native `Bun.serve` WebSockets** at `/ws/chat/:channelId` with branch/tenant-isolated `branchTopic()`
- **Idempotent mutations** via `Idempotency-Key` header deduplication
- **Zero external CDN links** dark chat SPA served from the BFF at `GET /`

## Comparison: Supabase Slack Clone vs Cakebase

| Capability                | Supabase Slack Clone                            | Cakebase Slack Clone                                                      |
| ------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------- |
| Backend topology          | Direct browser -> PostgREST + GoTrue + Realtime | `proxy_only` backend behind `@cakebase/sdk/proxy` BFF                     |
| Proxy secret protection   | Public anon key exposed to browser              | `x-cakebase-proxy-secret` injected server-side by BFF                     |
| Row-Level Security        | Postgres SQL policies                           | Sandboxed AST RLS (`row.org_id in auth.orgIds \|\| hasRole('admin')`)     |
| Realtime chat & typing    | Phoenix Realtime server                         | Native `Bun.serve` WebSocket room `/ws/chat/:channelId` + `branchTopic()` |
| Duplicate send protection | Manual client dedupe                            | Built-in `Idempotency-Key` middleware                                     |
| Local runtime             | Docker Compose (10+ containers)                 | Single Bun 1.5 process (`bun run src/server.ts`)                          |

## Architecture

```text
+-------------------+       /api/cakebase/*       +----------------------+
|  Browser Chat SPA | --------------------------> |   Slack BFF (:3003)  |
|  (dark Slack UI)  |   no proxy secret in HTML   |  @cakebase/sdk/proxy |
+-------------------+                             +----------+-----------+
         |                                                   |
         | WebSocket /ws/chat/:channelId                     | injects x-cakebase-proxy-secret
         | (branchTopic isolated)                            v
         +--------------------------------------> +----------------------+
                                                  |  Cakebase Backend    |
                                                  |  (:8093, proxy_only) |
                                                  |  - AST RLS orgs      |
                                                  |  - Idempotency-Key   |
                                                  |  - channels/messages |
                                                  +----------------------+
```

## Run & Test

```bash
# Start both internal backend (:8093) and BFF (:3003)
bun run examples/supabase-slack-clone/src/server.ts

# Run E2E tests
bun test examples/supabase-slack-clone

# Typecheck & lint
bun check -p examples/supabase-slack-clone
bun lint examples/supabase-slack-clone
```
