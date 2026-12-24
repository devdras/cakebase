---
title: Local to Hosted
section: Deployment
slug: local-to-hosted
summary: Move from local cakebase dev to hosted or $5 VPS production with zero app code changes using cakebase link, pull, promote, and @cakebase/sdk/proxy.
order: 9
---

Write your app once against `cakebase dev` and switch environments by changing only `.env` variables.

## Compare Configurations

<div data-env-widget></div>

## Link, Pull & Promote

```bash
# 1. Save remote environment coordinates in .cakebase/link.json
cakebase link --env prod --url https://api.example.com --token=<ADMIN_TOKEN> --branch=main

# 2. Pull collections, public secret metadata, flags, and i18n namespaces
cakebase pull --env=prod

# 3. Diff and promote flags/prompts safely across branches
cakebase promote --from=staging --to=main --dry-run
cakebase promote --from=staging --to=main
```

## Framework Proxy Adapters (`@cakebase/sdk/proxy`)

In production, run Cakebase with `ACCESS_MODE=proxy_only` and inject `x-cakebase-proxy-secret` from your frontend server. `forwardToCakebase()` always strips client-supplied proxy secrets first.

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

## Next Step

Ready to deploy the backend itself? Follow the [$5/month VPS Runbook](/docs/deploy-5-dollar-vps).
