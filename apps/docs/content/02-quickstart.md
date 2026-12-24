---
title: Quickstart
section: Start Here
slug: quickstart
summary: Start Cakebase, create a collection in /_admin, create a Next.js app, and read/write live data with @cakebase/sdk in 4 steps.
order: 2
---

Go from an empty directory to a live Next.js app reading and writing Cakebase data in four steps.

## Step 1: Start Cakebase

```bash
cakebase dev
```

Zero Docker required. The API listens on `http://127.0.0.1:8080` and `/_admin` opens locally at `http://127.0.0.1:8080/_admin`.

## Step 2: Create a Collection in `/_admin`

1. Open `http://127.0.0.1:8080/_admin` → **Collections** → **+ New Collection**.
2. Name it `todos`.
3. Add two fields: `title` (`text`, required) and `done` (`boolean`).
4. Click **Create Collection**.

> **Tip:** Prefer schema-as-code? Define it declaratively in `collections/todos.toml` or create it via `POST /_admin/api/collections`.

## Step 3: Create a Next.js App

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

## Step 4: Connect It

Add `proxy.ts` to forward browser requests without exposing secrets:

```ts
import { createNextProxy } from "@cakebase/sdk/proxy";

export const proxy = createNextProxy({
	targetUrl: process.env.CAKEBASE_URL!,
	pathPrefix: "/api/cakebase",
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});
```

Read and write `todos` in `app/page.tsx`:

```tsx
import { revalidatePath } from "next/cache";
import { createServerClient } from "@cakebase/sdk/server";

const cb = createServerClient({
	baseUrl: process.env.CAKEBASE_URL!,
	proxySecret: process.env.CAKEBASE_PROXY_SECRET,
});

export default async function HomePage() {
	const todos = await cb.collections.list<{ id: string; title: string; done: boolean }[]>("todos");

	async function addTodo(formData: FormData) {
		"use server";
		const title = String(formData.get("title") ?? "").trim();
		if (!title) return;
		await cb.collections.create("todos", { title, done: false });
		revalidatePath("/");
	}

	return (
		<main>
			<form action={addTodo}>
				<input name="title" placeholder="New todo" required />
				<button type="submit">Add</button>
			</form>
			<ul>
				{todos.map((todo) => (
					<li key={todo.id}>{todo.title}</li>
				))}
			</ul>
		</main>
	);
}
```

## Next Steps

- **[Building Apps](/docs/building-apps)** — Add Auth, RLS, Storage, RPCs, Workflows, and Feature Flags.
- **[Local to Hosted](/docs/local-to-hosted)** — Wire up `cakebase link`, `pull`, `promote`, and framework proxies.
- **[Deploy on a $5/month VPS](/docs/deploy-5-dollar-vps)** — Ship the 66 MB binary with Caddy and nightly backups.
