---
title: Building Apps
section: Building Apps
slug: building-apps
summary: End-to-end guide covering collections, auth & AST RLS, storage + ClamAV + Bun.Image, explicit RPCs & durable workflows, OpenFeature flags, observability, AI Gateway, Dual-Mode MCP, and @cakebase/sdk.
order: 4
---

This guide walks through every core subsystem you use when building real applications on Cakebase.

## Collections & Declarative Schemas

Define collections declaratively in `collections/*.toml` (or `.json`) in Appliance Mode, or pass them directly in `createCakebase({ collections })` in Library Mode:

```toml
name = "posts"

[[fields]]
name = "title"
type = "text"
required = true

[[fields]]
name = "status"
type = "text"
required = true

[[fields]]
name = "author_id"
type = "text"
required = true
```

Cakebase exposes REST CRUD endpoints under `/v1/collections` and `/v1/collections/:name`, automatically scoped by `tenantId` and `branch`. Mutations automatically emit live events to subscribed SSE and WebSocket clients.

## Auth & Sandboxed AST Row-Level Security (RLS)

Cakebase includes a complete, built-in authentication stack:

- **Password hashing:** Native `Bun.password` (Argon2id).
- **Session tokens:** Short-lived JWTs with an embedded `branch` claim, paired with **rotating refresh tokens** with reuse-family revocation.
- **Enterprise & passwordless:** OAuth2/OIDC with PKCE, WebAuthn/Passkeys, and TOTP MFA.
- **Multi-tenant orgs & S2S API keys:** Scoped API keys for server-to-server traffic and optional Turnstile verification hook.

Protect collections using **sandboxed AST RLS expressions** (no `eval`, no unsafe code execution):

```text
row.status == 'published' || row.author_id == auth.userId || hasRole('admin')
```

Multi-tenant org isolation follows the same clean pattern (used in `examples/supabase-slack-clone`):

```text
row.org_id in auth.orgIds || hasRole('admin')
```

## Storage, ClamAV Quarantine & `Bun.Image` Pipeline

Cakebase treats file uploads as untrusted by default:

1. **Magic-byte validation** verifies actual file content rather than trusting the `Content-Type` header or extension.
2. **Quarantine-first ClamAV scanning:** Newly uploaded files enter quarantine (`423 Locked` on download) until ClamAV scans them via the streaming TCP/Unix socket `zINSTREAM\0` protocol. Infected files are permanently blocked (`403 Forbidden`).
3. **Native `Bun.Image` optimization:** Safe images are resized and served on the fly as WebP, JPEG, or PNG based on `Accept` header negotiation, with `maxPixels` decompression-bomb protection, `autoOrient`, caching under `_cache/`, and optional HMAC URL signing (`sig`).

> **Bun 1.5 API tip:** `img.resize(width, height)` takes **positional** arguments, and `await img.metadata()` must be awaited because `.width`/`.height` are `-1` before decode.

## Explicit RPCs & Durable Workflows

Cakebase replaces hidden database triggers with two explicit primitives from `@cakebase/rpc`:

### `defineRpc` (Typed Functions)

Use RPCs for transactional domain logic, webhook handlers, and API endpoints:

```ts
import { defineRpc } from "@cakebase/rpc";
import { z } from "zod";

export const registerSystem = defineRpc({
	name: "registerSystem",
	input: z.object({
		name: z.string().min(1),
		host: z.string().min(1),
	}),
	handler: async (input, ctx) => {
		// Explicit DB write, validated by Zod, scoped by ctx.branch & ctx.tenantId
		return { ok: true, host: input.host };
	},
});
```

### `defineWorkflow` (Inngest-Style Durable Execution)

Use workflows for multi-step processes that must survive restarts, retries, and long waits. Every `step.run`, `step.sleep`, and `step.waitForEvent` call is memoized in `queue.db` (`workflow_steps`):

```ts
import { defineWorkflow } from "@cakebase/rpc";

export const subscriptionLifecycle = defineWorkflow({
	name: "subscriptionLifecycle",
	handler: async (ctx, input: { userId: string; trialDays: number }) => {
		await ctx.step.run("provision-trial", async () => {
			// Side effects ONLY inside step.run for deterministic replay
			return { userId: input.userId, plan: "trial" };
		});

		await ctx.step.sleep("trial-window", input.trialDays * 24 * 60 * 60 * 1000);

		const invoice = await ctx.step.waitForEvent("await-payment", {
			event: "stripe/invoice.paid",
			timeoutMs: 7 * 24 * 60 * 60 * 1000,
		});

		return { userId: input.userId, paid: Boolean(invoice) };
	},
});
```

Never place non-deterministic side effects (HTTP requests, DB writes, random IDs) outside `step.run()` because workflows replay from the top after sleep or process restart.

## Feature Flags (OpenFeature OFREP), i18n & Tours

- **Feature Flags:** Standard OpenFeature OFREP evaluation at `/ofrep/v1/evaluate/flags` with branch overrides, cohort routing, and instant SSE invalidation when toggled in `/_admin/api/flags`.
- **Event Tracking:** Lightweight analytics ingestion at `/v1/events/track`.
- **i18n:** Namespaced translation bundles with ETag caching, fallback chains (e.g. `fr-CA -> fr -> en`), and dev missing-key capture.
- **Onboarding Tours:** Userlane-style guided product tours served from `/v1/tours/active`.

## Observability, PII Scrubbing & Auto-Rollback Alerts

- **OTLP ingestion:** `/v1/otlp/logs` and `/v1/otlp/traces` write into isolated `logs.db`.
- **Browser telemetry:** Accepts `navigator.sendBeacon("/v1/telemetry/beacon", ...)` payloads without blocking page unload.
- **Pre-storage PII scrubbing:** Strips sensitive fields before they hit disk.
- **Live tail & Alerts:** Real-time SSE log stream at `/_admin/api/logs/stream` paired with `AlertEngine` rules that can automatically flip an OpenFeature kill-switch flag when 5xx spikes occur.

## AI Gateway & Dual-Mode MCP

- **AI Gateway:** Routes prompts across providers (Gemini, Claude, OpenAI, local) with versioned prompts (`/v1/ai/prompts`), per-tenant token metering, and hard budget caps that return `429` **before** calling upstream APIs.
- **Dual-Mode MCP (Hard Kill Switches):**
  - `MCP_DEV_ENABLED=false` by default. Exposes `/_mcp/dev` and `cakebase mcp stdio` for local coding agents. **Hard-blocked in `NODE_ENV=production`**, including `bun compile` binaries.
  - `MCP_PROD_ENABLED=false` by default. Opt-in `/_mcp/v1` for customer-facing agents, enforcing OAuth/JWT, RLS, and Human-in-the-Loop approvals via `step.waitForEvent`.

## `@cakebase/sdk` Subpath Exports

Install or import the isomorphic SDK using its three purpose-built entrypoints:

| Subpath                | Runtime              | Purpose                                                                                                                                                                                         |
| ---------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@cakebase/sdk/server` | Server / BFF         | Typed `fetch` client (`proxySecret`, `tenantId`, `branch`, `token`, `apiKey`)                                                                                                                   |
| `@cakebase/sdk/proxy`  | Framework middleware | Adapters for Next.js 16 (`createNextProxy`), TanStack Start (`createTanStackProxy`), SvelteKit (`createSvelteKitHandle`), Nuxt (`createNuxtHandler`), SolidStart (`createSolidStartMiddleware`) |
| `@cakebase/sdk/client` | Browser              | TanStack Query helpers, jittered WS/SSE reconnect (`computeJitteredBackoffMs`), `sendBeacon` telemetry                                                                                          |
