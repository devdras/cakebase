---
title: Building Apps
section: Building Apps
slug: building-apps
summary: Copy-paste recipes for Auth & AST RLS, Storage with ClamAV & Bun.Image, explicit RPCs, durable workflows, OFREP feature flags, i18n, tours, observability, AI Gateway, and MCP.
order: 4
---

Each recipe below is self-contained and verified against the current Cakebase APIs. For realtime SSE/WebSocket streams, see [Realtime & Games](/docs/realtime-and-games).

## Auth & AST Row-Level Security

Define declarative RLS expressions in your collection TOML — Cakebase parses them into a strict AST with no `eval` or SQL string interpolation:

```toml
name = "posts"

[[fields]]
name = "title"
type = "text"
required = true

[[fields]]
name = "owner_id"
type = "text"
required = true

[rls]
read = "true"
write = "auth.id == record.owner_id"
delete = "auth.id == record.owner_id || auth.role == 'admin'"
```

Sign up, sign in (with optional `totpCode`), and fetch the current user via `@cakebase/sdk/server`:

```ts
import { createServerClient } from "@cakebase/sdk/server";

const cb = createServerClient({ baseUrl: process.env.CAKEBASE_URL! });
const session = await cb.auth.login<{ token: string }>({
	email: "ada@example.com",
	password: "correct-horse-battery-staple",
});
const me = await cb.withContext({ token: session.token }).auth.me();
```

## Storage, ClamAV Quarantine & `Bun.Image`

Uploads enter quarantine until ClamAV (`zINSTREAM\0`) marks them clean; pending downloads return `423 Locked` and infected files return `403`. Configure `clamAv` when embedding Cakebase:

```ts
import { createCakebase } from "@cakebase/core";

const cb = await createCakebase({
	port: 8080,
	clamAv: { host: "127.0.0.1", port: 3310 },
});
await cb.start();
```

Resize images natively with `Bun.Image` — always decode metadata first and pass positional width/height arguments:

```ts
const img = new Bun.Image(bytes);
const meta = await img.metadata();
const webp = await img.resize(Math.min(meta.width, 800), null).webp({ quality: 82 }).toBuffer();
```

## Explicit RPCs (`defineRpc`)

Cakebase uses explicit, Zod-validated RPCs instead of implicit DB hooks or triggers:

```ts
import { defineRpc } from "@cakebase/rpc";
import { z } from "zod";

export const createInvoice = defineRpc({
	name: "billing.createInvoice",
	description: "Create an invoice for the current tenant",
	input: z.object({ amountCents: z.number().int().positive(), email: z.string().email() }),
	risk: "write",
	mcpExpose: true,
	handler: async (input, ctx) => {
		return { ok: true, tenantId: ctx.tenantId, branch: ctx.branch, amountCents: input.amountCents };
	},
});
```

Invoke it from your server client:

```ts
await cb.rpc("billing.createInvoice", { amountCents: 2500, email: "ada@example.com" });
```

## Durable Workflows (`defineWorkflow`)

Every side effect must live inside `step.run(stepId, fn)` so replays return cached results instead of duplicating work:

```ts
import { defineWorkflow } from "@cakebase/rpc";
import { z } from "zod";

export const onboardingWorkflow = defineWorkflow({
	name: "userOnboarding",
	input: z.object({ userId: z.string(), email: z.string().email() }),
	event: "user.created",
	run: async (ctx, step) => {
		const record = await step.run("create-profile", async () => ({
			id: ctx.input.userId,
			createdAt: Date.now(),
		}));

		await step.sleep("wait-day-1", 24 * 60 * 60 * 1000);

		const approved = await step.waitForEvent("wait-verification", {
			event: "email.verified",
			timeoutMs: 48 * 60 * 60 * 1000,
			match: { userId: ctx.input.userId },
		});

		return { record, verified: Boolean(approved) };
	},
});
```

Trigger workflows or resume paused runs with events:

```ts
await cb.workflows.trigger("userOnboarding", { userId: "u_123", email: "ada@example.com" });
await cb.workflows.sendEvent("email.verified", { userId: "u_123" });
```

## Feature Flags (OFREP), i18n & Tours

Evaluate OpenFeature flags, fetch locale bundles (with fallback chains like `fr-CA -> fr -> en`), and load onboarding tours using `@cakebase/sdk`:

```ts
const flag = await cb.flags.evaluate<{ value: boolean }>("new_checkout", {
	targetingKey: "user_123",
});
const messages = await cb.i18n.getBundle("fr-CA", "common");
```

In the browser, `createBrowserClient` exposes TanStack Query-compatible helpers and `tours`:

```ts
import { createBrowserClient } from "@cakebase/sdk/client";

const client = createBrowserClient({ baseUrl: "/api/cakebase" });
const todosQuery = client.collectionQueryOptions("todos", { limit: 25 });
await client.tours.loadActiveTours({ userId: "user_123", locale: "en" });
client.tours.mountOverlay();
```

## Observability & Alert Flag Rollbacks

Ingest logs and traces via `POST /v1/otlp/logs` and `POST /v1/otlp/traces` (stored in `logs.db`). `AlertEngine` is wired directly to `product.rollbackFlag()`, so an error-rate spike can automatically revert the offending feature flag on the affected branch and tenant without a redeploy.

## AI Gateway & Dual-Mode MCP

Manage versioned prompts via `/v1/ai/prompts` and enable MCP selectively:

- **Dev MCP (`/_mcp/dev` or `cakebase mcp stdio`)** — For local coding agents (logs, branches, queue inspection). Hard-blocked when `NODE_ENV=production`.
- **Prod MCP (`/_mcp/v1`)** — Opt-in via `MCP_PROD_ENABLED=true`. Enforces JWT + RLS and gates risky `mcpExpose: true` RPCs behind human-in-the-loop `step.waitForEvent`.
