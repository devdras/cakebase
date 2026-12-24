import { createNextProxy, forwardToCakebase } from "@cakebase/sdk/proxy";
import { createServerClient } from "@cakebase/sdk/server";

export interface VpsBffAppOptions {
	/** Target Cakebase backend URL (e.g. http://127.0.0.1:8080 locally or https://api.example.com on a VPS). */
	cakebaseUrl?: string;
	/** Shared secret injected into X-Cakebase-Proxy-Secret when proxying to ACCESS_MODE=proxy_only backends. */
	proxySecret?: string;
	/** Default tenant ID forwarded by the BFF. */
	tenantId?: string;
	/** Default branch forwarded by the BFF. */
	branch?: string;
	/** Listen port for start(). */
	port?: number;
	/** Listen hostname for start(). */
	hostname?: string;
}

export interface VpsBffApp {
	fetch(req: Request): Promise<Response>;
	start(): { url: string; port: number; hostname: string };
	stop(): void;
}

function renderTasksUi(backendUrl: string): string {
	const safeBackend = backendUrl.replace(/[&<>"']/g, "");
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cakebase Tasks — $5 VPS Starter</title>
<style>
  :root {
    --bg: #0c111d;
    --card: #131b2e;
    --border: #253252;
    --text: #eef2ff;
    --muted: #94a3b8;
    --accent: #38bdf8;
    --ok: #34d399;
    --danger: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    background: var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    display: flex;
    justify-content: center;
    padding: 40px 16px;
  }
  main {
    width: 100%;
    max-width: 680px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 12px;
    margin-bottom: 20px;
  }
  h1 { margin: 0; font-size: 1.5rem; }
  .meta { color: var(--muted); font-size: 0.82rem; margin-top: 4px; }
  .pill {
    font-size: 0.72rem;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(56, 189, 248, 0.14);
    border: 1px solid rgba(56, 189, 248, 0.4);
    color: var(--accent);
    white-space: nowrap;
  }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 18px;
    box-shadow: 0 18px 40px rgba(0, 0, 0, 0.35);
  }
  form {
    display: grid;
    grid-template-columns: 1fr 190px auto;
    gap: 8px;
    margin-bottom: 16px;
  }
  @media (max-width: 600px) {
    form { grid-template-columns: 1fr; }
  }
  input {
    background: #0a0f1c;
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: 8px;
    padding: 10px 12px;
    font-size: 0.9rem;
  }
  input:focus { outline: none; border-color: var(--accent); }
  button {
    background: #1b2a4a;
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: 8px;
    padding: 10px 14px;
    font-weight: 600;
    cursor: pointer;
  }
  button.primary {
    background: var(--accent);
    color: #062133;
    border-color: var(--accent);
  }
  button.danger {
    color: var(--danger);
    border-color: rgba(248, 113, 113, 0.35);
    padding: 6px 10px;
    font-size: 0.78rem;
  }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    background: #0d1424;
    border: 1px solid rgba(255, 255, 255, 0.06);
  }
  li.done .title { text-decoration: line-through; color: var(--muted); }
  .left { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .owner { font-size: 0.75rem; color: var(--muted); }
  .empty { color: var(--muted); font-size: 0.88rem; text-align: center; padding: 18px 0; }
  .status { margin-top: 12px; font-size: 0.78rem; color: var(--muted); }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>Cakebase Tasks</h1>
      <p class="meta">Zero-code-change local → $5 VPS app via <code>@cakebase/sdk/proxy</code></p>
    </div>
    <span class="pill">Proxy: /api/cakebase/*</span>
  </header>

  <section class="card">
    <form id="taskForm">
      <input id="titleInput" placeholder="Ship single binary to $5 VPS…" required />
      <input id="ownerInput" type="email" placeholder="owner@example.com" />
      <button type="submit" class="primary">Add Task</button>
    </form>
    <ul id="taskList"><li class="empty">Loading tasks…</li></ul>
    <p class="status">Upstream target (server-side only): <code>${safeBackend}</code></p>
  </section>
</main>

<script>
(() => {
  const form = document.getElementById("taskForm");
  const titleInput = document.getElementById("titleInput");
  const ownerInput = document.getElementById("ownerInput");
  const listEl = document.getElementById("taskList");

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (c) => (
      c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;"
    ));
  }

  async function loadTasks() {
    const res = await fetch("/api/cakebase/v1/collections/tasks");
    if (!res.ok) {
      listEl.innerHTML = '<li class="empty">Failed to load tasks (' + res.status + ')</li>';
      return;
    }
    const data = await res.json();
    const records = data.data || data.records || data.items || [];
    if (!records.length) {
      listEl.innerHTML = '<li class="empty">No tasks yet. Add one above!</li>';
      return;
    }
    listEl.innerHTML = records.map((t) => (
      '<li class="' + (t.done ? 'done' : '') + '">' +
        '<div class="left">' +
          '<input type="checkbox" ' + (t.done ? 'checked' : '') + ' data-toggle="' + esc(t.id) + '" />' +
          '<div>' +
            '<div class="title">' + esc(t.title) + '</div>' +
            (t.owner_email ? '<div class="owner">' + esc(t.owner_email) + '</div>' : '') +
          '</div>' +
        '</div>' +
        '<button class="danger" data-delete="' + esc(t.id) + '">Delete</button>' +
      '</li>'
    )).join("");
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) return;
    await fetch("/api/cakebase/v1/collections/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title,
        done: false,
        owner_email: ownerInput.value.trim() || undefined,
      }),
    });
    titleInput.value = "";
    await loadTasks();
  });

  listEl.addEventListener("change", async (e) => {
    const id = e.target && e.target.getAttribute("data-toggle");
    if (!id) return;
    await fetch("/api/cakebase/v1/collections/tasks/" + encodeURIComponent(id), {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ done: Boolean(e.target.checked) }),
    });
    await loadTasks();
  });

  listEl.addEventListener("click", async (e) => {
    const id = e.target && e.target.getAttribute("data-delete");
    if (!id) return;
    await fetch("/api/cakebase/v1/collections/tasks/" + encodeURIComponent(id), {
      method: "DELETE",
    });
    await loadTasks();
  });

  loadTasks();
})();
</script>
</body>
</html>`;
}

/**
 * Full-stack BFF app using @cakebase/sdk/proxy and @cakebase/sdk/server.
 * Switching from local dev to a remote $5 VPS only changes env vars:
 *   CAKEBASE_URL & CAKEBASE_PROXY_SECRET
 */
export function createVpsBffApp(opts: VpsBffAppOptions = {}): VpsBffApp {
	const cakebaseUrl = opts.cakebaseUrl ?? process.env.CAKEBASE_URL ?? "http://127.0.0.1:8080";
	const proxySecret = opts.proxySecret ?? process.env.CAKEBASE_PROXY_SECRET;
	const tenantId = opts.tenantId ?? process.env.CAKEBASE_TENANT_ID ?? "default";
	const branch = opts.branch ?? process.env.CAKEBASE_BRANCH ?? "main";
	const port = opts.port ?? Number(process.env.APP_PORT ?? 3000);
	const hostname = opts.hostname ?? process.env.APP_HOST ?? "127.0.0.1";

	const proxyOptions = {
		targetUrl: cakebaseUrl,
		pathPrefix: "/api/cakebase",
		proxySecret,
		allowedPathPrefixes: ["/v1/", "/ofrep/"],
		resolveTenant: () => tenantId,
		resolveBranch: () => branch,
	};

	// Demonstrates @cakebase/sdk/proxy Next.js-compatible handler
	const nextProxy = createNextProxy(proxyOptions);

	// Demonstrates @cakebase/sdk/server typed server client
	const sdk = createServerClient({
		baseUrl: cakebaseUrl,
		proxySecret,
		tenantId,
		branch,
	});

	let bunServer: ReturnType<typeof Bun.serve> | null = null;

	const fetchHandler = async (req: Request): Promise<Response> => {
		const url = new URL(req.url);

		// 1. Proxy browser requests to /api/cakebase/* -> Cakebase backend
		const proxied = await nextProxy(req);
		if (proxied) {
			return proxied;
		}

		// 2. Direct BFF endpoint using @cakebase/sdk/server
		if (url.pathname === "/api/tasks" && req.method === "GET") {
			const data = await sdk.collections.list("tasks");
			return Response.json(data);
		}
		if (url.pathname === "/api/tasks" && req.method === "POST") {
			const body = (await req.json()) as Record<string, unknown>;
			const created = await sdk.collections.create("tasks", body);
			return Response.json(created, { status: 201 });
		}
		if (url.pathname === "/api/health" && req.method === "GET") {
			return forwardToCakebase(
				new Request(`${url.origin}/api/cakebase/healthz`, { method: "GET" }),
				{
					targetUrl: cakebaseUrl,
					pathPrefix: "/api/cakebase",
					proxySecret,
				},
			);
		}

		// 3. Tasks UI
		if (url.pathname === "/" && req.method === "GET") {
			return new Response(renderTasksUi(cakebaseUrl), {
				status: 200,
				headers: { "content-type": "text/html; charset=utf-8" },
			});
		}

		return Response.json({ error: "Not found" }, { status: 404 });
	};

	return {
		fetch: fetchHandler,
		start() {
			if (!bunServer) {
				bunServer = Bun.serve({
					hostname,
					port,
					fetch: fetchHandler,
				});
			}
			const actualPort = bunServer.port ?? port;
			const actualHost = bunServer.hostname ?? hostname;
			return {
				url: `http://${actualHost}:${actualPort}`,
				port: actualPort,
				hostname: actualHost,
			};
		},
		stop() {
			if (bunServer) {
				bunServer.stop(true);
				bunServer = null;
			}
		},
	};
}

if (import.meta.main) {
	const app = createVpsBffApp();
	const addr = app.start();
	console.log(`Cakebase Tasks BFF listening at ${addr.url}`);
	console.log(
		`  Proxying /api/cakebase/* -> ${process.env.CAKEBASE_URL ?? "http://127.0.0.1:8080"}`,
	);

	const shutdown = () => {
		app.stop();
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}
