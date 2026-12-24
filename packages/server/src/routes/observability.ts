import { Database } from "bun:sqlite";
import type { BranchManager } from "@cakebase/db";
import type {
	AlertAction,
	AlertCondition,
	AlertEngine,
	AlertRuleKind,
	DashboardPanel,
	LogStreamBus,
	ObservabilityStore,
	TimeSeriesMetric,
} from "@cakebase/observability";
import type { Router } from "../router.ts";

export interface ObservabilityRouteDeps {
	store: ObservabilityStore;
	stream: LogStreamBus;
	alertEngine: AlertEngine;
	branchManager: BranchManager;
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
		},
	});
}

async function readJsonBody(req: Request): Promise<unknown> {
	const text = await req.text();
	if (!text.trim()) return {};
	return JSON.parse(text);
}

function parseOptionalInt(value: string | null): number | undefined {
	if (value === null || value === "") return undefined;
	const n = Number.parseInt(value, 10);
	return Number.isFinite(n) ? n : undefined;
}

const VALID_METRICS = new Set<TimeSeriesMetric>([
	"logs",
	"errors",
	"status_5xx",
	"latency_p95",
	"requests",
]);

export function registerObservabilityRoutes(router: Router, deps: ObservabilityRouteDeps): void {
	const fallbackDbs = new Map<string, Database>();

	const getLogsDb = async (branch: string): Promise<Database> => {
		const sqliteSet = await deps.branchManager.getSqliteSet(branch);
		if (sqliteSet?.logs) {
			return sqliteSet.logs;
		}
		let db = fallbackDbs.get(branch);
		if (!db) {
			db = new Database(":memory:");
			fallbackDbs.set(branch, db);
		}
		return db;
	};

	// OTLP logs ingest
	router.add(
		"POST",
		"/v1/otlp/logs",
		async (ctx) => {
			let payload: unknown;
			try {
				payload = await readJsonBody(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}
			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const entries = deps.store.ingestOtlpLogs(db, payload, { branch, tenantId });

			const alertEvents = [];
			for (const entry of entries) {
				deps.stream.publish(entry);
				const triggered = await deps.alertEngine.evaluateLogEntry(db, entry);
				alertEvents.push(...triggered);
			}

			return jsonResponse({
				ok: true,
				ingested: entries.length,
				alertsTriggered: alertEvents.length,
			});
		},
		{ roles: ["api", "all"], tag: "observability" },
	);

	// OTLP traces ingest
	router.add(
		"POST",
		"/v1/otlp/traces",
		async (ctx) => {
			let payload: unknown;
			try {
				payload = await readJsonBody(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}
			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const spans = deps.store.ingestOtlpTraces(db, payload, { branch, tenantId });
			return jsonResponse({ ok: true, ingested: spans.length });
		},
		{ roles: ["api", "all"], tag: "observability" },
	);

	// Browser navigator.sendBeacon telemetry ingest
	router.add(
		"POST",
		"/v1/telemetry/beacon",
		async (ctx) => {
			let payload: unknown;
			try {
				payload = await readJsonBody(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}
			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const entries = deps.store.ingestBeacon(db, payload, { branch, tenantId });
			for (const entry of entries) {
				deps.stream.publish(entry);
				await deps.alertEngine.evaluateLogEntry(db, entry);
			}
			return jsonResponse({ ok: true, ingested: entries.length });
		},
		{ roles: ["api", "all"], tag: "observability" },
	);

	// Live SSE log stream (public API)
	router.add(
		"GET",
		"/v1/observability/logs/stream",
		(ctx) => {
			const params = ctx.url.searchParams;
			return deps.stream.createLogSseResponse(ctx.req, {
				branch: params.get("branch") ?? ctx.requestContext.branch,
				tenantId: params.get("tenantId") ?? ctx.requestContext.tenantId,
				level: params.get("level") ?? undefined,
				service: params.get("service") ?? undefined,
			});
		},
		{ roles: ["api", "all"], tag: "observability" },
	);

	// Live SSE log stream (admin)
	router.add(
		"GET",
		"/_admin/api/logs/stream",
		(ctx) => {
			const params = ctx.url.searchParams;
			return deps.stream.createLogSseResponse(ctx.req, {
				branch: params.get("branch") ?? ctx.requestContext.branch,
				tenantId: params.get("tenantId") ?? ctx.requestContext.tenantId,
				level: params.get("level") ?? undefined,
				service: params.get("service") ?? undefined,
			});
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	// Query hot logs
	router.add(
		"GET",
		"/_admin/api/observability/logs",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const logs = deps.store.queryLogs(db, {
				branch,
				tenantId,
				level: params.get("level") ?? undefined,
				service: params.get("service") ?? undefined,
				statusMin: parseOptionalInt(params.get("statusMin")),
				search: params.get("search") ?? undefined,
				sinceMs: parseOptionalInt(params.get("sinceMs")),
				untilMs: parseOptionalInt(params.get("untilMs")),
				limit: parseOptionalInt(params.get("limit")),
			});
			return jsonResponse({ logs });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	// Query traces
	router.add(
		"GET",
		"/_admin/api/observability/traces",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const traces = deps.store.queryTraces(db, {
				branch,
				tenantId,
				traceId: params.get("traceId") ?? undefined,
				service: params.get("service") ?? undefined,
				name: params.get("name") ?? undefined,
				statusMin: parseOptionalInt(params.get("statusMin")),
				minDurationMs: parseOptionalInt(params.get("minDurationMs")),
				sinceMs: parseOptionalInt(params.get("sinceMs")),
				untilMs: parseOptionalInt(params.get("untilMs")),
				limit: parseOptionalInt(params.get("limit")),
			});
			return jsonResponse({ traces });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	// Time-series + percentiles + topRoutes for uPlot
	router.add(
		"GET",
		"/_admin/api/observability/query",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const rawMetric = params.get("metric") ?? "logs";
			const metric = VALID_METRICS.has(rawMetric as TimeSeriesMetric)
				? (rawMetric as TimeSeriesMetric)
				: "logs";
			const db = await getLogsDb(branch);
			const result = deps.store.queryTimeSeries(db, {
				branch,
				tenantId,
				metric,
				bucketMs: parseOptionalInt(params.get("bucketMs")),
				sinceMs: parseOptionalInt(params.get("sinceMs")),
				untilMs: parseOptionalInt(params.get("untilMs")),
				service: params.get("service") ?? undefined,
			});
			return jsonResponse(result);
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	// Alerts CRUD + evaluation
	router.add(
		"GET",
		"/_admin/api/alerts",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const rules = deps.alertEngine.listRules(db, { branch, tenantId });
			return jsonResponse({ rules });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	router.add(
		"POST",
		"/_admin/api/alerts",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				const parsed = await readJsonBody(ctx.req);
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
					return jsonResponse({ error: "Body must be a JSON object" }, 400);
				}
				body = parsed as Record<string, unknown>;
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}
			const name = typeof body.name === "string" ? body.name.trim() : "";
			const kind =
				body.kind === "scheduled_sql" ? "scheduled_sql" : body.kind === "stream" ? "stream" : null;
			if (!name || !kind || !body.action || typeof body.action !== "object") {
				return jsonResponse(
					{ error: "name, kind (stream|scheduled_sql), and action are required" },
					400,
				);
			}
			const branch =
				typeof body.branch === "string" && body.branch.trim()
					? body.branch
					: ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" && body.tenantId.trim()
					? body.tenantId
					: ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const rule = deps.alertEngine.createRule(db, {
				id: typeof body.id === "string" ? body.id : undefined,
				branch,
				tenantId,
				name,
				kind: kind as AlertRuleKind,
				enabled: typeof body.enabled === "boolean" ? body.enabled : true,
				condition:
					body.condition && typeof body.condition === "object"
						? (body.condition as AlertCondition)
						: {},
				action: body.action as AlertAction,
				cooldownMs: typeof body.cooldownMs === "number" ? body.cooldownMs : undefined,
			});
			return jsonResponse({ rule }, 201);
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	router.add(
		"DELETE",
		"/_admin/api/alerts/:id",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const deleted = deps.alertEngine.deleteRule(db, ctx.params.id, { branch, tenantId });
			if (!deleted) return jsonResponse({ error: "Alert rule not found" }, 404);
			return jsonResponse({ ok: true });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	router.add(
		"GET",
		"/_admin/api/alerts/events",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const events = deps.alertEngine.listEvents(db, {
				branch,
				tenantId,
				ruleId: params.get("ruleId") ?? undefined,
				limit: parseOptionalInt(params.get("limit")),
			});
			return jsonResponse({ events });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	router.add(
		"POST",
		"/_admin/api/alerts/evaluate",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const events = await deps.alertEngine.evaluateScheduledRules(db, { branch, tenantId });
			return jsonResponse({ ok: true, events });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	// Dashboards CRUD
	router.add(
		"GET",
		"/_admin/api/dashboards",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const dashboards = deps.store.listDashboards(db, { branch, tenantId });
			return jsonResponse({ dashboards });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	router.add(
		"POST",
		"/_admin/api/dashboards",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				const parsed = await readJsonBody(ctx.req);
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
					return jsonResponse({ error: "Body must be a JSON object" }, 400);
				}
				body = parsed as Record<string, unknown>;
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}
			const name = typeof body.name === "string" ? body.name.trim() : "";
			if (!name) {
				return jsonResponse({ error: "name is required" }, 400);
			}
			const branch =
				typeof body.branch === "string" && body.branch.trim()
					? body.branch
					: ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" && body.tenantId.trim()
					? body.tenantId
					: ctx.requestContext.tenantId;
			const panels = Array.isArray(body.panels) ? (body.panels as DashboardPanel[]) : [];
			const db = await getLogsDb(branch);
			const dashboard = deps.store.saveDashboard(db, {
				id: typeof body.id === "string" ? body.id : undefined,
				branch,
				tenantId,
				name,
				panels,
			});
			return jsonResponse({ dashboard }, 201);
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);

	router.add(
		"DELETE",
		"/_admin/api/dashboards/:id",
		async (ctx) => {
			const params = ctx.url.searchParams;
			const branch = params.get("branch") ?? ctx.requestContext.branch;
			const tenantId = params.get("tenantId") ?? ctx.requestContext.tenantId;
			const db = await getLogsDb(branch);
			const deleted = deps.store.deleteDashboard(db, ctx.params.id, { branch, tenantId });
			if (!deleted) return jsonResponse({ error: "Dashboard not found" }, 404);
			return jsonResponse({ ok: true });
		},
		{ roles: ["all", "admin"], tag: "observability" },
	);
}
