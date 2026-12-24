import {
	type AuthenticatedPrincipal,
	type AuthService,
	evaluateRls,
	type RlsAuthContext,
} from "@cakebase/auth";
import {
	type BranchManager,
	getRecord,
	getStoredCollections,
	insertRecord,
	listRecords,
	type SqlExecutor,
} from "@cakebase/db";
import type { WorkflowEngine } from "@cakebase/queue";
import type { RpcRegistry } from "@cakebase/rpc";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { assertProdMcpAllowed, type McpConfig, McpDisabledError } from "./mcp-config.ts";

export const MCP_HITL_WORKFLOW_NAME = "_cakebase_mcp_hitl";
export const MCP_HITL_EVENT_NAME = "mcp/approval";

export type HitlApprovalStatus = "pending" | "approved" | "rejected";

export interface McpApprovalRecord {
	id: string;
	rpcName: string;
	risk: string;
	input: Record<string, unknown>;
	branch: string;
	tenantId: string;
	requestedBy: string;
	status: HitlApprovalStatus;
	workflowRunId: string | null;
	approverId: string | null;
	reason: string | null;
	result: unknown;
	createdAt: string;
	resolvedAt: string | null;
}

interface RawApprovalRow {
	id: string;
	rpc_name: string;
	risk: string;
	input_json: string;
	branch: string;
	tenant_id: string;
	requested_by: string;
	status: HitlApprovalStatus;
	workflow_run_id: string | null;
	approver_id: string | null;
	reason: string | null;
	result_json: string | null;
	created_at: string;
	resolved_at: string | null;
}

interface HitlWorkflowInput {
	approvalId: string;
	rpcName: string;
	input: Record<string, unknown>;
	branch: string;
	tenantId: string;
	requestedBy: string;
}

interface HitlEventPayload {
	approvalId: string;
	decision: "approved" | "rejected";
	approverId: string;
	reason?: string;
}

function rowToApproval(row: RawApprovalRow): McpApprovalRecord {
	let input: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(row.input_json);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			input = parsed as Record<string, unknown>;
		}
	} catch {
		input = {};
	}

	let result: unknown = null;
	if (row.result_json) {
		try {
			result = JSON.parse(row.result_json);
		} catch {
			result = row.result_json;
		}
	}

	return {
		id: row.id,
		rpcName: row.rpc_name,
		risk: row.risk,
		input,
		branch: row.branch,
		tenantId: row.tenant_id,
		requestedBy: row.requested_by,
		status: row.status,
		workflowRunId: row.workflow_run_id ?? null,
		approverId: row.approver_id ?? null,
		reason: row.reason ?? null,
		result,
		createdAt: row.created_at,
		resolvedAt: row.resolved_at ?? null,
	};
}

export interface McpHitlManagerOptions {
	workflowEngine?: WorkflowEngine;
	rpcRegistry?: RpcRegistry;
	branchManager?: BranchManager;
	approvalTimeoutMs?: number;
}

export class McpHitlManager {
	private readonly workflowEngine?: WorkflowEngine;
	private readonly rpcRegistry?: RpcRegistry;
	private readonly branchManager?: BranchManager;
	private readonly approvalTimeoutMs: number;
	private workflowRegistered = false;

	constructor(opts: McpHitlManagerOptions = {}) {
		this.workflowEngine = opts.workflowEngine;
		this.rpcRegistry = opts.rpcRegistry;
		this.branchManager = opts.branchManager;
		this.approvalTimeoutMs = opts.approvalTimeoutMs ?? 24 * 60 * 60 * 1000;
	}

	async init(conn: SqlExecutor): Promise<void> {
		await conn.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_mcp_approvals (
				id TEXT PRIMARY KEY,
				rpc_name TEXT NOT NULL,
				risk TEXT NOT NULL,
				input_json TEXT NOT NULL,
				branch TEXT NOT NULL DEFAULT 'main',
				tenant_id TEXT NOT NULL DEFAULT 'default',
				requested_by TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'pending',
				workflow_run_id TEXT,
				approver_id TEXT,
				reason TEXT,
				result_json TEXT,
				created_at TEXT NOT NULL,
				resolved_at TEXT
			)
		`);

		if (this.workflowEngine && !this.workflowRegistered) {
			this.registerWorkflow();
			this.workflowRegistered = true;
		}
	}

	private registerWorkflow(): void {
		if (!this.workflowEngine) return;
		this.workflowEngine.register<HitlWorkflowInput>({
			name: MCP_HITL_WORKFLOW_NAME,
			run: async (ctx, step) => {
				const decision = await step.waitForEvent<HitlEventPayload>(
					"mcp_hitl_approval",
					{
						event: MCP_HITL_EVENT_NAME,
						timeoutMs: this.approvalTimeoutMs,
						match: { approvalId: ctx.input.approvalId },
						throwOnTimeout: false,
					},
				);

				if (!decision || decision.decision !== "approved") {
					const reason = decision?.reason ?? (decision ? "rejected" : "approval_timeout");
					const conn = this.branchManager
						? await this.branchManager.getConnection(ctx.input.branch)
						: undefined;
					if (conn) {
						await conn.execute(
							`UPDATE _cakebase_mcp_approvals
							 SET status = 'rejected', approver_id = ?, reason = ?, resolved_at = ?
							 WHERE id = ?`,
							[
								decision?.approverId ?? null,
								reason,
								new Date().toISOString(),
								ctx.input.approvalId,
							],
						);
					}
					return { status: "rejected", approvalId: ctx.input.approvalId, reason };
				}

				let rpcResult: unknown = null;
				if (this.rpcRegistry) {
					rpcResult = await step.run("execute_approved_rpc", async () => {
						return this.rpcRegistry!.invokeRpc(ctx.input.rpcName, ctx.input.input, {
							tenantId: ctx.input.tenantId,
							branch: ctx.input.branch,
							actorId: decision.approverId,
							metadata: {
								mcpApprovalId: ctx.input.approvalId,
								requestedBy: ctx.input.requestedBy,
							},
						});
					});
				}

				const conn = this.branchManager
					? await this.branchManager.getConnection(ctx.input.branch)
					: undefined;
				if (conn) {
					await conn.execute(
						`UPDATE _cakebase_mcp_approvals
						 SET status = 'approved', approver_id = ?, result_json = ?, resolved_at = ?
						 WHERE id = ?`,
						[
							decision.approverId,
							JSON.stringify(rpcResult ?? null),
							new Date().toISOString(),
							ctx.input.approvalId,
						],
					);
				}

				return {
					status: "approved",
					approvalId: ctx.input.approvalId,
					approverId: decision.approverId,
					result: rpcResult,
				};
			},
		});
	}

	async requestApproval(
		conn: SqlExecutor,
		params: {
			rpcName: string;
			risk: string;
			input: Record<string, unknown>;
			branch: string;
			tenantId: string;
			requestedBy: string;
		},
	): Promise<McpApprovalRecord> {
		await this.init(conn);
		const id = crypto.randomUUID();
		const createdAt = new Date().toISOString();
		let workflowRunId: string | null = null;

		if (this.workflowEngine) {
			const run = await this.workflowEngine.trigger<HitlWorkflowInput>(
				MCP_HITL_WORKFLOW_NAME,
				{
					approvalId: id,
					rpcName: params.rpcName,
					input: params.input,
					branch: params.branch,
					tenantId: params.tenantId,
					requestedBy: params.requestedBy,
				},
				{
					branch: params.branch,
					tenantId: params.tenantId,
				},
			);
			workflowRunId = run.id;
		}

		await conn.execute(
			`INSERT INTO _cakebase_mcp_approvals (
				id, rpc_name, risk, input_json, branch, tenant_id,
				requested_by, status, workflow_run_id, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
			[
				id,
				params.rpcName,
				params.risk,
				JSON.stringify(params.input ?? {}),
				params.branch,
				params.tenantId,
				params.requestedBy,
				workflowRunId,
				createdAt,
			],
		);

		return {
			id,
			rpcName: params.rpcName,
			risk: params.risk,
			input: params.input,
			branch: params.branch,
			tenantId: params.tenantId,
			requestedBy: params.requestedBy,
			status: "pending",
			workflowRunId,
			approverId: null,
			reason: null,
			result: null,
			createdAt,
			resolvedAt: null,
		};
	}

	async approveRequest(
		conn: SqlExecutor,
		approvalId: string,
		approverId: string,
	): Promise<McpApprovalRecord | null> {
		await this.init(conn);
		const existing = await this.getApproval(conn, approvalId);
		if (!existing) return null;

		if (this.workflowEngine && existing.workflowRunId) {
			await this.workflowEngine.sendEvent(
				MCP_HITL_EVENT_NAME,
				{
					approvalId,
					decision: "approved",
					approverId,
				},
				{
					branch: existing.branch,
					tenantId: existing.tenantId,
				},
			);
			return (await this.getApproval(conn, approvalId)) ?? existing;
		}

		let result: unknown = null;
		if (this.rpcRegistry) {
			result = await this.rpcRegistry.invokeRpc(existing.rpcName, existing.input, {
				tenantId: existing.tenantId,
				branch: existing.branch,
				actorId: approverId,
				metadata: {
					mcpApprovalId: approvalId,
					requestedBy: existing.requestedBy,
				},
			});
		}

		const resolvedAt = new Date().toISOString();
		await conn.execute(
			`UPDATE _cakebase_mcp_approvals
			 SET status = 'approved', approver_id = ?, result_json = ?, resolved_at = ?
			 WHERE id = ?`,
			[approverId, JSON.stringify(result ?? null), resolvedAt, approvalId],
		);
		return this.getApproval(conn, approvalId);
	}

	async rejectRequest(
		conn: SqlExecutor,
		approvalId: string,
		approverId: string,
		reason?: string,
	): Promise<McpApprovalRecord | null> {
		await this.init(conn);
		const existing = await this.getApproval(conn, approvalId);
		if (!existing) return null;

		if (this.workflowEngine && existing.workflowRunId) {
			await this.workflowEngine.sendEvent(
				MCP_HITL_EVENT_NAME,
				{
					approvalId,
					decision: "rejected",
					approverId,
					reason,
				},
				{
					branch: existing.branch,
					tenantId: existing.tenantId,
				},
			);
		}

		const resolvedAt = new Date().toISOString();
		await conn.execute(
			`UPDATE _cakebase_mcp_approvals
			 SET status = 'rejected', approver_id = ?, reason = ?, resolved_at = ?
			 WHERE id = ?`,
			[approverId, reason ?? "rejected", resolvedAt, approvalId],
		);
		return this.getApproval(conn, approvalId);
	}

	async getApproval(
		conn: SqlExecutor,
		approvalId: string,
	): Promise<McpApprovalRecord | null> {
		await this.init(conn);
		const res = await conn.query<RawApprovalRow>(
			`SELECT * FROM _cakebase_mcp_approvals WHERE id = ? LIMIT 1`,
			[approvalId],
		);
		return res.rows[0] ? rowToApproval(res.rows[0]) : null;
	}

	async listApprovals(
		conn: SqlExecutor,
		filter?: { branch?: string; tenantId?: string; status?: HitlApprovalStatus },
	): Promise<McpApprovalRecord[]> {
		await this.init(conn);
		const clauses: string[] = [];
		const params: unknown[] = [];

		if (filter?.branch) {
			clauses.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter?.tenantId) {
			clauses.push("tenant_id = ?");
			params.push(filter.tenantId);
		}
		if (filter?.status) {
			clauses.push("status = ?");
			params.push(filter.status);
		}

		const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const res = await conn.query<RawApprovalRow>(
			`SELECT * FROM _cakebase_mcp_approvals ${where} ORDER BY created_at DESC`,
			params,
		);
		return res.rows.map(rowToApproval);
	}
}

export interface ProdMcpDeps {
	branchManager: BranchManager;
	authService: AuthService;
	rpcRegistry: RpcRegistry;
	hitlManager: McpHitlManager;
}

function toRlsAuth(principal: AuthenticatedPrincipal): RlsAuthContext {
	return {
		userId: principal.userId,
		role: principal.role,
		orgIds: principal.orgIds,
		tenantId: principal.tenantId,
		branch: principal.branch,
		claims: principal.claims,
	};
}

function jsonToolResult(data: unknown, isError = false) {
	return {
		content: [
			{
				type: "text" as const,
				text: JSON.stringify(data, null, 2),
			},
		],
		isError,
	};
}

export async function createProdMcpServer(
	deps: ProdMcpDeps,
	principal: AuthenticatedPrincipal,
): Promise<McpServer> {
	const server = new McpServer({
		name: "cakebase-prod-mcp",
		version: "0.1.0",
	});

	const conn = await deps.branchManager.getConnection(principal.branch);
	const collections = await getStoredCollections(conn);
	const rlsAuth = toRlsAuth(principal);

	// 1. Expose ONLY collections with mcpExpose: true
	for (const col of collections) {
		if (!col.mcpExpose) continue;

		// list_<col>
		server.registerTool(
			`list_${col.name}`,
			{
				description: `List records from collection '${col.name}' (RLS enforced).`,
				inputSchema: {
					limit: z.number().int().positive().max(200).optional(),
					offset: z.number().int().min(0).optional(),
				},
			},
			async ({ limit, offset }) => {
				try {
					const rows = await listRecords(conn, col.name, principal.tenantId, {
						limit: limit ?? 50,
						offset: offset ?? 0,
					});
					const filtered = col.rls?.read
						? rows.filter((row) =>
								evaluateRls(col.rls!.read!, { auth: rlsAuth, row }),
							)
						: rows;
					return jsonToolResult({ collection: col.name, items: filtered });
				} catch (err) {
					return jsonToolResult(
						{ error: err instanceof Error ? err.message : String(err) },
						true,
					);
				}
			},
		);

		// get_<col>
		server.registerTool(
			`get_${col.name}`,
			{
				description: `Get a single record by ID from collection '${col.name}' (RLS enforced).`,
				inputSchema: {
					id: z.string().min(1),
				},
			},
			async ({ id }) => {
				try {
					const row = await getRecord(conn, col.name, principal.tenantId, id);
					if (!row) {
						return jsonToolResult({ error: "Record not found" }, true);
					}
					if (col.rls?.read && !evaluateRls(col.rls.read, { auth: rlsAuth, row })) {
						return jsonToolResult({ error: "Forbidden by RLS policy" }, true);
					}
					return jsonToolResult({ collection: col.name, item: row });
				} catch (err) {
					return jsonToolResult(
						{ error: err instanceof Error ? err.message : String(err) },
						true,
					);
				}
			},
		);

		// create_<col>
		server.registerTool(
			`create_${col.name}`,
			{
				description: `Create a record in collection '${col.name}' (RLS enforced).`,
				inputSchema: {
					data: z.record(z.string(), z.unknown()),
				},
			},
			async ({ data }) => {
				try {
					const candidate = { ...data, tenant_id: principal.tenantId };
					if (
						col.rls?.write &&
						!evaluateRls(col.rls.write, { auth: rlsAuth, row: candidate, input: data })
					) {
						return jsonToolResult({ error: "Forbidden by RLS policy" }, true);
					}
					const created = await insertRecord(conn, col.name, principal.tenantId, data);
					return jsonToolResult({ collection: col.name, item: created });
				} catch (err) {
					return jsonToolResult(
						{ error: err instanceof Error ? err.message : String(err) },
						true,
					);
				}
			},
		);
	}

	// 2. Expose ONLY RPCs with mcpExpose: true
	for (const rpc of deps.rpcRegistry.listRpcs()) {
		if (!rpc.mcpExpose) continue;

		const riskNote = `[risk: ${rpc.risk}]`;
		const description = rpc.description
			? `${rpc.description} ${riskNote}`
			: `Invoke RPC '${rpc.name}' ${riskNote}`;

		server.registerTool(
			rpc.name,
			{
				description,
				inputSchema: {
					input: z.record(z.string(), z.unknown()).optional(),
				},
				annotations: {
					readOnlyHint: rpc.risk === "read",
					destructiveHint: rpc.risk === "destructive",
				},
				_meta: {
					risk: rpc.risk,
				},
			},
			async ({ input }) => {
				const payload = input ?? {};
				try {
					if (rpc.risk === "destructive") {
						const approval = await deps.hitlManager.requestApproval(conn, {
							rpcName: rpc.name,
							risk: rpc.risk,
							input: payload,
							branch: principal.branch,
							tenantId: principal.tenantId,
							requestedBy: principal.userId,
						});
						return jsonToolResult({
							status: "awaiting_approval",
							approvalId: approval.id,
							workflowRunId: approval.workflowRunId,
							risk: "destructive",
						});
					}

					const result = await deps.rpcRegistry.invokeRpc(rpc.name, payload, {
						tenantId: principal.tenantId,
						branch: principal.branch,
						actorId: principal.userId,
					});
					return jsonToolResult({ ok: true, risk: rpc.risk, result });
				} catch (err) {
					return jsonToolResult(
						{ error: err instanceof Error ? err.message : String(err) },
						true,
					);
				}
			},
		);
	}

	return server;
}

export async function handleProdMcpHttp(
	req: Request,
	deps: ProdMcpDeps,
	mcpConfig: McpConfig,
	expectedBranch = "main",
): Promise<Response> {
	try {
		assertProdMcpAllowed(mcpConfig);
	} catch (err) {
		if (err instanceof McpDisabledError) {
			return new Response(JSON.stringify({ error: err.message, mode: err.mode }), {
				status: err.status,
				headers: { "Content-Type": "application/json; charset=utf-8" },
			});
		}
		throw err;
	}

	const conn = await deps.branchManager.getConnection(expectedBranch);
	let principal: AuthenticatedPrincipal | null = null;
	try {
		principal = await deps.authService.authenticateRequest(conn, req, expectedBranch);
	} catch {
		principal = null;
	}

	if (!principal) {
		return new Response(JSON.stringify({ error: "Unauthorized" }), {
			status: 401,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	const server = await createProdMcpServer(deps, principal);
	const transport = new WebStandardStreamableHTTPServerTransport({
		sessionIdGenerator: undefined,
		enableJsonResponse: true,
	});

	await server.connect(transport);
	try {
		return await transport.handleRequest(req);
	} finally {
		await transport.close().catch(() => {});
		await server.close().catch(() => {});
	}
}
