import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createCakebase, defineRpc } from "../src/index.ts";

const tempDirs: string[] = [];
function makeTmpDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cb-phase3-e2e-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

async function mcpPost(
	app: { fetch(req: Request): Promise<Response> },
	path: string,
	body: unknown,
	headers: Record<string, string> = {},
): Promise<Response> {
	return app.fetch(
		new Request(`http://127.0.0.1${path}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				...headers,
			},
			body: JSON.stringify(body),
		}),
	);
}

describe("Phase 3 E2E integration", () => {
	test("5xx OTLP spike fires alert and rolls back OpenFeature flag with SSE invalidation", async () => {
		const dataDir = makeTmpDir();
		const app = await createCakebase({
			mode: "library",
			dataDir,
			masterKey: "phase3-alert-master-key-0123456789abcdef",
		});

		try {
			// Seed boolean flag = true
			const createFlag = await app.fetch(
				new Request("http://127.0.0.1/_admin/api/flags", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						key: "new-checkout",
						valueType: "boolean",
						defaultValue: true,
						enabled: true,
					}),
				}),
			);
			expect([200, 201]).toContain(createFlag.status);

			// Subscribe to OFREP SSE invalidation stream before spike
			const sseAbort = new AbortController();
			const sseRes = await app.fetch(
				new Request("http://127.0.0.1/ofrep/v1/events", { signal: sseAbort.signal }),
			);
			expect(sseRes.status).toBe(200);
			const reader = sseRes.body!.getReader();
			const decoder = new TextDecoder();
			let sseText = "";
			const readPromise = (async () => {
				try {
					while (true) {
						const chunk = await reader.read();
						if (chunk.done) break;
						sseText += decoder.decode(chunk.value, { stream: true });
						if (sseText.includes("flag_rollback")) {
							sseAbort.abort();
							break;
						}
					}
				} catch {
					// aborted cleanly
				}
			})();

			// Create real-time stream alert rule: 3 x 5xx -> rollback_flag new-checkout
			const createAlert = await app.fetch(
				new Request("http://127.0.0.1/_admin/api/alerts", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						name: "5xx-spike-rollback",
						kind: "stream",
						condition: { statusMin: 500, thresholdCount: 3, windowMs: 60_000 },
						action: { type: "rollback_flag", flagKey: "new-checkout" },
						cooldownMs: 60_000,
					}),
				}),
			);
			expect(createAlert.status).toBe(201);

			// Confirm flag initially evaluates true
			const beforeEval = await app.fetch(
				new Request("http://127.0.0.1/ofrep/v1/evaluate/flags/new-checkout", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ context: { targetingKey: "user-1" } }),
				}),
			);
			expect(beforeEval.status).toBe(200);
			expect(((await beforeEval.json()) as { value: boolean }).value).toBe(true);

			// Ingest 3 x 500 OTLP logs
			const ingest = await app.fetch(
				new Request("http://127.0.0.1/v1/otlp/logs", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify([
						{ service: "checkout", level: "error", statusCode: 502, message: "upstream boom 1" },
						{ service: "checkout", level: "error", statusCode: 500, message: "upstream boom 2" },
						{ service: "checkout", level: "error", statusCode: 503, message: "upstream boom 3" },
					]),
				}),
			);
			expect([200, 201]).toContain(ingest.status);

			await Promise.race([readPromise, Bun.sleep(1000)]);
			sseAbort.abort();

			// Verify OpenFeature flag flipped to false AND SSE emitted flag_rollback
			const afterEval = await app.fetch(
				new Request("http://127.0.0.1/ofrep/v1/evaluate/flags/new-checkout", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ context: { targetingKey: "user-1" } }),
				}),
			);
			expect(afterEval.status).toBe(200);
			expect(((await afterEval.json()) as { value: boolean }).value).toBe(false);
			expect(sseText).toContain("flag_rollback");
			expect(sseText).toContain("new-checkout");
		} finally {
			await app.stop();
		}
	});

	test("cakebase mcp stdio creates branch, inspects schema, deletes branch; NODE_ENV=production hard-blocks", async () => {
		const dataDir = makeTmpDir();
		const cliPath = join(import.meta.dir, "..", "src", "cli.ts");

		// 1. Hard-block check in NODE_ENV=production even with MCP_DEV_ENABLED=true
		const blockedProc = Bun.spawn(["bun", cliPath, "mcp", "stdio", "--data-dir", dataDir], {
			env: {
				...process.env,
				NODE_ENV: "production",
				MCP_DEV_ENABLED: "true",
				CAKEBASE_MASTER_KEY: "prod-master-key-0123456789abcdef",
			},
			stdout: "pipe",
			stderr: "pipe",
		});
		const blockedExit = await blockedProc.exited;
		const blockedStderr = await new Response(blockedProc.stderr).text();
		expect(blockedExit).not.toBe(0);
		expect(blockedStderr).toContain("production");

		// 2. Active Dev MCP stdio session in development mode
		const proc = Bun.spawn(["bun", cliPath, "mcp", "stdio", "--data-dir", dataDir], {
			env: {
				...process.env,
				NODE_ENV: "development",
				MCP_DEV_ENABLED: "true",
			},
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
		});

		const send = (msg: unknown) => {
			proc.stdin.write(`${JSON.stringify(msg)}\n`);
			proc.stdin.flush();
		};

		const reader = proc.stdout.getReader();
		const decoder = new TextDecoder();
		let buf = "";
		const readMessage = async (): Promise<any> => {
			while (true) {
				const nl = buf.indexOf("\n");
				if (nl !== -1) {
					const line = buf.slice(0, nl).trim();
					buf = buf.slice(nl + 1);
					if (line) return JSON.parse(line);
				}
				const chunk = await reader.read();
				if (chunk.done) throw new Error("MCP stdio closed unexpectedly");
				buf += decoder.decode(chunk.value, { stream: true });
			}
		};

		try {
			send({
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: {
					protocolVersion: "2024-11-05",
					capabilities: {},
					clientInfo: { name: "cakebase-test", version: "1.0.0" },
				},
			});
			const initRes = await readMessage();
			expect(initRes.id).toBe(1);
			expect(initRes.result?.serverInfo).toBeDefined();

			send({ jsonrpc: "2.0", method: "notifications/initialized" });

			send({
				jsonrpc: "2.0",
				id: 2,
				method: "tools/call",
				params: { name: "branch_create", arguments: { name: "mcp-temp", parentBranch: "main" } },
			});
			const createRes = await readMessage();
			expect(createRes.result?.isError).not.toBe(true);
			expect(createRes.result?.content?.[0]?.text).toContain("mcp-temp");

			send({
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "inspect_schema", arguments: { branch: "mcp-temp" } },
			});
			const schemaRes = await readMessage();
			expect(schemaRes.result?.isError).not.toBe(true);

			send({
				jsonrpc: "2.0",
				id: 4,
				method: "tools/call",
				params: { name: "branch_delete", arguments: { name: "mcp-temp" } },
			});
			const delRes = await readMessage();
			expect(delRes.result?.isError).not.toBe(true);
			expect(delRes.result?.content?.[0]?.text).toContain("true");
		} finally {
			proc.stdin.end();
			await proc.exited;
		}
	});

	test("Prod MCP enforces JWT + RLS + HITL approval, and AI Gateway handles fallback + budget cap", async () => {
		const dataDir = makeTmpDir();
		let purgedCount = 0;
		const fetchCalls: string[] = [];

		const app = await createCakebase({
			mode: "library",
			dataDir,
			masterKey: "phase3-prod-mcp-key-0123456789abcdef",
			mcpOverrides: { devEnabled: false, prodEnabled: true },
			aiGatewayOptions: {
				providers: {
					gemini: { apiKey: "fake-gem", defaultModel: "gemini-2.5-flash" },
					openai: { apiKey: "fake-oai", defaultModel: "gpt-4o-mini" },
				},
				defaultProviders: ["gemini", "openai"],
				fetchImpl: async (url) => {
					const u = String(url);
					fetchCalls.push(u);
					if (u.includes("generativelanguage")) {
						return new Response("provider down", { status: 500 });
					}
					return new Response(
						JSON.stringify({
							model: "gpt-4o-mini",
							choices: [{ message: { content: "fallback ok" } }],
							usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
						}),
						{ status: 200, headers: { "Content-Type": "application/json" } },
					);
				},
			},
			rpcs: [
				defineRpc({
					name: "purgeOldRecords",
					input: z.object({ olderThanDays: z.number() }),
					risk: "destructive",
					mcpExpose: true,
					handler: async ({ olderThanDays }) => {
						purgedCount += olderThanDays;
						return { purged: olderThanDays };
					},
				}),
			],
		});

		try {
			// 1. Dev MCP HTTP is 403 disabled
			const devBlocked = await mcpPost(app, "/_mcp/dev", {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/list",
			});
			expect(devBlocked.status).toBe(403);

			// 2. Prod MCP requires JWT
			const unauth = await mcpPost(app, "/_mcp/v1", {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/list",
			});
			expect(unauth.status).toBe(401);

			// Register user and get JWT for main
			const reg = await app.fetch(
				new Request("http://127.0.0.1/v1/auth/register", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ email: "ops@example.com", password: "Password123!" }),
				}),
			);
			const { accessToken } = (await reg.json()) as { accessToken: string };

			// Wrong branch rejected (create staging branch so auth check executes and rejects main JWT)
			await app.branches.createBranch("staging", "main");
			const wrongBranch = await mcpPost(
				app,
				"/_mcp/v1",
				{ jsonrpc: "2.0", id: 1, method: "tools/list" },
				{ Authorization: `Bearer ${accessToken}`, "x-cakebase-branch": "staging" },
			);
			expect(wrongBranch.status).toBe(401);

			// Call destructive RPC -> triggers HITL approval instead of immediate execution
			const callRes = await mcpPost(
				app,
				"/_mcp/v1",
				{
					jsonrpc: "2.0",
					id: 2,
					method: "tools/call",
					params: { name: "purgeOldRecords", arguments: { input: { olderThanDays: 30 } } },
				},
				{ Authorization: `Bearer ${accessToken}` },
			);
			expect(callRes.status).toBe(200);
			const callJson = (await callRes.json()) as {
				result: { content: Array<{ text: string }> };
			};
			const payload = JSON.parse(callJson.result.content[0].text) as {
				status: string;
				approvalId: string;
			};
			expect(payload.status).toBe("awaiting_approval");
			expect(purgedCount).toBe(0);

			// Start workflow worker tick so waitForEvent suspends
			await app.workflows.tick();
			expect(purgedCount).toBe(0);

			// Approve via admin API -> resumes durable workflow & executes RPC
			const approveRes = await app.fetch(
				new Request(`http://127.0.0.1/_admin/api/mcp/approvals/${payload.approvalId}/approve`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ approverId: "admin-1" }),
				}),
			);
			expect(approveRes.status).toBe(200);
			await app.workflows.tick();
			expect(purgedCount).toBe(30);

			// 3. AI Gateway fallback + hard budget cap
			const budgetRes = await app.fetch(
				new Request("http://127.0.0.1/_admin/api/ai/budgets", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ tenantId: "acme", maxTokens: 50 }),
				}),
			);
			expect(budgetRes.status).toBe(200);

			// First call uses Gemini (fails 500) -> falls back to OpenAI (succeeds, uses 60 tokens > 50)
			const ai1 = await app.fetch(
				new Request("http://127.0.0.1/v1/ai/complete", {
					method: "POST",
					headers: { "Content-Type": "application/json", "x-cakebase-tenant": "acme" },
					body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
				}),
			);
			expect(ai1.status).toBe(200);
			const ai1Json = (await ai1.json()) as { provider: string; text: string };
			expect(ai1Json.provider).toBe("openai");
			expect(ai1Json.text).toBe("fallback ok");
			const callsAfterFirst = fetchCalls.length;
			expect(callsAfterFirst).toBe(2);

			// Second call blocked with 429 BEFORE calling any upstream fetch!
			const ai2 = await app.fetch(
				new Request("http://127.0.0.1/v1/ai/complete", {
					method: "POST",
					headers: { "Content-Type": "application/json", "x-cakebase-tenant": "acme" },
					body: JSON.stringify({ messages: [{ role: "user", content: "again" }] }),
				}),
			);
			expect(ai2.status).toBe(429);
			expect(fetchCalls.length).toBe(callsAfterFirst);
		} finally {
			await app.stop();
		}
	});
});
