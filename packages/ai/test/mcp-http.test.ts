import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthService } from "@cakebase/auth";
import {
	applyMigrations,
	BranchManager,
	type CollectionSchema,
	insertRecord,
} from "@cakebase/db";
import { CakebaseQueue, SqliteQueueBackend, WorkflowEngine } from "@cakebase/queue";
import { defineRpc, RpcRegistry } from "@cakebase/rpc";
import { z } from "zod";
import {
	handleDevMcpHttp,
	handleProdMcpHttp,
	McpHitlManager,
	resolveMcpConfig,
} from "../src/index.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-ai-mcp-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

function mcpJsonRpcRequest(
	url: string,
	method: string,
	params: Record<string, unknown> = {},
	headers: Record<string, string> = {},
): Request {
	return new Request(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			...headers,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method,
			params,
		}),
	});
}

async function parseJsonRpcResponse(res: Response): Promise<Record<string, unknown>> {
	return (await res.json()) as Record<string, unknown>;
}

describe("Dev MCP HTTP", () => {
	test("returns 403 when disabled or in production", async () => {
		const dir = createTempDir();
		const bm = new BranchManager({ dataDir: dir, dialect: "sqlite" });

		const disabledCfg = resolveMcpConfig({ NODE_ENV: "development" });
		const res1 = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "tools/list"),
			{ branchManager: bm },
			disabledCfg,
		);
		expect(res1.status).toBe(403);

		const prodCfg = resolveMcpConfig({
			NODE_ENV: "production",
			MCP_DEV_ENABLED: "true",
		});
		const res2 = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "tools/list"),
			{ branchManager: bm },
			prodCfg,
		);
		expect(res2.status).toBe(403);

		await bm.closeAll();
	});

	test("initialize, tools/list, branch_create, inspect_schema, branch_delete", async () => {
		const dir = createTempDir();
		const bm = new BranchManager({ dataDir: dir, dialect: "sqlite" });
		await bm.initMain();
		const cfg = resolveMcpConfig({
			NODE_ENV: "development",
			MCP_DEV_ENABLED: "true",
		});

		// Initialize
		const initRes = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "initialize", {
				protocolVersion: "2025-03-26",
				capabilities: {},
				clientInfo: { name: "test-client", version: "1.0.0" },
			}),
			{ branchManager: bm },
			cfg,
		);
		expect(initRes.status).toBe(200);
		const initBody = await parseJsonRpcResponse(initRes);
		expect((initBody.result as Record<string, unknown>).serverInfo).toBeDefined();

		// tools/list returns all 10 dev tools
		const listRes = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "tools/list"),
			{ branchManager: bm },
			cfg,
		);
		expect(listRes.status).toBe(200);
		const listBody = await parseJsonRpcResponse(listRes);
		const tools = (listBody.result as { tools: Array<{ name: string }> }).tools;
		const names = tools.map((t) => t.name).sort();
		expect(names).toEqual([
			"branch_create",
			"branch_delete",
			"branch_diff",
			"branch_list",
			"dlq_list",
			"dlq_replay",
			"dry_run_migration",
			"generate_dashboard",
			"inspect_schema",
			"tail_logs",
		]);

		// branch_create
		const createRes = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "tools/call", {
				name: "branch_create",
				arguments: { name: "dev-preview", parentBranch: "main" },
			}),
			{ branchManager: bm },
			cfg,
		);
		expect(createRes.status).toBe(200);
		const createBody = await parseJsonRpcResponse(createRes);
		const createText = (
			createBody.result as { content: Array<{ text: string }> }
		).content[0].text;
		expect(JSON.parse(createText).branch.name).toBe("dev-preview");

		// inspect_schema
		const inspectRes = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "tools/call", {
				name: "inspect_schema",
				arguments: { branch: "dev-preview" },
			}),
			{ branchManager: bm },
			cfg,
		);
		expect(inspectRes.status).toBe(200);
		const inspectBody = await parseJsonRpcResponse(inspectRes);
		const inspectText = (
			inspectBody.result as { content: Array<{ text: string }> }
		).content[0].text;
		expect(JSON.parse(inspectText).branch).toBe("dev-preview");

		// branch_delete
		const deleteRes = await handleDevMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/dev", "tools/call", {
				name: "branch_delete",
				arguments: { name: "dev-preview" },
			}),
			{ branchManager: bm },
			cfg,
		);
		expect(deleteRes.status).toBe(200);
		const deleteBody = await parseJsonRpcResponse(deleteRes);
		const deleteText = (
			deleteBody.result as { content: Array<{ text: string }> }
		).content[0].text;
		expect(JSON.parse(deleteText).deleted).toBe(true);

		await bm.closeAll();
	});
});

describe("Prod MCP HTTP & HITL workflow", () => {
	test("enforces 401 on missing/wrong-branch token, mcpExpose allowlist, RLS, and destructive HITL approval", async () => {
		const dir = createTempDir();
		const bm = new BranchManager({ dataDir: dir, dialect: "sqlite" });
		await bm.initMain();
		const conn = await bm.getConnection("main");
		const sqliteSet = conn.sqliteSet!;

		// Set up collections: one exposed with RLS, one hidden
		const collections: CollectionSchema[] = [
			{
				name: "notes",
				mcpExpose: true,
				fields: [
					{ name: "title", type: "text", required: true },
					{ name: "owner_id", type: "text", required: true },
				],
				rls: {
					read: "row.owner_id == auth.userId",
					write: "input.owner_id == auth.userId",
				},
			},
			{
				name: "internal_secrets",
				mcpExpose: false,
				fields: [{ name: "val", type: "text" }],
			},
		];
		await applyMigrations(conn, collections);

		// Auth setup
		const auth = new AuthService({ jwtSecret: "test-secret-key-for-mcp-prod-123456" });
		await auth.init(conn);
		const alice = await auth.register(conn, {
			email: "alice@example.com",
			password: "password123!",
			tenantId: "acme",
			branch: "main",
		});
		const bob = await auth.register(conn, {
			email: "bob@example.com",
			password: "password123!",
			tenantId: "acme",
			branch: "main",
		});

		await insertRecord(conn, "notes", "acme", {
			id: "note-alice",
			title: "Alice Note",
			owner_id: alice.user.id,
		});
		await insertRecord(conn, "notes", "acme", {
			id: "note-bob",
			title: "Bob Note",
			owner_id: bob.user.id,
		});

		// Queue & Workflow setup for HITL
		const backend = new SqliteQueueBackend(sqliteSet.queue);
		await backend.init();
		const queue = new CakebaseQueue(backend);
		const workflowEngine = new WorkflowEngine({ queue, db: sqliteSet.app });
		await workflowEngine.init();

		const deletedIds: string[] = [];
		const rpcRegistry = new RpcRegistry();
		rpcRegistry.registerRpc(
			defineRpc({
				name: "public_ping",
				description: "Safe read RPC",
				input: z.object({ msg: z.string().optional() }),
				risk: "read",
				mcpExpose: true,
				handler: ({ msg }) => ({ pong: msg ?? "ok" }),
			}),
		);
		rpcRegistry.registerRpc(
			defineRpc({
				name: "hidden_admin_rpc",
				description: "Should not be exposed",
				input: z.object({}),
				risk: "write",
				mcpExpose: false,
				handler: () => ({ secret: true }),
			}),
		);
		rpcRegistry.registerRpc(
			defineRpc({
				name: "purge_record",
				description: "Permanently purge a record",
				input: z.object({ id: z.string() }),
				risk: "destructive",
				mcpExpose: true,
				handler: ({ id }) => {
					deletedIds.push(id);
					return { purged: id };
				},
			}),
		);

		const hitlManager = new McpHitlManager({
			workflowEngine,
			rpcRegistry,
			branchManager: bm,
		});
		await hitlManager.init(conn);

		const prodCfg = resolveMcpConfig({
			NODE_ENV: "production",
			MCP_PROD_ENABLED: "true",
		});
		const deps = {
			branchManager: bm,
			authService: auth,
			rpcRegistry,
			hitlManager,
		};

		// 1. Missing token -> 401
		const unauthRes = await handleProdMcpHttp(
			mcpJsonRpcRequest("http://localhost/_mcp/v1", "tools/list"),
			deps,
			prodCfg,
			"main",
		);
		expect(unauthRes.status).toBe(401);

		// 2. Wrong branch token -> 401
		await bm.createBranch("staging", "main");
		const wrongBranchRes = await handleProdMcpHttp(
			mcpJsonRpcRequest(
				"http://localhost/_mcp/v1",
				"tools/list",
				{},
				{ Authorization: `Bearer ${alice.accessToken}` },
			),
			deps,
			prodCfg,
			"staging",
		);
		expect(wrongBranchRes.status).toBe(401);

		// 3. Valid token -> tools/list exposes ONLY mcpExpose: true
		const listRes = await handleProdMcpHttp(
			mcpJsonRpcRequest(
				"http://localhost/_mcp/v1",
				"tools/list",
				{},
				{ Authorization: `Bearer ${alice.accessToken}` },
			),
			deps,
			prodCfg,
			"main",
		);
		expect(listRes.status).toBe(200);
		const listBody = await parseJsonRpcResponse(listRes);
		const tools = (
			listBody.result as {
				tools: Array<{ name: string; description?: string; annotations?: { destructiveHint?: boolean } }>;
			}
		).tools;
		const toolNames = tools.map((t) => t.name).sort();
		expect(toolNames).toEqual([
			"create_notes",
			"get_notes",
			"list_notes",
			"public_ping",
			"purge_record",
		]);
		const purgeTool = tools.find((t) => t.name === "purge_record");
		expect(purgeTool?.description).toContain("destructive");
		expect(purgeTool?.annotations?.destructiveHint).toBe(true);

		// 4. RLS enforced on list_notes
		const rlsRes = await handleProdMcpHttp(
			mcpJsonRpcRequest(
				"http://localhost/_mcp/v1",
				"tools/call",
				{ name: "list_notes", arguments: {} },
				{ Authorization: `Bearer ${alice.accessToken}` },
			),
			deps,
			prodCfg,
			"main",
		);
		expect(rlsRes.status).toBe(200);
		const rlsBody = await parseJsonRpcResponse(rlsRes);
		const rlsData = JSON.parse(
			(rlsBody.result as { content: Array<{ text: string }> }).content[0].text,
		) as { items: Array<{ id: string }> };
		expect(rlsData.items.map((i) => i.id)).toEqual(["note-alice"]);

		// 5. Destructive RPC triggers HITL approval & does NOT execute immediately
		const hitlRes = await handleProdMcpHttp(
			mcpJsonRpcRequest(
				"http://localhost/_mcp/v1",
				"tools/call",
				{
					name: "purge_record",
					arguments: { input: { id: "note-alice" } },
				},
				{ Authorization: `Bearer ${alice.accessToken}` },
			),
			deps,
			prodCfg,
			"main",
		);
		expect(hitlRes.status).toBe(200);
		const hitlBody = await parseJsonRpcResponse(hitlRes);
		const hitlPayload = JSON.parse(
			(hitlBody.result as { content: Array<{ text: string }> }).content[0].text,
		) as { status: string; approvalId: string; workflowRunId: string; risk: string };

		expect(hitlPayload.status).toBe("awaiting_approval");
		expect(hitlPayload.risk).toBe("destructive");
		expect(hitlPayload.workflowRunId).toBeTruthy();
		expect(deletedIds).toEqual([]);

		// Advance workflow so it enters waiting state on step.waitForEvent
		await workflowEngine.tick();
		const waitingRun = await workflowEngine.getRun(hitlPayload.workflowRunId);
		expect(waitingRun?.status).toBe("waiting");

		// Approve -> emits mcp/approval event -> workflow resumes & executes RPC
		await hitlManager.approveRequest(conn, hitlPayload.approvalId, "admin-1");
		await workflowEngine.tick();

		const completedRun = await workflowEngine.getRun(hitlPayload.workflowRunId);
		expect(completedRun?.status).toBe("completed");
		expect(deletedIds).toEqual(["note-alice"]);

		const approval = await hitlManager.getApproval(conn, hitlPayload.approvalId);
		expect(approval?.status).toBe("approved");
		expect(approval?.approverId).toBe("admin-1");

		await bm.closeAll();
	});
});
