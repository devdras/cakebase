---
title: Local to Hosted
section: Deployment
slug: local-to-hosted
summary: Go from 100% local cakebase dev to hosted or $5 VPS production with zero app code changes using cakebase link, pull, promote, and @cakebase/sdk/proxy adapters.
order: 9
---

Cakebase is designed so you write your application **once** against `cakebase dev` locally, and flip **only environment variables** to move to a hosted cluster or a $5/month VPS.

## Compare Configurations

Switch between **Local**, **Hosted**, and **$5 VPS** below to see the exact `.env` file, startup command, and proxy snippet side-by-side:

<div data-env-widget></div>

## Step 1: Develop 100% Locally

Start the local daemon (creates 3-file WAL SQLite inside `./.cakebase` automatically):

```bash
cakebase dev --port=8080 --data-dir=./.cakebase
```

In local development, `ACCESS_MODE=direct` is convenient so browsers and `curl` can talk to `http://127.0.0.1:8080` directly, while your BFF proxies `/api/cakebase/*` using `@cakebase/sdk/proxy`.

## Step 2: Link Your Project to a Remote Environment

Save the remote environment coordinates into `.cakebase/link.json`:

```bash
cakebase link --env prod --url https://api.example.com --token=<ADMIN_TOKEN> --branch=main
```

## Step 3: Pull Collections, Flags, i18n & Public Metadata

Sync schema and metadata snapshots down into `.cakebase/pulled/<env>/`:

```bash
cakebase pull --env=prod
```

This fetches:

- Collections (`/v1/collections`) -> `.cakebase/pulled/prod/collections/*.json`
- Build-public secret metadata (`/_admin/api/secrets?scope=build_public`, values omitted) -> `secrets.metadata.json`
- Feature flags (`/_admin/api/flags`) -> `flags.json`
- i18n namespaces (`/_admin/api/i18n/namespaces`) -> `i18n-namespaces.json`

## Step 4: Promote Branches Safely with `--dry-run`

Diff schemas, feature flags, and versioned AI prompts between branches before applying:

```bash
# Preview changes without writing anything
cakebase promote --from=staging --to=main --dry-run

# Apply flag and prompt updates to main
cakebase promote --from=staging --to=main
```

## Step 5: Wire Up `@cakebase/sdk/proxy` (Zero App Code Changes)

Keep your production backend private with `ACCESS_MODE=proxy_only` and inject `x-cakebase-proxy-secret` server-side from your frontend framework. Switching from local to hosted is just changing `CAKEBASE_URL` and `CAKEBASE_PROXY_SECRET`.

### Next.js 16 (`proxy.ts`)

```ts
import { createNextProxy } from "@cakebase/sdk/proxy";

export const proxy = createNextProxy({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

### TanStack Start

```ts
import { createTanStackProxy } from "@cakebase/sdk/proxy";

export const cakebaseProxy = createTanStackProxy({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

### SvelteKit (`src/hooks.server.ts`)

```ts
import { createSvelteKitHandle } from "@cakebase/sdk/proxy";

export const handle = createSvelteKitHandle({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

### Nuxt (`server/api/cakebase/[...path].ts`)

```ts
import { createNuxtHandler } from "@cakebase/sdk/proxy";

export default createNuxtHandler({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

### SolidStart

```ts
import { createSolidStartMiddleware } from "@cakebase/sdk/proxy";

export const onRequest = createSolidStartMiddleware({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

> **Security note:** `forwardToCakebase()` always strips any client-supplied `x-cakebase-proxy-secret` header before injecting your trusted server-side secret.

## Next Step

Ready to deploy on your own server for $5/month? Follow the complete [$5/month VPS Production Runbook](/docs/deploy-5-dollar-vps).
