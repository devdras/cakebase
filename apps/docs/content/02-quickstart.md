---
title: Quickstart
section: Getting Started
slug: quickstart
summary: Boot Cakebase in 60 seconds using Appliance mode, Library mode, or a compiled 66 MB standalone AOT binary.
order: 2
---

You can run Cakebase in under a minute with zero Docker containers and zero external services. Choose **Appliance Mode** for a drop-in BaaS backend, or **Library Mode** to embed your own typed RPCs and workflows.

## Prerequisites

- **Bun 1.5.0+** installed (`bun --version`)
- No Postgres, Redis, or Docker required for local development.

## Option 1: Appliance Mode (`cakebase dev`)

Start the multi-worktree local daemon on port `8080`:

```bash
bun run packages/core/src/cli.ts dev --port=8080 --data-dir=./.cakebase
```

When running the compiled CLI binary, the command is simply:

```bash
cakebase dev --port=8080 --data-dir=./.cakebase
```

On startup, Cakebase automatically:

1. Creates `./.cakebase/app.db`, `queue.db`, and `logs.db` in WAL mode.
2. Generates a dev-only encryption key at `./.cakebase/.master.key` (mode `0600`).
3. Loads `cakebase.toml` (or `cakebase.json`) and any declarative collection schemas in `./collections`.
4. Serves the API, SSE/WebSocket endpoints, and embedded Admin UI at `http://127.0.0.1:8080/_admin`.

Verify the server is healthy:

```bash
curl http://127.0.0.1:8080/healthz
curl http://127.0.0.1:8080/readyz
```

## Option 2: Library Mode (`createCakebase()`)

Embed Cakebase directly in TypeScript and register explicit RPCs and durable workflows:

```ts
import { createCakebase } from "@cakebase/core";
import { defineRpc, defineWorkflow } from "@cakebase/rpc";

const pingRpc = defineRpc({
	name: "ping",
	handler: async (input: { name: string }) => {
		return { message: `Hello, ${input.name}!`, ts: Date.now() };
	},
});

const welcomeWorkflow = defineWorkflow({
	name: "welcomeUser",
	handler: async (ctx, input: { userId: string; email: string }) => {
		const record = await ctx.step.run("create-profile", async () => {
			return { userId: input.userId, onboarded: true };
		});
		await ctx.step.sleep("wait-24h", 24 * 60 * 60 * 1000);
		return record;
	},
});

const cb = await createCakebase({
	mode: "library",
	dataDir: "./.cakebase",
	port: 8080,
	hostname: "127.0.0.1",
});

cb.rpcs.register(pingRpc);
cb.workflows.register(welcomeWorkflow);

const addr = await cb.start();
console.log(`Cakebase listening on ${addr.url}`);
```

For real end-to-end Library Mode apps, check out:

- `examples/pocketbase-beszel-monitor` — Server monitoring hub with telemetry and stream alerts.
- `examples/supabase-saas-starter` — Auth, TOTP MFA, durable subscription lifecycle, AI Gateway, and OpenFeature flags.
- `examples/realtime-arena-game` — 30Hz server-authoritative WebSocket multiplayer game.

## Option 3: Compile a Standalone 66 MB AOT Binary

Bundle your server (or the Cakebase CLI) into a single native executable with Bun 1.5's AOT compiler:

```bash
bun compile packages/core/src/cli.ts --outfile dist/cakebase
ls -lh dist/cakebase
# -rwxr-xr-x  1 user  staff  66M  dist/cakebase
```

> **Important:** `bun compile` defaults to `NODE_ENV=production`. In production mode, Cakebase requires an explicit `CAKEBASE_MASTER_KEY` environment variable (and hard-blocks Dev MCP even if `MCP_DEV_ENABLED=true`).

Generate a 32-byte hex master key and boot your binary:

```bash
export CAKEBASE_MASTER_KEY=$(openssl rand -hex 32)
./dist/cakebase serve --role=all --host=127.0.0.1 --port=8080 --data-dir=./.cakebase
```

## Workspace Verification Commands

Cakebase uses Bun 1.5's built-in toolchain with zero external linter/formatter/compiler packages:

```bash
bun test                 # Run all test suites
bun run typecheck        # bun check -b (project-wide type check)
bun lint                 # Built-in linter
bun fmt --check          # Built-in formatter check
bun run build:docs       # Build this docs site via Bun.markdown.html()
bun run build:binary     # Compile dist/cakebase (66 MB AOT binary)
```

## Next Steps

- Understand 3-file SQLite, CoW branching, and leak-proof branches in [Core Concepts](/docs/core-concepts).
- Wire up collections, auth, storage, and workflows in [Building Apps](/docs/building-apps).
- Follow the [Local to Hosted](/docs/local-to-hosted) guide to deploy to production with zero code changes.
