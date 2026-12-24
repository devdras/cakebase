import {
	type CakebaseInstance,
	type CollectionSchema,
	type CreateCakebaseOptions,
	createCakebase,
	defineRpc,
	insertRecord,
	listRecords,
} from "@cakebase/core";
import { z } from "zod";

export const DESKTOP_COLLECTIONS: CollectionSchema[] = [
	{
		name: "tasks",
		fields: [
			{ name: "title", type: "text", required: true },
			{ name: "done", type: "boolean", defaultValue: false },
			{ name: "tag", type: "text", defaultValue: "inbox" },
		],
	},
	{
		name: "snippets",
		fields: [
			{ name: "title", type: "text", required: true },
			{ name: "language", type: "text", required: true },
			{ name: "code", type: "text", required: true },
		],
	},
];

function renderDesktopHtml(): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cakebase QuickDesk</title>
<style>
  :root {
    --bg: #0d0a0c;
    --surface: #171216;
    --surface-2: #211920;
    --border: #322530;
    --text: #fdf2f8;
    --muted: #b39aa9;
    --accent: #ff6ab5;
    --accent-hover: #ff85c2;
    --accent-dim: rgba(255, 106, 181, 0.14);
    --green: #34d399;
    --danger: #fb7185;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: radial-gradient(circle at top right, rgba(255, 106, 181, 0.12), transparent 38%), var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height: 1.5;
    min-height: 100vh;
    padding: 28px 24px 48px;
  }
  .shell {
    max-width: 820px;
    margin: 0 auto;
    display: grid;
    gap: 18px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--border);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .logo {
    width: 42px;
    height: 42px;
    border-radius: 12px;
    background: var(--accent-dim);
    border: 1px solid rgba(255, 106, 181, 0.35);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }
  h1 {
    font-size: 1.35rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--text);
  }
  .subtitle {
    color: var(--muted);
    font-size: 0.82rem;
  }
  .status-pill {
    font-size: 0.76rem;
    color: var(--muted);
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 5px 11px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    white-space: nowrap;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--muted);
  }
  .dot.live {
    background: var(--green);
    box-shadow: 0 0 8px rgba(52, 211, 153, 0.65);
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 14px;
    padding: 16px;
    display: grid;
    gap: 12px;
  }
  .card-title {
    font-size: 0.82rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
  .composer-row {
    display: grid;
    grid-template-columns: 1fr 120px auto;
    gap: 10px;
  }
  @media (max-width: 600px) {
    .composer-row { grid-template-columns: 1fr; }
  }
  input, select, button {
    font: inherit;
    font-size: 0.92rem;
    border-radius: 10px;
    border: 1px solid var(--border);
  }
  input, select {
    background: var(--surface-2);
    color: var(--text);
    padding: 9px 12px;
    outline: none;
  }
  input:focus, select:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-dim);
  }
  input::placeholder { color: #7f6876; }
  button {
    cursor: pointer;
    font-weight: 600;
    padding: 9px 16px;
    transition: background 0.15s ease, transform 0.05s ease;
  }
  button:active { transform: translateY(1px); }
  #add-task-btn {
    background: var(--accent);
    color: #0d0a0c;
    border-color: transparent;
  }
  #add-task-btn:hover { background: var(--accent-hover); }
  .task-list {
    display: grid;
    gap: 8px;
    list-style: none;
  }
  .task-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 10px;
  }
  .task-item.done .task-text {
    text-decoration: line-through;
    color: var(--muted);
  }
  .task-check {
    width: 17px;
    height: 17px;
    accent-color: var(--accent);
    cursor: pointer;
    flex-shrink: 0;
  }
  .task-text {
    flex: 1;
    min-width: 0;
    word-break: break-word;
  }
  .tag-badge {
    font-size: 0.72rem;
    font-weight: 600;
    padding: 2px 9px;
    border-radius: 999px;
    background: var(--accent-dim);
    color: var(--accent);
    border: 1px solid rgba(255, 106, 181, 0.28);
  }
  .del-btn {
    background: transparent;
    border: 1px solid transparent;
    color: var(--muted);
    padding: 4px 8px;
    font-size: 0.8rem;
  }
  .del-btn:hover {
    color: var(--danger);
    background: rgba(251, 113, 133, 0.12);
    border-color: rgba(251, 113, 133, 0.28);
  }
  .empty {
    text-align: center;
    color: var(--muted);
    font-size: 0.88rem;
    padding: 18px 12px;
    border: 1px dashed var(--border);
    border-radius: 10px;
  }
  .search-results {
    display: grid;
    gap: 6px;
    font-size: 0.86rem;
  }
  .search-hit {
    padding: 7px 10px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .search-kind {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--accent);
    font-weight: 700;
  }
</style>
</head>
<body>
<div class="shell">
  <header>
    <div class="brand">
      <div class="logo" aria-hidden="true">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
          <path d="M4 13c0-1.1.9-2 2-2h12a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5Z" fill="#ff6ab5" fill-opacity="0.22" stroke="#ff6ab5" stroke-width="1.6"/>
          <path d="M4 14.5c1.5 1.2 3 1.2 4.5 0s3-1.2 4.5 0 3 1.2 4.5 0c1-.8 1.8-.9 2.5-.6" stroke="#ff6ab5" stroke-width="1.6" stroke-linecap="round"/>
          <path d="M12 7.5v3.5" stroke="#fdf2f8" stroke-width="1.6" stroke-linecap="round"/>
          <path d="M12 3.5c1.1 1.2 1.1 2.4 0 3.2-1.1-.8-1.1-2 0-3.2Z" fill="#ff6ab5"/>
        </svg>
      </div>
      <div>
        <h1>Cakebase QuickDesk</h1>
        <div class="subtitle">In-Process Library Mode · Zero Sidecar · Local 3-File WAL SQLite</div>
      </div>
    </div>
    <span class="status-pill"><span id="sse-dot" class="dot"></span>SSE Live</span>
  </header>

  <section class="card">
    <div class="card-title">Quick Search (In-Process RPC)</div>
    <input id="search-input" type="search" placeholder="Search tasks and code snippets..." autocomplete="off" />
    <div id="search-results" class="search-results"></div>
  </section>

  <section class="card">
    <div class="card-title">Quick Capture</div>
    <div class="composer-row">
      <input id="task-title" type="text" placeholder="Capture a task..." autocomplete="off" />
      <select id="task-tag" aria-label="Task tag">
        <option value="inbox">inbox</option>
        <option value="work">work</option>
        <option value="idea">idea</option>
        <option value="ship">ship</option>
      </select>
      <button id="add-task-btn" type="button">Add Task</button>
    </div>
    <ul id="task-list" class="task-list">
      <li class="empty">No tasks yet. Capture something above.</li>
    </ul>
  </section>
</div>

<script>
  const tasks = new Map();

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderTasks() {
    const list = document.getElementById("task-list");
    const items = Array.from(tasks.values()).reverse();
    if (items.length === 0) {
      list.innerHTML = '<li class="empty">No tasks yet. Capture something above.</li>';
      return;
    }
    list.innerHTML = items.map((task) => {
      const done = Boolean(task.done);
      const id = escapeHtml(task.id);
      const title = escapeHtml(task.title);
      const tag = escapeHtml(task.tag || "inbox");
      return '<li class="task-item' + (done ? " done" : "") + '" data-id="' + id + '">' +
        '<input class="task-check" type="checkbox" data-toggle-id="' + id + '"' + (done ? " checked" : "") + ' />' +
        '<span class="task-text">' + title + '</span>' +
        '<span class="tag-badge">' + tag + '</span>' +
        '<button class="del-btn" type="button" data-delete-id="' + id + '">Delete</button>' +
      '</li>';
    }).join("");
  }

  async function loadTasks() {
    const res = await fetch("/v1/collections/tasks");
    if (!res.ok) return;
    const payload = await res.json();
    tasks.clear();
    for (const row of (payload.data || [])) {
      if (row && row.id) tasks.set(row.id, row);
    }
    renderTasks();
  }

  async function addTask() {
    const titleInput = document.getElementById("task-title");
    const tagSelect = document.getElementById("task-tag");
    const title = titleInput.value.trim();
    if (!title) return;
    const res = await fetch("/v1/collections/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, tag: tagSelect.value || "inbox", done: false }),
    });
    if (!res.ok) return;
    const payload = await res.json();
    if (payload.data && payload.data.id) {
      tasks.set(payload.data.id, payload.data);
      titleInput.value = "";
      renderTasks();
    }
  }

  document.getElementById("add-task-btn").addEventListener("click", () => {
    void addTask();
  });

  document.getElementById("task-title").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void addTask();
    }
  });

  document.getElementById("task-list").addEventListener("change", async (e) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    const id = target.dataset.toggleId;
    if (!id) return;
    const res = await fetch("/v1/collections/tasks/" + encodeURIComponent(id), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: target.checked }),
    });
    if (res.ok) {
      const payload = await res.json();
      if (payload.data && payload.data.id) {
        tasks.set(payload.data.id, payload.data);
        renderTasks();
      }
    }
  });

  document.getElementById("task-list").addEventListener("click", async (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    const id = target.dataset.deleteId;
    if (!id) return;
    const res = await fetch("/v1/collections/tasks/" + encodeURIComponent(id), {
      method: "DELETE",
    });
    if (res.ok) {
      tasks.delete(id);
      renderTasks();
    }
  });

  let searchTimer = 0;
  document.getElementById("search-input").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const query = e.target.value.trim();
    const box = document.getElementById("search-results");
    if (!query) {
      box.innerHTML = "";
      return;
    }
    searchTimer = setTimeout(async () => {
      const res = await fetch("/v1/rpc/desktop.searchAll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      if (!res.ok) return;
      const payload = await res.json();
      const result = payload.result || { tasks: [], snippets: [] };
      const hits = [];
      for (const t of result.tasks || []) {
        hits.push('<div class="search-hit"><span>' + escapeHtml(t.title) + '</span><span class="search-kind">task</span></div>');
      }
      for (const s of result.snippets || []) {
        hits.push('<div class="search-hit"><span>' + escapeHtml(s.title) + ' (' + escapeHtml(s.language) + ')</span><span class="search-kind">snippet</span></div>');
      }
      box.innerHTML = hits.length > 0 ? hits.join("") : '<div class="empty">No matches found.</div>';
    }, 80);
  });

  const sseDot = document.getElementById("sse-dot");
  const stream = new EventSource("/v1/realtime/collections/tasks");
  stream.addEventListener("connected", () => sseDot.classList.add("live"));
  stream.addEventListener("create", (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.record && msg.record.id) {
        tasks.set(msg.record.id, msg.record);
        renderTasks();
      }
    } catch {}
  });
  stream.addEventListener("update", (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.record && msg.record.id) {
        tasks.set(msg.record.id, msg.record);
        renderTasks();
      }
    } catch {}
  });
  stream.addEventListener("delete", (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.recordId) {
        tasks.delete(msg.recordId);
        renderTasks();
      }
    } catch {}
  });

  void loadTasks();
</script>
</body>
</html>`;
}

export async function createBunDesktopApp(
	opts: Partial<CreateCakebaseOptions> = {},
): Promise<CakebaseInstance> {
	let appRef: CakebaseInstance | null = null;
	const requireApp = (): CakebaseInstance => {
		if (!appRef) {
			throw new Error("Desktop app is not initialized yet");
		}
		return appRef;
	};

	const quickCapture = defineRpc({
		name: "desktop.quickCapture",
		description: "Insert a task in-process and publish a realtime SSE update",
		input: z.object({
			title: z.string().min(1),
			tag: z.string().min(1).optional(),
		}),
		output: z.object({
			task: z.record(z.string(), z.unknown()),
		}),
		risk: "write",
		handler: async (input, ctx) => {
			const instance = requireApp();
			const conn = await instance.branches.getConnection(ctx.branch);
			const task = await insertRecord(conn, "tasks", ctx.tenantId, {
				title: input.title,
				tag: input.tag ?? "inbox",
				done: false,
			});
			instance.server.realtimeHub.publishCollectionEvent({
				type: "create",
				collection: "tasks",
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				recordId: String(task.id ?? ""),
				record: task,
			});
			return { task };
		},
	});

	const searchAll = defineRpc({
		name: "desktop.searchAll",
		description: "Search both tasks and snippets in-process with zero network hops",
		input: z.object({
			query: z.string(),
		}),
		output: z.object({
			tasks: z.array(z.record(z.string(), z.unknown())),
			snippets: z.array(z.record(z.string(), z.unknown())),
		}),
		risk: "read",
		handler: async (input, ctx) => {
			const instance = requireApp();
			const conn = await instance.branches.getConnection(ctx.branch);
			const q = input.query.trim().toLowerCase();
			const [allTasks, allSnippets] = await Promise.all([
				listRecords(conn, "tasks", ctx.tenantId),
				listRecords(conn, "snippets", ctx.tenantId),
			]);
			if (!q) {
				return { tasks: allTasks, snippets: allSnippets };
			}
			const tasks = allTasks.filter(
				(row) =>
					String(row.title ?? "")
						.toLowerCase()
						.includes(q) ||
					String(row.tag ?? "")
						.toLowerCase()
						.includes(q),
			);
			const snippets = allSnippets.filter(
				(row) =>
					String(row.title ?? "")
						.toLowerCase()
						.includes(q) ||
					String(row.language ?? "")
						.toLowerCase()
						.includes(q) ||
					String(row.code ?? "")
						.toLowerCase()
						.includes(q),
			);
			return { tasks, snippets };
		},
	});

	const html = renderDesktopHtml();
	const userExtraRoutes = opts.extraRoutes;

	const app = await createCakebase({
		mode: "library",
		hostname: "127.0.0.1",
		port: opts.port ?? 0,
		...(opts.dataDir ? { dataDir: opts.dataDir } : {}),
		...(opts.masterKey ? { masterKey: opts.masterKey } : {}),
		collections: DESKTOP_COLLECTIONS,
		rpcs: [quickCapture, searchAll, ...(opts.rpcs ?? [])],
		...opts,
		extraRoutes: (router) => {
			router.add(
				"GET",
				"/",
				() =>
					new Response(html, {
						status: 200,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					}),
				{ roles: ["all", "api"], tag: "ui" },
			);
			userExtraRoutes?.(router);
		},
	});

	appRef = app;

	const mainConn = await app.branches.getConnection("main");
	await app.product.setFlag(mainConn, {
		tenantId: "default",
		key: "compact_mode",
		defaultValue: false,
		description: "Use compact row density in Cakebase QuickDesk",
	});

	return app;
}
