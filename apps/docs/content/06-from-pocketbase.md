---
title: Migrating from PocketBase
section: Migrations
slug: from-pocketbase
summary: Map PocketBase concepts to Cakebase, convert implicit hooks to explicit RPCs, and move from single-file SQLite to 3-file WAL isolation.
order: 6
---

Cakebase keeps PocketBase's single-binary simplicity and SSE realtime while adding isolated job/log databases, explicit typed RPCs, and native database branching.

## PocketBase -> Cakebase Mapping

| PocketBase Concept                   | Cakebase Equivalent                                          |
| ------------------------------------ | ------------------------------------------------------------ |
| Single `pb_data/data.db`             | 3-file WAL SQLite: `app.db`, `queue.db`, `logs.db`           |
| Admin UI (`/_/`)                     | Embedded Admin UI (`/_admin`)                                |
| Collection rules (`@request.auth.*`) | Declarative AST RLS in `collections/*.toml`                  |
| `onRecordBeforeCreate` JS/Go hooks   | Explicit `defineRpc()` or `defineWorkflow()` (zero DB hooks) |
| SSE `/api/realtime`                  | SSE `/v1/realtime/collections/:name` + WS `/ws/realtime`     |
| `pb_data/storage`                    | Local FS or S3/R2 + ClamAV quarantine + `Bun.Image`          |

## Migration Diff 1: Implicit Hooks -> Explicit RPC

**Before (PocketBase hook):**

```js
onRecordBeforeCreate((e) => {
	e.record.set("slug", slugify(e.record.get("title")));
	e.next();
}, "posts");
```

**After (Cakebase explicit RPC):**

```ts
import { defineRpc } from "@cakebase/rpc";
import { z } from "zod";

export const createPost = defineRpc({
	name: "posts.create",
	input: z.object({ title: z.string().min(1), body: z.string() }),
	risk: "write",
	handler: async (input, ctx) => {
		const slug = input.title.toLowerCase().trim().replace(/\s+/g, "-");
		return { title: input.title, slug, body: input.body, tenantId: ctx.tenantId };
	},
});
```

## Migration Diff 2: Single SQLite -> 3-File WAL

```diff
- pb_data/data.db          # App records + logs + background work contend for one writer lock
+ .cakebase/app.db         # Collections, auth, flags, i18n
+ .cakebase/queue.db       # Durable workflows & background jobs
+ .cakebase/logs.db        # OTLP logs, traces & alert rules
```

## Reference Examples & Next Steps

- **`examples/pocketbase-beszel-monitor`** — Replaces PocketBase Beszel with 3-file WAL SQLite, `AlertEngine`, and dual SSE streams.
- **`examples/pocketbase-realtime-blog`** — Replaces a PocketBase realtime blog with TOML schemas, AST RLS, ClamAV (`423`), and `Bun.Image` WebP resizing.
- **[Building Apps](/docs/building-apps)** — Copy-paste recipes for RLS, Storage, RPCs, and Workflows.
