import type { Database } from "bun:sqlite";
import { scrubObject, scrubString } from "./pii.ts";

export interface IngestContext {
	branch: string;
	tenantId: string;
}

export interface LogEntry {
	id: string;
	branch: string;
	tenantId: string;
	service: string;
	level: string;
	statusCode: number | null;
	message: string;
	traceId: string | null;
	spanId: string | null;
	attributes: Record<string, unknown>;
	tsMs: number;
}

export interface TraceSpan {
	id: string;
	branch: string;
	tenantId: string;
	traceId: string;
	spanId: string;
	parentSpanId: string | null;
	name: string;
	service: string;
	durationMs: number;
	statusCode: number | null;
	attributes: Record<string, unknown>;
	tsMs: number;
}

export type DashboardPanelType = "timeseries" | "bar" | "stat" | "percentiles" | "table";

export interface DashboardPanel {
	id: string;
	type: DashboardPanelType;
	title: string;
	metric?: TimeSeriesMetric;
	query?: Record<string, unknown>;
	config?: Record<string, unknown>;
}

export interface Dashboard {
	id: string;
	branch: string;
	tenantId: string;
	name: string;
	panels: DashboardPanel[];
	createdAt: string;
	updatedAt: string;
}

export interface SaveDashboardInput {
	id?: string;
	branch: string;
	tenantId: string;
	name: string;
	panels: DashboardPanel[];
}

export interface LogQueryFilter {
	branch?: string;
	tenantId?: string;
	level?: string;
	service?: string;
	statusMin?: number;
	search?: string;
	sinceMs?: number;
	untilMs?: number;
	limit?: number;
}

export interface TraceQueryFilter {
	branch?: string;
	tenantId?: string;
	traceId?: string;
	service?: string;
	name?: string;
	statusMin?: number;
	minDurationMs?: number;
	sinceMs?: number;
	untilMs?: number;
	limit?: number;
}

export type TimeSeriesMetric = "logs" | "errors" | "status_5xx" | "latency_p95" | "requests";

export interface TimeSeriesQuery {
	branch?: string;
	tenantId?: string;
	metric: TimeSeriesMetric;
	bucketMs?: number;
	sinceMs?: number;
	untilMs?: number;
	service?: string;
}

export interface TimeSeriesResult {
	timestamps: number[];
	values: number[];
	summary: {
		total: number;
		errors: number;
		errorRate: number;
		p50Ms: number;
		p95Ms: number;
		p99Ms: number;
	};
	topRoutes: Array<{
		label: string;
		count: number;
		errorRate: number;
	}>;
}

interface LogRow {
	id: string;
	branch: string;
	tenant_id: string;
	service: string;
	level: string;
	status_code: number | null;
	message: string;
	trace_id: string | null;
	span_id: string | null;
	attributes_json: string;
	ts_ms: number;
}

interface TraceRow {
	id: string;
	branch: string;
	tenant_id: string;
	trace_id: string;
	span_id: string;
	parent_span_id: string | null;
	name: string;
	service: string;
	duration_ms: number;
	status_code: number | null;
	attributes_json: string;
	ts_ms: number;
}

interface DashboardRow {
	id: string;
	branch: string;
	tenant_id: string;
	name: string;
	panels_json: string;
	created_at: string;
	updated_at: string;
}

const initializedDbs = new WeakSet<Database>();

export function ensureObservabilitySchema(db: Database): void {
	if (initializedDbs.has(db)) return;
	db.exec(`
		CREATE TABLE IF NOT EXISTS _cakebase_logs (
			id TEXT PRIMARY KEY,
			branch TEXT NOT NULL,
			tenant_id TEXT NOT NULL,
			service TEXT NOT NULL,
			level TEXT NOT NULL,
			status_code INTEGER,
			message TEXT NOT NULL,
			trace_id TEXT,
			span_id TEXT,
			attributes_json TEXT NOT NULL,
			ts_ms INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_cb_logs_branch_tenant_ts
			ON _cakebase_logs (branch, tenant_id, ts_ms DESC);
		CREATE INDEX IF NOT EXISTS idx_cb_logs_level
			ON _cakebase_logs (level);
		CREATE INDEX IF NOT EXISTS idx_cb_logs_service
			ON _cakebase_logs (service);
		CREATE INDEX IF NOT EXISTS idx_cb_logs_trace
			ON _cakebase_logs (trace_id);

		CREATE TABLE IF NOT EXISTS _cakebase_traces (
			id TEXT PRIMARY KEY,
			branch TEXT NOT NULL,
			tenant_id TEXT NOT NULL,
			trace_id TEXT NOT NULL,
			span_id TEXT NOT NULL,
			parent_span_id TEXT,
			name TEXT NOT NULL,
			service TEXT NOT NULL,
			duration_ms REAL NOT NULL,
			status_code INTEGER,
			attributes_json TEXT NOT NULL,
			ts_ms INTEGER NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_cb_traces_branch_tenant_ts
			ON _cakebase_traces (branch, tenant_id, ts_ms DESC);
		CREATE INDEX IF NOT EXISTS idx_cb_traces_trace_id
			ON _cakebase_traces (trace_id);

		CREATE TABLE IF NOT EXISTS _cakebase_dashboards (
			id TEXT PRIMARY KEY,
			branch TEXT NOT NULL,
			tenant_id TEXT NOT NULL,
			name TEXT NOT NULL,
			panels_json TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_cb_dashboards_branch_tenant
			ON _cakebase_dashboards (branch, tenant_id);
	`);
	initializedDbs.add(db);
}

function safeJsonParse(raw: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
		return {};
	} catch {
		return {};
	}
}

function safeJsonParseArray<T>(raw: string): T[] {
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as T[]) : [];
	} catch {
		return [];
	}
}

function extractOtlpAnyValue(val: unknown): unknown {
	if (val === null || val === undefined || typeof val !== "object") return val;
	const rec = val as Record<string, unknown>;
	if ("stringValue" in rec) return rec.stringValue;
	if ("intValue" in rec) return Number(rec.intValue);
	if ("doubleValue" in rec) return Number(rec.doubleValue);
	if ("boolValue" in rec) return Boolean(rec.boolValue);
	if ("arrayValue" in rec && rec.arrayValue && typeof rec.arrayValue === "object") {
		const values = (rec.arrayValue as Record<string, unknown>).values;
		if (Array.isArray(values)) return values.map(extractOtlpAnyValue);
	}
	if ("kvlistValue" in rec && rec.kvlistValue && typeof rec.kvlistValue === "object") {
		const values = (rec.kvlistValue as Record<string, unknown>).values;
		if (Array.isArray(values)) return otlpAttributesToRecord(values);
	}
	return val;
}

function otlpAttributesToRecord(attrs: unknown): Record<string, unknown> {
	if (!attrs) return {};
	if (Array.isArray(attrs)) {
		const out: Record<string, unknown> = {};
		for (const item of attrs) {
			if (item && typeof item === "object" && "key" in item) {
				const rec = item as { key: unknown; value?: unknown };
				if (typeof rec.key === "string") {
					out[rec.key] = extractOtlpAnyValue(rec.value);
				}
			}
		}
		return out;
	}
	if (typeof attrs === "object") {
		return { ...(attrs as Record<string, unknown>) };
	}
	return {};
}

function nanoToMs(nano: unknown, fallbackMs: number): number {
	if (typeof nano === "string" && /^\d+$/.test(nano)) {
		const big = BigInt(nano);
		return Number(big / 1_000_000n);
	}
	if (typeof nano === "number" && Number.isFinite(nano)) {
		return nano > 1e14 ? Math.floor(nano / 1e6) : Math.floor(nano);
	}
	return fallbackMs;
}

function normalizeLevel(severityText: unknown, severityNumber: unknown): string {
	if (typeof severityText === "string" && severityText.trim()) {
		const lower = severityText.trim().toLowerCase();
		if (lower.startsWith("err")) return "error";
		if (lower.startsWith("warn")) return "warn";
		if (lower.startsWith("fat") || lower.startsWith("crit")) return "fatal";
		if (lower.startsWith("deb") || lower.startsWith("trace")) return "debug";
		if (lower.startsWith("info")) return "info";
		return lower;
	}
	if (typeof severityNumber === "number") {
		if (severityNumber >= 21) return "fatal";
		if (severityNumber >= 17) return "error";
		if (severityNumber >= 13) return "warn";
		if (severityNumber >= 9) return "info";
		return "debug";
	}
	return "info";
}

function extractStatusCode(
	rec: Record<string, unknown>,
	attrs: Record<string, unknown>,
): number | null {
	const candidates = [
		rec.statusCode,
		rec.status_code,
		attrs["http.status_code"],
		attrs["http.response.status_code"],
		attrs.statusCode,
		attrs.status_code,
	];
	for (const c of candidates) {
		if (typeof c === "number" && Number.isFinite(c)) return Math.trunc(c);
		if (typeof c === "string" && /^\d+$/.test(c)) return Number.parseInt(c, 10);
	}
	return null;
}

function extractDurationMs(attrs: Record<string, unknown>): number | null {
	const candidates = [
		attrs.durationMs,
		attrs.duration_ms,
		attrs.latencyMs,
		attrs.latency_ms,
		attrs["http.duration_ms"],
	];
	for (const c of candidates) {
		if (typeof c === "number" && Number.isFinite(c) && c >= 0) return c;
		if (typeof c === "string") {
			const n = Number(c);
			if (Number.isFinite(n) && n >= 0) return n;
		}
	}
	return null;
}

function computePercentile(sorted: number[], p: number): number {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return Math.round(sorted[idx] * 100) / 100;
}

function mapLogRow(row: LogRow): LogEntry {
	return {
		id: row.id,
		branch: row.branch,
		tenantId: row.tenant_id,
		service: row.service,
		level: row.level,
		statusCode: row.status_code,
		message: row.message,
		traceId: row.trace_id,
		spanId: row.span_id,
		attributes: safeJsonParse(row.attributes_json),
		tsMs: row.ts_ms,
	};
}

function mapTraceRow(row: TraceRow): TraceSpan {
	return {
		id: row.id,
		branch: row.branch,
		tenantId: row.tenant_id,
		traceId: row.trace_id,
		spanId: row.span_id,
		parentSpanId: row.parent_span_id,
		name: row.name,
		service: row.service,
		durationMs: row.duration_ms,
		statusCode: row.status_code,
		attributes: safeJsonParse(row.attributes_json),
		tsMs: row.ts_ms,
	};
}

function mapDashboardRow(row: DashboardRow): Dashboard {
	return {
		id: row.id,
		branch: row.branch,
		tenantId: row.tenant_id,
		name: row.name,
		panels: safeJsonParseArray<DashboardPanel>(row.panels_json),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export class ObservabilityStore {
	private insertLogEntry(db: Database, entry: LogEntry): void {
		db.query(
			`INSERT INTO _cakebase_logs
				(id, branch, tenant_id, service, level, status_code, message, trace_id, span_id, attributes_json, ts_ms)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			entry.id,
			entry.branch,
			entry.tenantId,
			entry.service,
			entry.level,
			entry.statusCode,
			entry.message,
			entry.traceId,
			entry.spanId,
			JSON.stringify(entry.attributes),
			entry.tsMs,
		);
	}

	private insertTraceSpan(db: Database, span: TraceSpan): void {
		db.query(
			`INSERT INTO _cakebase_traces
				(id, branch, tenant_id, trace_id, span_id, parent_span_id, name, service, duration_ms, status_code, attributes_json, ts_ms)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			span.id,
			span.branch,
			span.tenantId,
			span.traceId,
			span.spanId,
			span.parentSpanId,
			span.name,
			span.service,
			span.durationMs,
			span.statusCode,
			JSON.stringify(span.attributes),
			span.tsMs,
		);
	}

	ingestOtlpLogs(db: Database, payload: unknown, ctx: IngestContext): LogEntry[] {
		ensureObservabilitySchema(db);
		const now = Date.now();
		const entries: LogEntry[] = [];

		const pushSimple = (item: Record<string, unknown>, fallbackService = "app") => {
			const rawAttrs = otlpAttributesToRecord(item.attributes);
			const attrs = scrubObject(rawAttrs);
			const rawMsg =
				typeof item.message === "string"
					? item.message
					: item.body !== undefined
						? String(extractOtlpAnyValue(item.body) ?? "")
						: "";
			const entry: LogEntry = {
				id: crypto.randomUUID(),
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				service: scrubString(
					typeof item.service === "string" && item.service.trim()
						? item.service
						: typeof rawAttrs["service.name"] === "string"
							? rawAttrs["service.name"]
							: fallbackService,
				),
				level: normalizeLevel(item.level ?? item.severityText, item.severityNumber),
				statusCode: extractStatusCode(item, rawAttrs),
				message: scrubString(rawMsg),
				traceId: typeof item.traceId === "string" ? item.traceId : null,
				spanId: typeof item.spanId === "string" ? item.spanId : null,
				attributes: attrs,
				tsMs:
					typeof item.tsMs === "number" && Number.isFinite(item.tsMs)
						? Math.floor(item.tsMs)
						: nanoToMs(item.timeUnixNano ?? item.observedTimeUnixNano, now),
			};
			this.insertLogEntry(db, entry);
			entries.push(entry);
		};

		if (Array.isArray(payload)) {
			for (const item of payload) {
				if (item && typeof item === "object") {
					pushSimple(item as Record<string, unknown>);
				}
			}
			return entries;
		}

		if (payload && typeof payload === "object") {
			const obj = payload as Record<string, unknown>;
			if (Array.isArray(obj.resourceLogs)) {
				for (const rl of obj.resourceLogs) {
					if (!rl || typeof rl !== "object") continue;
					const rlObj = rl as Record<string, unknown>;
					const resourceAttrs = otlpAttributesToRecord(
						(rlObj.resource as Record<string, unknown> | undefined)?.attributes,
					);
					const defaultService =
						typeof resourceAttrs["service.name"] === "string"
							? resourceAttrs["service.name"]
							: "app";
					const scopeLogs = Array.isArray(rlObj.scopeLogs) ? rlObj.scopeLogs : [];
					for (const sl of scopeLogs) {
						if (!sl || typeof sl !== "object") continue;
						const records = Array.isArray((sl as Record<string, unknown>).logRecords)
							? ((sl as Record<string, unknown>).logRecords as unknown[])
							: [];
						for (const rec of records) {
							if (!rec || typeof rec !== "object") continue;
							const recObj = rec as Record<string, unknown>;
							const mergedAttrs = {
								...resourceAttrs,
								...otlpAttributesToRecord(recObj.attributes),
							};
							pushSimple(
								{
									...recObj,
									service: defaultService,
									attributes: mergedAttrs,
								},
								defaultService,
							);
						}
					}
				}
				return entries;
			}

			if (Array.isArray(obj.logs)) {
				for (const item of obj.logs) {
					if (item && typeof item === "object") {
						pushSimple(item as Record<string, unknown>);
					}
				}
				return entries;
			}

			pushSimple(obj);
		}

		return entries;
	}

	ingestOtlpTraces(db: Database, payload: unknown, ctx: IngestContext): TraceSpan[] {
		ensureObservabilitySchema(db);
		const now = Date.now();
		const spans: TraceSpan[] = [];

		const pushSpan = (item: Record<string, unknown>, fallbackService = "app") => {
			const rawAttrs = otlpAttributesToRecord(item.attributes);
			const attrs = scrubObject(rawAttrs);
			const startMs =
				typeof item.tsMs === "number" && Number.isFinite(item.tsMs)
					? Math.floor(item.tsMs)
					: nanoToMs(item.startTimeUnixNano, now);
			let durationMs =
				typeof item.durationMs === "number" && Number.isFinite(item.durationMs)
					? item.durationMs
					: 0;
			if (!durationMs && item.startTimeUnixNano && item.endTimeUnixNano) {
				try {
					const diffNs =
						BigInt(String(item.endTimeUnixNano)) - BigInt(String(item.startTimeUnixNano));
					if (diffNs > 0n) {
						durationMs = Number(diffNs) / 1_000_000;
					}
				} catch {
					// ignore malformed nanos
				}
			}
			const statusObj = item.status as Record<string, unknown> | undefined;
			const statusCode =
				extractStatusCode(item, rawAttrs) ??
				(statusObj && typeof statusObj.code === "number" ? Math.trunc(statusObj.code) : null);

			const span: TraceSpan = {
				id: crypto.randomUUID(),
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				traceId:
					typeof item.traceId === "string" && item.traceId.trim()
						? item.traceId
						: crypto.randomUUID().replaceAll("-", ""),
				spanId:
					typeof item.spanId === "string" && item.spanId.trim()
						? item.spanId
						: crypto.randomUUID().replaceAll("-", "").slice(0, 16),
				parentSpanId:
					typeof item.parentSpanId === "string" && item.parentSpanId.trim()
						? item.parentSpanId
						: null,
				name: scrubString(typeof item.name === "string" ? item.name : "span"),
				service: scrubString(
					typeof item.service === "string" && item.service.trim()
						? item.service
						: typeof rawAttrs["service.name"] === "string"
							? rawAttrs["service.name"]
							: fallbackService,
				),
				durationMs: Math.round(Math.max(0, durationMs) * 100) / 100,
				statusCode,
				attributes: attrs,
				tsMs: startMs,
			};
			this.insertTraceSpan(db, span);
			spans.push(span);
		};

		if (Array.isArray(payload)) {
			for (const item of payload) {
				if (item && typeof item === "object") {
					pushSpan(item as Record<string, unknown>);
				}
			}
			return spans;
		}

		if (payload && typeof payload === "object") {
			const obj = payload as Record<string, unknown>;
			if (Array.isArray(obj.resourceSpans)) {
				for (const rs of obj.resourceSpans) {
					if (!rs || typeof rs !== "object") continue;
					const rsObj = rs as Record<string, unknown>;
					const resourceAttrs = otlpAttributesToRecord(
						(rsObj.resource as Record<string, unknown> | undefined)?.attributes,
					);
					const defaultService =
						typeof resourceAttrs["service.name"] === "string"
							? resourceAttrs["service.name"]
							: "app";
					const scopeSpans = Array.isArray(rsObj.scopeSpans) ? rsObj.scopeSpans : [];
					for (const ss of scopeSpans) {
						if (!ss || typeof ss !== "object") continue;
						const list = Array.isArray((ss as Record<string, unknown>).spans)
							? ((ss as Record<string, unknown>).spans as unknown[])
							: [];
						for (const sp of list) {
							if (!sp || typeof sp !== "object") continue;
							const spObj = sp as Record<string, unknown>;
							const mergedAttrs = {
								...resourceAttrs,
								...otlpAttributesToRecord(spObj.attributes),
							};
							pushSpan(
								{ ...spObj, service: defaultService, attributes: mergedAttrs },
								defaultService,
							);
						}
					}
				}
				return spans;
			}

			if (Array.isArray(obj.spans)) {
				for (const item of obj.spans) {
					if (item && typeof item === "object") {
						pushSpan(item as Record<string, unknown>);
					}
				}
				return spans;
			}

			pushSpan(obj);
		}

		return spans;
	}

	ingestBeacon(db: Database, payload: unknown, ctx: IngestContext): LogEntry[] {
		ensureObservabilitySchema(db);
		const now = Date.now();
		const cleanPayload = scrubObject(payload);
		const items: Record<string, unknown>[] = [];

		if (Array.isArray(cleanPayload)) {
			for (const x of cleanPayload) {
				if (x && typeof x === "object") items.push(x as Record<string, unknown>);
			}
		} else if (cleanPayload && typeof cleanPayload === "object") {
			const obj = cleanPayload as Record<string, unknown>;
			if (Array.isArray(obj.events)) {
				for (const x of obj.events) {
					if (x && typeof x === "object") items.push(x as Record<string, unknown>);
				}
			} else {
				items.push(obj);
			}
		}

		const entries: LogEntry[] = [];
		for (const item of items) {
			const kind = typeof item.type === "string" ? item.type : "event";
			const isError = kind === "error" || kind === "unhandledrejection" || item.level === "error";
			const message =
				typeof item.message === "string"
					? item.message
					: typeof item.name === "string"
						? `${kind}: ${item.name}`
						: `beacon:${kind}`;
			const entry: LogEntry = {
				id: crypto.randomUUID(),
				branch: ctx.branch,
				tenantId: ctx.tenantId,
				service: typeof item.service === "string" && item.service.trim() ? item.service : "browser",
				level: isError ? "error" : normalizeLevel(item.level, undefined),
				statusCode: extractStatusCode(item, {}),
				message: scrubString(message),
				traceId: typeof item.traceId === "string" ? item.traceId : null,
				spanId: typeof item.spanId === "string" ? item.spanId : null,
				attributes: {
					beaconType: kind,
					...(item.attributes && typeof item.attributes === "object"
						? (item.attributes as Record<string, unknown>)
						: {}),
					...(typeof item.url === "string" ? { url: item.url } : {}),
					...(typeof item.metric === "string" ? { metric: item.metric } : {}),
					...(typeof item.value === "number" ? { value: item.value } : {}),
					...(typeof item.stack === "string" ? { stack: item.stack } : {}),
				},
				tsMs:
					typeof item.tsMs === "number" && Number.isFinite(item.tsMs) ? Math.floor(item.tsMs) : now,
			};
			this.insertLogEntry(db, entry);
			entries.push(entry);
		}
		return entries;
	}

	queryLogs(db: Database, filter: LogQueryFilter = {}): LogEntry[] {
		ensureObservabilitySchema(db);
		const where: string[] = [];
		const params: Array<string | number> = [];

		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		if (filter.level) {
			where.push("level = ?");
			params.push(filter.level.toLowerCase());
		}
		if (filter.service) {
			where.push("service = ?");
			params.push(filter.service);
		}
		if (typeof filter.statusMin === "number") {
			where.push("status_code >= ?");
			params.push(filter.statusMin);
		}
		if (filter.search) {
			where.push("message LIKE ?");
			params.push(`%${filter.search}%`);
		}
		if (typeof filter.sinceMs === "number") {
			where.push("ts_ms >= ?");
			params.push(Math.floor(filter.sinceMs));
		}
		if (typeof filter.untilMs === "number") {
			where.push("ts_ms <= ?");
			params.push(Math.floor(filter.untilMs));
		}

		let sql = `SELECT id, branch, tenant_id, service, level, status_code, message, trace_id, span_id, attributes_json, ts_ms
			FROM _cakebase_logs`;
		if (where.length > 0) sql += ` WHERE ${where.join(" AND ")}`;
		sql += " ORDER BY ts_ms DESC LIMIT ?";
		const limit = Math.min(1000, Math.max(1, Math.floor(filter.limit ?? 100)));
		params.push(limit);

		const rows = db.query<LogRow, Array<string | number>>(sql).all(...params);
		return rows.map(mapLogRow);
	}

	queryTraces(db: Database, filter: TraceQueryFilter = {}): TraceSpan[] {
		ensureObservabilitySchema(db);
		const where: string[] = [];
		const params: Array<string | number> = [];

		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		if (filter.traceId) {
			where.push("trace_id = ?");
			params.push(filter.traceId);
		}
		if (filter.service) {
			where.push("service = ?");
			params.push(filter.service);
		}
		if (filter.name) {
			where.push("name LIKE ?");
			params.push(`%${filter.name}%`);
		}
		if (typeof filter.statusMin === "number") {
			where.push("status_code >= ?");
			params.push(filter.statusMin);
		}
		if (typeof filter.minDurationMs === "number") {
			where.push("duration_ms >= ?");
			params.push(filter.minDurationMs);
		}
		if (typeof filter.sinceMs === "number") {
			where.push("ts_ms >= ?");
			params.push(Math.floor(filter.sinceMs));
		}
		if (typeof filter.untilMs === "number") {
			where.push("ts_ms <= ?");
			params.push(Math.floor(filter.untilMs));
		}

		let sql = `SELECT id, branch, tenant_id, trace_id, span_id, parent_span_id, name, service, duration_ms, status_code, attributes_json, ts_ms
			FROM _cakebase_traces`;
		if (where.length > 0) sql += ` WHERE ${where.join(" AND ")}`;
		sql += " ORDER BY ts_ms DESC LIMIT ?";
		const limit = Math.min(1000, Math.max(1, Math.floor(filter.limit ?? 100)));
		params.push(limit);

		const rows = db.query<TraceRow, Array<string | number>>(sql).all(...params);
		return rows.map(mapTraceRow);
	}

	queryTimeSeries(db: Database, query: TimeSeriesQuery): TimeSeriesResult {
		ensureObservabilitySchema(db);
		const now = Date.now();
		const untilMs = typeof query.untilMs === "number" ? Math.floor(query.untilMs) : now;
		const sinceMs =
			typeof query.sinceMs === "number" ? Math.floor(query.sinceMs) : untilMs - 3_600_000;
		const bucketMs = Math.max(1_000, Math.floor(query.bucketMs ?? 60_000));

		const logRows = this.queryLogs(db, {
			branch: query.branch,
			tenantId: query.tenantId,
			service: query.service,
			sinceMs,
			untilMs,
			limit: 1000,
		});
		const traceRows = this.queryTraces(db, {
			branch: query.branch,
			tenantId: query.tenantId,
			service: query.service,
			sinceMs,
			untilMs,
			limit: 1000,
		});

		const bucketStart = Math.floor(sinceMs / bucketMs) * bucketMs;
		const bucketEnd = Math.floor(untilMs / bucketMs) * bucketMs;
		const bucketMap = new Map<
			number,
			{ total: number; errors: number; status5xx: number; latencies: number[] }
		>();
		for (let t = bucketStart; t <= bucketEnd; t += bucketMs) {
			bucketMap.set(t, { total: 0, errors: 0, status5xx: 0, latencies: [] });
		}

		let total = 0;
		let errors = 0;
		const allLatencies: number[] = [];
		const routeStats = new Map<string, { count: number; errors: number }>();

		for (const row of logRows) {
			const bucketKey = Math.floor(row.tsMs / bucketMs) * bucketMs;
			let bucket = bucketMap.get(bucketKey);
			if (!bucket) {
				bucket = { total: 0, errors: 0, status5xx: 0, latencies: [] };
				bucketMap.set(bucketKey, bucket);
			}
			const isErr =
				row.level === "error" ||
				row.level === "fatal" ||
				(row.statusCode !== null && row.statusCode >= 500);
			const is5xx = row.statusCode !== null && row.statusCode >= 500;
			total += 1;
			bucket.total += 1;
			if (isErr) {
				errors += 1;
				bucket.errors += 1;
			}
			if (is5xx) {
				bucket.status5xx += 1;
			}
			const dur = extractDurationMs(row.attributes);
			if (dur !== null) {
				allLatencies.push(dur);
				bucket.latencies.push(dur);
			}
			const labelRaw =
				row.attributes["http.route"] ?? row.attributes.route ?? row.attributes.path ?? row.service;
			const label = typeof labelRaw === "string" && labelRaw.trim() ? labelRaw : row.service;
			const stat = routeStats.get(label) ?? { count: 0, errors: 0 };
			stat.count += 1;
			if (isErr) stat.errors += 1;
			routeStats.set(label, stat);
		}

		for (const span of traceRows) {
			const bucketKey = Math.floor(span.tsMs / bucketMs) * bucketMs;
			let bucket = bucketMap.get(bucketKey);
			if (!bucket) {
				bucket = { total: 0, errors: 0, status5xx: 0, latencies: [] };
				bucketMap.set(bucketKey, bucket);
			}
			if (span.durationMs > 0) {
				allLatencies.push(span.durationMs);
				bucket.latencies.push(span.durationMs);
			}
		}

		const timestamps = Array.from(bucketMap.keys()).sort((a, b) => a - b);
		const values = timestamps.map((t) => {
			const b = bucketMap.get(t);
			if (!b) return 0;
			switch (query.metric) {
				case "errors":
					return b.errors;
				case "status_5xx":
					return b.status5xx;
				case "latency_p95": {
					const sorted = [...b.latencies].sort((x, y) => x - y);
					return computePercentile(sorted, 95);
				}
				case "requests":
				case "logs":
				default:
					return b.total;
			}
		});

		const sortedAll = [...allLatencies].sort((a, b) => a - b);
		const topRoutes = Array.from(routeStats.entries())
			.map(([label, stat]) => ({
				label,
				count: stat.count,
				errorRate: stat.count > 0 ? Math.round((stat.errors / stat.count) * 10000) / 10000 : 0,
			}))
			.sort((a, b) => b.count - a.count)
			.slice(0, 10);

		return {
			timestamps,
			values,
			summary: {
				total,
				errors,
				errorRate: total > 0 ? Math.round((errors / total) * 10000) / 10000 : 0,
				p50Ms: computePercentile(sortedAll, 50),
				p95Ms: computePercentile(sortedAll, 95),
				p99Ms: computePercentile(sortedAll, 99),
			},
			topRoutes,
		};
	}

	saveDashboard(db: Database, input: SaveDashboardInput): Dashboard {
		ensureObservabilitySchema(db);
		const now = new Date().toISOString();
		const id = input.id?.trim() || crypto.randomUUID();
		const existing = db
			.query<DashboardRow, [string]>("SELECT * FROM _cakebase_dashboards WHERE id = ?")
			.get(id);
		const cleanName = scrubString(input.name);
		const cleanPanels = scrubObject(input.panels);
		const createdAt = existing?.created_at ?? now;

		db.query(
			`INSERT INTO _cakebase_dashboards (id, branch, tenant_id, name, panels_json, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				panels_json = excluded.panels_json,
				updated_at = excluded.updated_at`,
		).run(id, input.branch, input.tenantId, cleanName, JSON.stringify(cleanPanels), createdAt, now);

		return {
			id,
			branch: input.branch,
			tenantId: input.tenantId,
			name: cleanName,
			panels: cleanPanels,
			createdAt,
			updatedAt: now,
		};
	}

	listDashboards(db: Database, filter: { branch?: string; tenantId?: string } = {}): Dashboard[] {
		ensureObservabilitySchema(db);
		const where: string[] = [];
		const params: string[] = [];
		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		let sql = "SELECT * FROM _cakebase_dashboards";
		if (where.length > 0) sql += ` WHERE ${where.join(" AND ")}`;
		sql += " ORDER BY updated_at DESC";
		return db
			.query<DashboardRow, string[]>(sql)
			.all(...params)
			.map(mapDashboardRow);
	}

	deleteDashboard(
		db: Database,
		id: string,
		filter: { branch?: string; tenantId?: string } = {},
	): boolean {
		ensureObservabilitySchema(db);
		const where = ["id = ?"];
		const params: string[] = [id];
		if (filter.branch) {
			where.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			where.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		const res = db
			.query(`DELETE FROM _cakebase_dashboards WHERE ${where.join(" AND ")}`)
			.run(...params);
		return res.changes > 0;
	}
}
