import {
	type CakebaseInstance,
	type CollectionSchema,
	type CreateCakebaseOptions,
	createCakebase,
	defineRpc,
	getRecord,
	insertRecord,
	listRecords,
	updateRecord,
} from "@cakebase/core";
import { z } from "zod";

export const BESZEL_COLLECTIONS: CollectionSchema[] = [
	{
		name: "systems",
		fields: [
			{ name: "name", type: "text", required: true },
			{ name: "host", type: "text", required: true, unique: true },
			{ name: "status", type: "text", required: true, defaultValue: "pending" },
			{ name: "cpu_pct", type: "real", defaultValue: 0 },
			{ name: "mem_pct", type: "real", defaultValue: 0 },
			{ name: "disk_pct", type: "real", defaultValue: 0 },
			{ name: "last_seen_at", type: "timestamp" },
		],
		indexes: [{ name: "idx_systems_status", fields: ["status"] }],
	},
	{
		name: "alert_contacts",
		fields: [
			{ name: "name", type: "text", required: true },
			{ name: "webhook_url", type: "text", required: true },
		],
	},
];

export const DEFAULT_ALERT_RULE_ID = "beszel-high-load-error";

export interface BeszelMonitorOptions extends Partial<CreateCakebaseOptions> {
	alertWebhookUrl?: string;
}

function renderDashboardHtml(): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Beszel Monitor — Cakebase</title>
<style>
  :root {
    --bg: #0b0e14;
    --surface: #131823;
    --surface-2: #1a2130;
    --border: #252f45;
    --text: #e6edf7;
    --muted: #8b9ab5;
    --green: #34d399;
    --amber: #fbbf24;
    --red: #f87171;
    --blue: #60a5fa;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height: 1.5;
    padding: 24px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 18px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 24px;
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand h1 { font-size: 1.25rem; font-weight: 600; letter-spacing: -0.02em; }
  .badge {
    font-size: 0.72rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 3px 8px;
    border-radius: 999px;
    background: rgba(96, 165, 250, 0.14);
    color: var(--blue);
    border: 1px solid rgba(96, 165, 250, 0.35);
  }
  .status-pills { display: flex; gap: 10px; font-size: 0.8rem; color: var(--muted); }
  .pill { display: inline-flex; align-items: center; gap: 6px; background: var(--surface); border: 1px solid var(--border); padding: 4px 10px; border-radius: 999px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--amber); }
  .dot.live { background: var(--green); box-shadow: 0 0 8px rgba(52, 211, 153, 0.7); }
  .layout { display: grid; grid-template-columns: 1.4fr 1fr; gap: 20px; }
  @media (max-width: 960px) { .layout { grid-template-columns: 1fr; } }
  .section-title { font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px; }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px;
    transition: border-color 0.2s ease;
  }
  .card.alert { border-color: rgba(248, 113, 113, 0.65); }
  .card-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px; }
  .host-name { font-weight: 600; font-size: 0.98rem; }
  .host-addr { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.76rem; color: var(--muted); }
  .state {
    font-size: 0.7rem;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 6px;
    text-transform: uppercase;
  }
  .state.up { background: rgba(52, 211, 153, 0.14); color: var(--green); }
  .state.degraded, .state.critical { background: rgba(248, 113, 113, 0.16); color: var(--red); }
  .state.pending { background: rgba(251, 191, 36, 0.14); color: var(--amber); }
  .metric { margin-top: 10px; }
  .metric-row { display: flex; justify-content: space-between; font-size: 0.78rem; color: var(--muted); margin-bottom: 4px; }
  .bar { height: 7px; background: var(--surface-2); border-radius: 999px; overflow: hidden; }
  .bar > span { display: block; height: 100%; border-radius: 999px; background: var(--blue); transition: width 0.25s ease; }
  .bar > span.warn { background: var(--amber); }
  .bar > span.crit { background: var(--red); }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    max-height: 520px;
  }
  .logs {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.76rem;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .log-line { padding: 6px 8px; border-radius: 6px; background: var(--surface-2); border-left: 3px solid var(--blue); }
  .log-line.error, .log-line.fatal { border-left-color: var(--red); }
  .log-line.warn { border-left-color: var(--amber); }
  .empty { color: var(--muted); font-size: 0.85rem; padding: 20px; border: 1px dashed var(--border); border-radius: 10px; text-align: center; }
</style>
</head>
<body>
  <header>
    <div class="brand">
      <h1>Beszel Monitor</h1>
      <span class="badge">3-File WAL SQLite</span>
    </div>
    <div class="status-pills">
      <span class="pill"><span id="sysDot" class="dot"></span>Systems SSE</span>
      <span class="pill"><span id="logDot" class="dot"></span>Logs SSE</span>
    </div>
  </header>

  <main class="layout">
    <section>
      <div class="section-title">Monitored Systems</div>
      <div id="systemsGrid" class="grid">
        <div class="empty">Waiting for registered hosts...</div>
      </div>
    </section>

    <section class="panel">
      <div class="section-title">Live Heartbeat &amp; Alert Stream</div>
      <div id="logsFeed" class="logs">
        <div class="empty">Streaming from logs.db via SSE...</div>
      </div>
    </section>
  </main>

<script>
  const systems = new Map();
  const grid = document.getElementById("systemsGrid");
  const logsFeed = document.getElementById("logsFeed");
  const sysDot = document.getElementById("sysDot");
  const logDot = document.getElementById("logDot");
  const maxLogs = 40;

  function barClass(val) {
    if (val >= 90) return "crit";
    if (val >= 75) return "warn";
    return "";
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function renderSystems() {
    if (systems.size === 0) {
      grid.innerHTML = '<div class="empty">Waiting for registered hosts...</div>';
      return;
    }
    const items = Array.from(systems.values()).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    grid.innerHTML = items.map((s) => {
      const cpu = Number(s.cpu_pct || 0);
      const mem = Number(s.mem_pct || 0);
      const disk = Number(s.disk_pct || 0);
      const st = String(s.status || "pending").toLowerCase();
      const isAlert = st === "degraded" || st === "critical" || cpu >= 90 || mem >= 90;
      return \`
        <article class="card \${isAlert ? "alert" : ""}">
          <div class="card-head">
            <div>
              <div class="host-name">\${escapeHtml(s.name)}</div>
              <div class="host-addr">\${escapeHtml(s.host)}</div>
            </div>
            <span class="state \${escapeHtml(st)}">\${escapeHtml(st)}</span>
          </div>
          <div class="metric">
            <div class="metric-row"><span>CPU</span><span>\${cpu.toFixed(1)}%</span></div>
            <div class="bar"><span class="\${barClass(cpu)}" style="width:\${Math.min(100, cpu)}%"></span></div>
          </div>
          <div class="metric">
            <div class="metric-row"><span>MEM</span><span>\${mem.toFixed(1)}%</span></div>
            <div class="bar"><span class="\${barClass(mem)}" style="width:\${Math.min(100, mem)}%"></span></div>
          </div>
          <div class="metric">
            <div class="metric-row"><span>DISK</span><span>\${disk.toFixed(1)}%</span></div>
            <div class="bar"><span class="\${barClass(disk)}" style="width:\${Math.min(100, disk)}%"></span></div>
          </div>
        </article>\`;
    }).join("");
  }

  function pushLog(entry) {
    if (logsFeed.querySelector(".empty")) logsFeed.innerHTML = "";
    const el = document.createElement("div");
    const lvl = String(entry.level || "info").toLowerCase();
    el.className = "log-line " + lvl;
    const ts = new Date(entry.tsMs || Date.now()).toLocaleTimeString();
    el.textContent = "[" + ts + "] [" + lvl.toUpperCase() + "] " + (entry.service || "agent") + " — " + (entry.message || "");
    logsFeed.prepend(el);
    while (logsFeed.children.length > maxLogs) {
      logsFeed.removeChild(logsFeed.lastChild);
    }
  }

  fetch("/v1/collections/systems")
    .then((r) => r.json())
    .then((res) => {
      for (const row of (res.data || [])) systems.set(row.id, row);
      renderSystems();
    })
    .catch(() => {});

  const sysSource = new EventSource("/v1/realtime/collections/systems");
  sysSource.addEventListener("connected", () => sysDot.classList.add("live"));
  for (const evName of ["create", "update"]) {
    sysSource.addEventListener(evName, (e) => {
      try {
        const msg = JSON.parse(e.data);
        if (msg.record && msg.record.id) {
          systems.set(msg.record.id, msg.record);
          renderSystems();
        }
      } catch {}
    });
  }
  sysSource.addEventListener("delete", (e) => {
    try {
      const msg = JSON.parse(e.data);
      if (msg.recordId) {
        systems.delete(msg.recordId);
        renderSystems();
      }
    } catch {}
  });

  const logSource = new EventSource("/_admin/api/logs/stream");
  logSource.addEventListener("connected", () => logDot.classList.add("live"));
  logSource.onmessage = (e) => {
    try {
      pushLog(JSON.parse(e.data));
    } catch {}
  };
</script>
</body>
</html>`;
}

export async function createBeszelMonitor(
	opts: BeszelMonitorOptions = {},
): Promise<CakebaseInstance> {
	const alertWebhookUrl = opts.alertWebhookUrl ?? "https://hooks.example.com/beszel-alerts";
	let appRef: CakebaseInstance | null = null;

	const requireApp = (): CakebaseInstance => {
		if (!appRef) {
			throw new Error("BeszelMonitor instance is still initializing");
		}
		return appRef;
	};

	const registerSystem = defineRpc({
		name: "registerSystem",
		description: "Register a monitored server host in the systems collection",
		input: z.object({
			name: z.string().min(1).max(120),
			host: z.string().min(1).max(255),
		}),
		output: z.object({
			system: z.record(z.string(), z.unknown()),
		}),
		risk: "write",
		handler: async (input, ctx) => {
			const app = requireApp();
			const conn = await app.branches.getConnection(ctx.branch);
			const nowIso = new Date().toISOString();
			const record = await insertRecord(conn, "systems", ctx.tenantId, {
				name: input.name,
				host: input.host,
				status: "pending",
				cpu_pct: 0,
				mem_pct: 0,
				disk_pct: 0,
				last_seen_at: nowIso,
			});

			app.server.realtimeHub.publishCollectionEvent({
				type: "create",
				collection: "systems",
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				recordId: String(record.id ?? ""),
				record,
			});

			return { system: record };
		},
	});

	const ingestAgentHeartbeat = defineRpc({
		name: "ingestAgentHeartbeat",
		description:
			"Ingest a server agent heartbeat: updates systems row in app.db, appends structured telemetry to logs.db, broadcasts to SSE/logStream, and evaluates stream alert rules",
		input: z.object({
			systemId: z.string().min(1),
			cpuPct: z.number().min(0).max(100),
			memPct: z.number().min(0).max(100),
			diskPct: z.number().min(0).max(100),
			netInMbps: z.number().min(0).default(0),
			netOutMbps: z.number().min(0).default(0),
			statusCode: z.number().int().min(100).max(599).default(200),
			message: z.string().max(500).optional(),
		}),
		output: z.object({
			system: z.record(z.string(), z.unknown()),
			logId: z.string(),
			level: z.string(),
			triggeredAlerts: z.number().int().nonnegative(),
			trappedAlerts: z.number().int().nonnegative(),
		}),
		risk: "write",
		handler: async (input, ctx) => {
			const app = requireApp();
			const conn = await app.branches.getConnection(ctx.branch);
			const existing = await getRecord(conn, "systems", ctx.tenantId, input.systemId);
			if (!existing) {
				throw new Error(`System "${input.systemId}" not found`);
			}

			const isCritical = input.statusCode >= 500 || input.cpuPct >= 90 || input.memPct >= 92;
			const isWarning = !isCritical && (input.cpuPct >= 75 || input.memPct >= 80);
			const status = isCritical ? "critical" : isWarning ? "degraded" : "up";
			const level = isCritical ? "error" : isWarning ? "warn" : "info";
			const lastSeenAt = new Date().toISOString();

			const updated = await updateRecord(conn, "systems", ctx.tenantId, input.systemId, {
				status,
				cpu_pct: input.cpuPct,
				mem_pct: input.memPct,
				disk_pct: input.diskPct,
				last_seen_at: lastSeenAt,
			});

			if (!updated) {
				throw new Error(`Failed to update system "${input.systemId}"`);
			}

			// Live collection update for connected dashboard clients (SSE + WebSocket)
			app.server.realtimeHub.publishCollectionEvent({
				type: "update",
				collection: "systems",
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				recordId: String(updated.id ?? input.systemId),
				record: updated,
			});

			// Write telemetry into separate logs.db (no write contention with app.db!)
			const sqliteSet = await app.branches.getSqliteSet(ctx.branch);
			if (!sqliteSet) {
				throw new Error(`SQLite set unavailable for branch "${ctx.branch}"`);
			}

			const msg =
				input.message ??
				`heartbeat ${String(existing.name)} cpu=${input.cpuPct}% mem=${input.memPct}% disk=${input.diskPct}% net=${input.netInMbps}/${input.netOutMbps}Mbps`;

			const entries = app.observability.ingestOtlpLogs(
				sqliteSet.logs,
				{
					service: `agent:${String(existing.host)}`,
					level,
					statusCode: input.statusCode,
					message: msg,
					attributes: {
						systemId: input.systemId,
						systemName: existing.name,
						host: existing.host,
						cpuPct: input.cpuPct,
						memPct: input.memPct,
						diskPct: input.diskPct,
						netInMbps: input.netInMbps,
						netOutMbps: input.netOutMbps,
					},
				},
				{ branch: ctx.branch, tenantId: ctx.tenantId },
			);

			const entry = entries[0]!;
			app.logStream.publish(entry);

			const alertEvents = await app.alerts.evaluateLogEntry(sqliteSet.logs, entry);
			const trappedAlerts = alertEvents.filter((ev) => ev.status === "trapped").length;

			return {
				system: updated,
				logId: entry.id,
				level: entry.level,
				triggeredAlerts: alertEvents.length,
				trappedAlerts,
			};
		},
	});

	const listSystemSummary = defineRpc({
		name: "listSystemSummary",
		description: "List all monitored hosts with aggregated observability time-series metrics",
		input: z.object({
			metric: z.enum(["logs", "errors", "status_5xx", "latency_p95", "requests"]).default("logs"),
			bucketMs: z.number().int().min(1_000).max(3_600_000).default(60_000),
		}),
		output: z.object({
			systems: z.array(z.record(z.string(), z.unknown())),
			timeSeries: z.object({
				timestamps: z.array(z.number()),
				values: z.array(z.number()),
				summary: z.object({
					total: z.number(),
					errors: z.number(),
					errorRate: z.number(),
					p50Ms: z.number(),
					p95Ms: z.number(),
					p99Ms: z.number(),
				}),
			}),
		}),
		risk: "read",
		handler: async (input, ctx) => {
			const app = requireApp();
			const conn = await app.branches.getConnection(ctx.branch);
			const systems = await listRecords(conn, "systems", ctx.tenantId);
			const sqliteSet = await app.branches.getSqliteSet(ctx.branch);
			if (!sqliteSet) {
				throw new Error(`SQLite set unavailable for branch "${ctx.branch}"`);
			}

			const ts = app.observability.queryTimeSeries(sqliteSet.logs, {
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				metric: input.metric,
				bucketMs: input.bucketMs,
			});

			return {
				systems,
				timeSeries: {
					timestamps: ts.timestamps,
					values: ts.values,
					summary: ts.summary,
				},
			};
		},
	});

	const dashboardHtml = renderDashboardHtml();
	const userExtraRoutes = opts.extraRoutes;

	const app = await createCakebase({
		mode: "library",
		...opts,
		collections: opts.collections ?? BESZEL_COLLECTIONS,
		rpcs: [registerSystem, ingestAgentHeartbeat, listSystemSummary, ...(opts.rpcs ?? [])],
		extraRoutes: (router) => {
			router.add(
				"GET",
				"/",
				() =>
					new Response(dashboardHtml, {
						status: 200,
						headers: { "Content-Type": "text/html; charset=utf-8" },
					}),
				{ roles: ["all", "api"], tag: "ui" },
			);
			userExtraRoutes?.(router);
		},
	});

	appRef = app;

	// Pre-configure default high-load / error alert rule on main (cloned automatically to branches)
	const mainSqlite = await app.branches.getSqliteSet("main");
	if (mainSqlite) {
		app.alerts.createRule(mainSqlite.logs, {
			id: DEFAULT_ALERT_RULE_ID,
			branch: "main",
			tenantId: "default",
			name: "High Load / Agent Error Alert",
			kind: "stream",
			enabled: true,
			condition: {
				level: "error",
				statusMin: 500,
				thresholdCount: 1,
				windowMs: 60_000,
			},
			action: {
				type: "webhook",
				url: alertWebhookUrl,
			},
			cooldownMs: 0,
		});
	}

	return app;
}
