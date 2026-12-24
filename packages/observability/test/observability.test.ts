import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SqlExecutor } from "@cakebase/db";
import {
	AlertEngine,
	exportColdArchive,
	loadColdArchive,
	loadColdArchiveManifest,
	LogStreamBus,
	ObservabilityStore,
	type RedisPubSubAdapter,
	scrubObject,
	scrubString,
} from "../src/index.ts";

describe("PII scrubber", () => {
	it("redacts emails, credit cards, SSNs, JWT/Bearer tokens, and API keys", () => {
		const input = [
			"user=alice.smith@example.com",
			"cc=4532-1234-5678-9010",
			"ssn=123-45-6789",
			"auth=Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
			"jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
			"k1=cb_live_abcdef123456",
			"k2=cb_test_zyxwv987654",
			"k3=sk-1234567890abcdef",
		].join(" | ");

		const scrubbed = scrubString(input);
		expect(scrubbed).toContain("[REDACTED_EMAIL]");
		expect(scrubbed).toContain("[REDACTED_CC]");
		expect(scrubbed).toContain("[REDACTED_SSN]");
		expect(scrubbed).toContain("[REDACTED_TOKEN]");
		expect(scrubbed).toContain("[REDACTED_KEY]");
		expect(scrubbed).not.toContain("alice.smith@example.com");
		expect(scrubbed).not.toContain("4532-1234-5678-9010");
		expect(scrubbed).not.toContain("123-45-6789");
		expect(scrubbed).not.toContain("cb_live_abcdef123456");
		expect(scrubbed).not.toContain("cb_test_zyxwv987654");
		expect(scrubbed).not.toContain("sk-1234567890abcdef");
	});

	it("recursively scrubs sensitive keys and handles circular references", () => {
		const payload: Record<string, unknown> = {
			user: {
				email: "bob@example.com",
				password: "super-secret-password",
				apiKey: "plain-key",
				nested: {
					authorization: "Bearer abc.def.ghi",
					token: "tok_123",
					note: "Contact bob@example.com",
				},
			},
			items: ["ssn 999-88-7777", { cookie: "sid=xyz" }],
		};
		payload.self = payload;

		const clean = scrubObject(payload);
		const user = clean.user as Record<string, unknown>;
		const nested = user.nested as Record<string, unknown>;
		expect(user.email).toBe("[REDACTED_EMAIL]");
		expect(user.password).toBe("[REDACTED]");
		expect(user.apiKey).toBe("[REDACTED]");
		expect(nested.authorization).toBe("[REDACTED]");
		expect(nested.token).toBe("[REDACTED]");
		expect(nested.note).toBe("Contact [REDACTED_EMAIL]");
		expect((clean.items as unknown[])[0]).toBe("ssn [REDACTED_SSN]");
		expect(((clean.items as unknown[])[1] as Record<string, unknown>).cookie).toBe("[REDACTED]");
		expect(clean.self).toBe("[CIRCULAR]");
	});
});

describe("ObservabilityStore, time-series, dashboards & cold archive", () => {
	let tmpDir: string;
	let db: Database;
	let store: ObservabilityStore;

	beforeEach(() => {
		tmpDir = mkdtempSync(join(tmpdir(), "cakebase-obs-test-"));
		db = new Database(join(tmpDir, "logs.db"));
		db.exec("PRAGMA journal_mode = WAL;");
		store = new ObservabilityStore();
	});

	afterEach(() => {
		db.close();
		rmSync(tmpDir, { recursive: true, force: true });
	});

	it("ingests standard OTLP logs, scrubs PII before storage, and queries with filters", () => {
		const tsMs = 1_700_000_000_000;
		const inserted = store.ingestOtlpLogs(
			db,
			{
				resourceLogs: [
					{
						resource: {
							attributes: [{ key: "service.name", value: { stringValue: "billing-api" } }],
						},
						scopeLogs: [
							{
								logRecords: [
									{
										timeUnixNano: `${tsMs}000000`,
										severityText: "ERROR",
										body: { stringValue: "Payment failed for alice@example.com" },
										traceId: "trace-1",
										spanId: "span-1",
										attributes: [
											{ key: "http.status_code", value: { intValue: 502 } },
											{ key: "api_key", value: { stringValue: "cb_live_secret123" } },
											{ key: "durationMs", value: { doubleValue: 145.5 } },
											{ key: "http.route", value: { stringValue: "/v1/charge" } },
										],
									},
								],
							},
						],
					},
				],
			},
			{ branch: "main", tenantId: "tenant-a" },
		);

		expect(inserted).toHaveLength(1);
		expect(inserted[0].service).toBe("billing-api");
		expect(inserted[0].level).toBe("error");
		expect(inserted[0].statusCode).toBe(502);
		expect(inserted[0].message).toBe("Payment failed for [REDACTED_EMAIL]");
		expect(inserted[0].attributes.api_key).toBe("[REDACTED]");

		const logs = store.queryLogs(db, {
			branch: "main",
			tenantId: "tenant-a",
			level: "error",
			service: "billing-api",
			statusMin: 500,
			search: "REDACTED_EMAIL",
			sinceMs: tsMs - 1000,
			untilMs: tsMs + 1000,
		});
		expect(logs).toHaveLength(1);
		expect(logs[0].traceId).toBe("trace-1");
	});

	it("ingests OTLP traces and browser beacon payloads", () => {
		const baseMs = 1_700_000_010_000;
		const spans = store.ingestOtlpTraces(
			db,
			{
				resourceSpans: [
					{
						resource: {
							attributes: [{ key: "service.name", value: { stringValue: "web-api" } }],
						},
						scopeSpans: [
							{
								spans: [
									{
										traceId: "tr-100",
										spanId: "sp-100",
										name: "GET /users",
										startTimeUnixNano: `${baseMs}000000`,
										endTimeUnixNano: `${baseMs + 42}500000`,
										attributes: [{ key: "http.status_code", value: { intValue: 200 } }],
									},
								],
							},
						],
					},
				],
			},
			{ branch: "main", tenantId: "t1" },
		);
		expect(spans).toHaveLength(1);
		expect(spans[0].durationMs).toBe(42.5);
		expect(store.queryTraces(db, { traceId: "tr-100" })).toHaveLength(1);

		const beaconEntries = store.ingestBeacon(
			db,
			{
				events: [
					{ type: "error", message: "Uncaught error for dev@test.com", url: "/home" },
					{ type: "vital", name: "LCP", value: 1200 },
				],
			},
			{ branch: "main", tenantId: "t1" },
		);
		expect(beaconEntries).toHaveLength(2);
		expect(beaconEntries[0].level).toBe("error");
		expect(beaconEntries[0].message).toContain("[REDACTED_EMAIL]");
		expect(beaconEntries[1].service).toBe("browser");
	});

	it("aggregates uPlot time-series, percentiles, and topRoutes", () => {
		const start = 1_700_000_000_000;
		store.ingestOtlpLogs(
			db,
			[
				{
					level: "info",
					message: "ok",
					statusCode: 200,
					tsMs: start,
					attributes: { durationMs: 20, route: "/a" },
				},
				{
					level: "info",
					message: "ok",
					statusCode: 200,
					tsMs: start + 10_000,
					attributes: { durationMs: 50, route: "/a" },
				},
				{
					level: "error",
					message: "boom",
					statusCode: 500,
					tsMs: start + 65_000,
					attributes: { durationMs: 200, route: "/b" },
				},
				{
					level: "error",
					message: "fail",
					statusCode: 503,
					tsMs: start + 68_000,
					attributes: { durationMs: 500, route: "/a" },
				},
			],
			{ branch: "main", tenantId: "t1" },
		);

		const ts = store.queryTimeSeries(db, {
			branch: "main",
			tenantId: "t1",
			metric: "status_5xx",
			bucketMs: 60_000,
			sinceMs: start,
			untilMs: start + 120_000,
		});
		expect(ts.timestamps.length).toBeGreaterThanOrEqual(2);
		expect(ts.values.reduce((a, b) => a + b, 0)).toBe(2);
		expect(ts.summary.total).toBe(4);
		expect(ts.summary.errors).toBe(2);
		expect(ts.summary.errorRate).toBe(0.5);
		expect(ts.summary.p50Ms).toBe(50);
		expect(ts.summary.p95Ms).toBe(500);
		expect(ts.topRoutes[0].label).toBe("/a");
		expect(ts.topRoutes[0].count).toBe(3);

		const latencyTs = store.queryTimeSeries(db, {
			branch: "main",
			tenantId: "t1",
			metric: "latency_p95",
			bucketMs: 60_000,
			sinceMs: start,
			untilMs: start + 120_000,
		});
		expect(Math.max(...latencyTs.values)).toBe(500);
	});

	it("supports dashboard CRUD", () => {
		const saved = store.saveDashboard(db, {
			branch: "main",
			tenantId: "t1",
			name: "API Health",
			panels: [
				{ id: "p1", type: "timeseries", title: "5xx Spike", metric: "status_5xx" },
				{ id: "p2", type: "percentiles", title: "Latency" },
			],
		});
		expect(store.listDashboards(db, { branch: "main", tenantId: "t1" })).toHaveLength(1);
		expect(store.deleteDashboard(db, saved.id, { branch: "main", tenantId: "t1" })).toBe(true);
		expect(store.listDashboards(db, { branch: "main", tenantId: "t1" })).toHaveLength(0);
	});

	it("exports and reloads cold gzipped NDJSON archive with manifest", () => {
		const t0 = 1_700_000_000_000;
		store.ingestOtlpLogs(
			db,
			[
				{ level: "info", message: "old-1", tsMs: t0 },
				{ level: "warn", message: "old-2", tsMs: t0 + 1000 },
				{ level: "info", message: "new-1", tsMs: t0 + 10_000 },
			],
			{ branch: "main", tenantId: "t1" },
		);

		const archiveDir = join(tmpDir, "cold");
		const result = exportColdArchive(db, {
			outDir: archiveDir,
			branch: "main",
			tenantId: "t1",
			beforeMs: t0 + 5000,
			deleteExported: true,
		});

		expect(result.rowCount).toBe(2);
		expect(result.engine).toBe("ts-fallback");
		expect(result.compressedBytes).toBeGreaterThan(0);

		const loaded = loadColdArchive(result.archivePath);
		expect(loaded.map((l) => l.message)).toEqual(["old-1", "old-2"]);

		const manifest = loadColdArchiveManifest(result.manifestPath);
		expect(manifest.format).toBe("ndjson.gz");
		expect(manifest.rowCount).toBe(2);
		expect(manifest.schema.length).toBeGreaterThan(5);

		// Verify exported rows deleted from hot DB
		expect(store.queryLogs(db, { branch: "main", tenantId: "t1" }).map((l) => l.message)).toEqual([
			"new-1",
		]);
	});
});

describe("LogStreamBus SSE & AlertEngine", () => {
	let tmpDir: string;
	let db: Database;
	let store: ObservabilityStore;

	beforeEach(() => {
		tmpDir = mkdtempSync(join(tmpdir(), "cakebase-alert-test-"));
		db = new Database(join(tmpDir, "logs.db"));
		db.exec("PRAGMA journal_mode = WAL;");
		store = new ObservabilityStore();
	});

	afterEach(() => {
		db.close();
		rmSync(tmpDir, { recursive: true, force: true });
	});

	it("streams matching live logs over SSE and cleans up on abort", async () => {
		const publishedToRedis: Array<{ channel: string; message: string }> = [];
		const fakeRedis: RedisPubSubAdapter = {
			publish: (channel, message) => {
				publishedToRedis.push({ channel, message });
			},
			subscribe: () => () => {},
		};
		const bus = new LogStreamBus({ redis: fakeRedis });
		const ac = new AbortController();
		const req = new Request("http://localhost/_admin/api/logs/stream", { signal: ac.signal });
		const res = bus.createLogSseResponse(req, { branch: "main", level: "error" });

		expect(res.headers.get("Content-Type")).toContain("text/event-stream");
		expect(bus.subscriberCount).toBe(1);

		const reader = res.body?.getReader();
		expect(reader).toBeDefined();
		const decoder = new TextDecoder();

		// Initial ": connected" frame
		const first = await reader!.read();
		expect(decoder.decode(first.value)).toContain("connected");

		const entries = store.ingestOtlpLogs(
			db,
			[
				{ level: "info", message: "skip-me" },
				{ level: "error", message: "emit-me", statusCode: 500 },
			],
			{ branch: "main", tenantId: "t1" },
		);
		for (const e of entries) bus.publish(e);

		const next = await reader!.read();
		const text = decoder.decode(next.value);
		expect(text).toContain("event: log");
		expect(text).toContain("emit-me");
		expect(text).not.toContain("skip-me");
		expect(publishedToRedis).toHaveLength(2);

		ac.abort();
		await Bun.sleep(10);
		expect(bus.subscriberCount).toBe(0);
	});

	it("triggers rollback_flag on 5xx spike with cooldown enforcement", async () => {
		const rollbacks: Array<{ flagKey: string; branch: string; tenantId: string }> = [];
		const engine = new AlertEngine({
			onFlagRollback: (flagKey, branch, tenantId) => {
				rollbacks.push({ flagKey, branch, tenantId });
			},
		});

		engine.createRule(db, {
			branch: "main",
			tenantId: "t1",
			name: "5xx Spike Rollback",
			kind: "stream",
			condition: { statusMin: 500, thresholdCount: 2, windowMs: 60_000 },
			action: { type: "rollback_flag", flagKey: "new_checkout" },
			cooldownMs: 30_000,
		});

		const base = Date.now();
		const [e1, e2, e3] = store.ingestOtlpLogs(
			db,
			[
				{ level: "error", message: "err-1", statusCode: 500, tsMs: base },
				{ level: "error", message: "err-2", statusCode: 502, tsMs: base + 100 },
				{ level: "error", message: "err-3", statusCode: 503, tsMs: base + 200 },
			],
			{ branch: "main", tenantId: "t1" },
		);

		expect(await engine.evaluateLogEntry(db, e1, base)).toHaveLength(0);
		expect(await engine.evaluateLogEntry(db, e2, base + 100)).toHaveLength(1);
		// Third log is within 30s cooldown so should not re-trigger
		expect(await engine.evaluateLogEntry(db, e3, base + 200)).toHaveLength(0);

		expect(rollbacks).toEqual([{ flagKey: "new_checkout", branch: "main", tenantId: "t1" }]);
		expect(engine.listEvents(db, { branch: "main", tenantId: "t1" })).toHaveLength(1);
	});

	it("traps webhook actions on non-main branches via recordTrappedOutbound", async () => {
		let fetchCalled = false;
		const trappedQueries: Array<{ sql: string; params: unknown[] }> = [];
		const fakeConn: SqlExecutor = {
			dialect: "sqlite",
			query: async () => ({ rows: [], rowCount: 0 }),
			execute: async (sql, params = []) => {
				trappedQueries.push({ sql, params });
				return { rows: [], rowCount: 1 };
			},
			transaction: async (fn) => fn(fakeConn),
		};

		const engine = new AlertEngine({
			getBranchConnection: () => fakeConn,
			webhookFetch: async () => {
				fetchCalled = true;
				return new Response("ok", { status: 200 });
			},
		});

		engine.createRule(db, {
			branch: "staging",
			tenantId: "t1",
			name: "Staging Error Webhook",
			kind: "stream",
			condition: { level: "error", thresholdCount: 1 },
			action: { type: "webhook", url: "https://hooks.example.com/alert" },
			cooldownMs: 0,
		});

		const [entry] = store.ingestOtlpLogs(
			db,
			{ level: "error", message: "boom", statusCode: 500 },
			{ branch: "staging", tenantId: "t1" },
		);

		const events = await engine.evaluateLogEntry(db, entry);
		expect(events).toHaveLength(1);
		expect(events[0].status).toBe("trapped");
		expect(fetchCalled).toBe(false);
		expect(trappedQueries).toHaveLength(1);
		expect(trappedQueries[0].sql).toContain("_cakebase_branch_sink");
		expect(trappedQueries[0].params).toContain("webhook");
		expect(trappedQueries[0].params).toContain("https://hooks.example.com/alert");
	});

	it("evaluates scheduled SQL rules for error rate and threshold counts", async () => {
		const invokedRpcs: string[] = [];
		const engine = new AlertEngine({
			onInvokeRpc: (rpcName) => {
				invokedRpcs.push(rpcName);
			},
		});

		const now = Date.now();
		store.ingestOtlpLogs(
			db,
			[
				{ level: "info", message: "ok1", statusCode: 200, tsMs: now - 10_000 },
				{ level: "info", message: "ok2", statusCode: 200, tsMs: now - 8_000 },
				{ level: "error", message: "fail1", statusCode: 500, tsMs: now - 5_000 },
				{ level: "error", message: "fail2", statusCode: 500, tsMs: now - 2_000 },
			],
			{ branch: "main", tenantId: "t1" },
		);

		engine.createRule(db, {
			branch: "main",
			tenantId: "t1",
			name: "High 5xx Rate",
			kind: "scheduled_sql",
			condition: { statusMin: 500, errorRateMin: 0.4, windowMs: 60_000 },
			action: { type: "rpc", rpcName: "ops.notify" },
			cooldownMs: 60_000,
		});

		const events = await engine.evaluateScheduledRules(db, {
			branch: "main",
			tenantId: "t1",
			nowMs: now,
		});
		expect(events).toHaveLength(1);
		expect(events[0].status).toBe("triggered");
		expect(invokedRpcs).toEqual(["ops.notify"]);
	});
});
