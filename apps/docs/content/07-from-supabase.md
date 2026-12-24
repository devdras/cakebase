---
title: Migrating from Supabase
section: Migrations
slug: from-supabase
summary: Map Supabase services to Cakebase, convert Edge Functions and webhooks to durable workflows, and switch from supabase-js to @cakebase/sdk.
order: 7
---

Cakebase replaces Supabase's multi-container stack (GoTrue, PostgREST, Realtime, Edge Functions, Storage) with one Bun 1.5 runtime — running locally on SQLite or scaled out on Postgres.

## Supabase -> Cakebase Mapping

| Supabase Service            | Cakebase Equivalent                                          |
| --------------------------- | ------------------------------------------------------------ |
| Postgres + PostgREST        | 3-file WAL SQLite (or `CAKEBASE_DATABASE_URL=postgres://`)   |
| GoTrue Auth                 | Built-in Argon2id + TOTP MFA + refresh rotation (`/v1/auth`) |
| SQL RLS Policies            | Declarative AST RLS expressions in `collections/*.toml`      |
| Realtime (Elixir/Phoenix)   | Native `Bun.serve` SSE + `/ws/realtime` (`branchTopic()`)    |
| Edge Functions / DB Webhook | Explicit `defineRpc()` & durable `defineWorkflow()`          |
| Supabase Storage            | Local FS or S3/R2 + ClamAV (`423`) + `Bun.Image`             |
| `supabase-js`               | `@cakebase/sdk/server`, `/proxy`, and `/client`              |

## Migration Diff 1: Edge Function Webhook -> Durable Workflow

**Before (Supabase Edge Function invoked by DB webhook):**

```ts
Deno.serve(async (req) => {
	const { record } = await req.json();
	await sendWelcomeEmail(record.email); // No built-in replay safety or sleep
	return new Response("ok");
});
```

**After (Cakebase durable workflow):**

```ts
import { defineWorkflow } from "@cakebase/rpc";
import { z } from "zod";

export const welcomeWorkflow = defineWorkflow({
	name: "welcomeUser",
	input: z.object({ email: z.string().email() }),
	event: "user.created",
	run: async (ctx, step) => {
		await step.run("send-welcome", async () => sendWelcomeEmail(ctx.input.email));
		await step.sleep("wait-3-days", 3 * 24 * 60 * 60 * 1000);
		await step.run("send-followup", async () => sendFollowupEmail(ctx.input.email));
	},
});
```

## Migration Diff 2: `supabase-js` -> `@cakebase/sdk`

```diff
- import { createClient } from "@supabase/supabase-js";
- const sb = createClient(url, anonKey);
- const { data } = await sb.from("messages").select("*");
+ import { createServerClient } from "@cakebase/sdk/server";
+ const cb = createServerClient({ baseUrl: url, proxySecret });
+ const data = await cb.collections.list("messages");
```

## Reference Examples & Next Steps

- **`examples/supabase-slack-clone`** — Proxy-only BFF (`ACCESS_MODE=proxy_only`), org RLS, and `/ws/chat/:channelId`.
- **`examples/supabase-saas-starter`** — Auth + MFA, durable trial->paid workflow, AI Gateway caps, and OpenFeature rollback.
- **[Building Apps](/docs/building-apps)** — Copy-paste recipes for Auth, RLS, Workflows, Flags, and AI Gateway.
