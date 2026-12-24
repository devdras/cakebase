---
title: Quickstart
section: Start Here
slug: quickstart
summary: Define a collection, start Cakebase, create a Next.js app, and query live data with @cakebase/sdk in 4 steps.
order: 2
---

Go from an empty directory to a live Next.js app talking to Cakebase in four steps.

## 1. Define a Collection

Create `collections/todos.toml`:

```toml
name = "todos"

[[fields]]
name = "title"
type = "text"
required = true

[[fields]]
name = "done"
type = "boolean"
defaultValue = false
```

## 2. Start Cakebase

```bash
cakebase dev
```

Your API runs at `http://127.0.0.1:8080` and the embedded Admin UI is at `http://127.0.0.1:8080/_admin`.

## 3. Create a Next.js App & Install the SDK

In a second terminal:

```bash
bunx create-next-app@latest my-app --yes
cd my-app
bun add @cakebase/sdk
```

Add `.env.local`:

```bash
CAKEBASE_URL=http://127.0.0.1:8080
CAKEBASE_PROXY_SECRET=dev-proxy-secret
NEXT_PUBLIC_CAKEBASE_URL=/api/cakebase
```

## 4. Connect and Query Data

Add `proxy.ts` to forward browser requests through your server without exposing secrets:

```ts
import { createNextProxy } from "@cakebase/sdk/proxy";

export const proxy = createNextProxy({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

Query `todos` directly from a Server Component in `app/page.tsx`:

```tsx
import { createServerClient } from "@cakebase/sdk/server";

const cb = createServerClient({
	baseUrl: process.env.CAKEBASE_URL!,
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});

export default async function HomePage() {
	const todos = await cb.collections.list<{ title: string; done: boolean }[]>("todos");

	return (
		<ul>
			{todos.map((todo, i) => (
				<li key={i}>{todo.title}</li>
			))}
		</ul>
	);
}
```

## Library Mode (Optional)

Embed Cakebase directly in a Bun process with custom typed RPCs:

```ts
import { createCakebase } from "@cakebase/core";
import { defineRpc } from "@cakebase/rpc";
import { z } from "zod";

const greet = defineRpc({
	name: "greet",
	input: z.object({ name: z.string() }),
	risk: "read",
	handler: async ({ name }) => ({ message: `Hello, ${name}!` }),
});

const cb = await createCakebase({ port: 8080, rpcs: [greet] });
await cb.start();
```

## Next Steps

- **[Building Apps](/docs/building-apps)** — Add Auth, RLS, Storage, RPCs, Workflows, and Feature Flags.
- **[Local to Hosted](/docs/local-to-hosted)** — Wire up `cakebase link`, `pull`, `promote`, and framework proxies.
- **[Deploy on a $5/month VPS](/docs/deploy-5-dollar-vps)** — Ship the 66 MB binary with Caddy and nightly backups.
