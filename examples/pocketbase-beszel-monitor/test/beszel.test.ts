import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_ALERT_RULE_ID, createBeszelMonitor } from "../src/app.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-beszel-test-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("pocketbase-beszel-monitor example", () => {
	test("registers systems, ingests heartbeats, queries time-series, traps alert webhook on staging, and serves dashboard HTML", async () => {
		const dataDir = createTempDir();
		const webhookCalls: string[] = [];

		const app = await createBeszelMonitor({
			dataDir,
			masterKey: "test-master-key-beszel-32-bytes!!",
			accessMode: "direct",
			alertWebhookUrl: "https://hooks.example.com/beszel-prod",
			webhookFetch: async (url) => {
				webhookCalls.push(url);
				return new Response("ok", { status: 200 });
			},
		});

		try {
			// 1. Verify dashboard HTML renders with zero external CDN links
			const dashRes = await app.fetch(new Request("http://localhost/"));
			expect(dashRes.status).toBe(200);
			const html = await dashRes.text();
			expect(html).toContain("Beszel Monitor");
			expect(html).toContain("/v1/realtime/collections/systems");
			expect(html).toContain("/_admin/api/logs/stream");
			expect(html).not.toContain("https://cdn.");

			// 2. Register a system on main via RPC
			const reg = (await app.rpc.invokeRpc(
				"registerSystem",
				{ name: "edge-eu-1", host: "10.0.1.12" },
				{ branch: "main", tenantId: "default" },
			)) as { system: Record<string, unknown> };
			const systemId = String(reg.system.id);
			expect(systemId.length).toBeGreaterThan(0);

			// 3. Ingest normal heartbeat on main -> system marked "up", no webhook fired
			const okBeat = (await app.rpc.invokeRpc(
				"ingestAgentHeartbeat",
				{
					systemId,
					cpuPct: 28.5,
					memPct: 44.2,
					diskPct: 51.0,
					netInMbps: 12.4,
					netOutMbps: 8.1,
					statusCode: 200,
				},
				{ branch: "main", tenantId: "default" },
			)) as {
				system: Record<string, unknown>;
				level: string;
				triggeredAlerts: number;
			};

			expect(okBeat.system.status).toBe("up");
			expect(okBeat.system.cpu_pct).toBe(28.5);
			expect(okBeat.level).toBe("info");
			expect(okBeat.triggeredAlerts).toBe(0);
			expect(webhookCalls).toHaveLength(0);

			// 4. Create staging branch & ensure alert rule is active on staging
			await app.branches.createBranch("staging", "main");
			const stagingSqlite = await app.branches.getSqliteSet("staging");
			expect(stagingSqlite).not.toBeNull();
			app.alerts.createRule(stagingSqlite!.logs, {
				id: `${DEFAULT_ALERT_RULE_ID}-staging`,
				branch: "staging",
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
					url: "https://hooks.example.com/beszel-prod",
				},
				cooldownMs: 0,
			});

			// 5. Ingest high-CPU / 503 error spike on staging -> alert fires & webhook trapped in sink
			const spikeBeat = (await app.rpc.invokeRpc(
				"ingestAgentHeartbeat",
				{
					systemId,
					cpuPct: 96.8,
					memPct: 94.1,
					diskPct: 68.0,
					netInMbps: 240.0,
					netOutMbps: 185.0,
					statusCode: 503,
					message: "Agent reported CPU saturation and service unavailable",
				},
				{ branch: "staging", tenantId: "default" },
			)) as {
				system: Record<string, unknown>;
				level: string;
				triggeredAlerts: number;
				trappedAlerts: number;
			};

			expect(spikeBeat.system.status).toBe("critical");
			expect(spikeBeat.level).toBe("error");
			expect(spikeBeat.triggeredAlerts).toBe(1);
			expect(spikeBeat.trappedAlerts).toBe(1);
			expect(webhookCalls).toHaveLength(0);

			// 6. Verify outbound webhook was trapped in _cakebase_branch_sink on staging
			const stagingConn = await app.branches.getConnection("staging");
			const trappedRes = await stagingConn.query<{
				recipient: string;
				subject: string | null;
				kind: string;
			}>(
				`SELECT recipient, subject, kind FROM _cakebase_branch_sink WHERE branch = ? AND kind = ? ORDER BY created_at DESC`,
				["staging", "webhook"],
			);
			expect(trappedRes.rows).toHaveLength(1);
			expect(trappedRes.rows[0]!.recipient).toBe("https://hooks.example.com/beszel-prod");
			expect(trappedRes.rows[0]!.subject).toBe("High Load / Agent Error Alert");

			// 7. Verify observability.queryTimeSeries returns buckets for staging
			const summary = (await app.rpc.invokeRpc(
				"listSystemSummary",
				{ metric: "errors", bucketMs: 60_000 },
				{ branch: "staging", tenantId: "default" },
			)) as {
				systems: Array<Record<string, unknown>>;
				timeSeries: {
					timestamps: number[];
					values: number[];
					summary: { total: number; errors: number };
				};
			};

			expect(summary.systems).toHaveLength(1);
			expect(summary.systems[0]!.status).toBe("critical");
			expect(summary.timeSeries.timestamps.length).toBeGreaterThan(0);
			expect(summary.timeSeries.values.length).toBe(summary.timeSeries.timestamps.length);
			expect(summary.timeSeries.summary.errors).toBeGreaterThanOrEqual(1);
		} finally {
			await app.stop();
		}
	});
});
