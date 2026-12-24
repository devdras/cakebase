import {
	type AiGateway,
	AiGatewayError,
	type AiMessage,
	type AiProviderName,
	BudgetExceededError,
	type DevMcpDeps,
	handleDevMcpHttp,
	handleProdMcpHttp,
	type HitlApprovalStatus,
	type McpConfig,
	type McpHitlManager,
	type ProdMcpDeps,
	type PromptStore,
} from "@cakebase/ai";
import type { AuthService } from "@cakebase/auth";
import type { BranchManager } from "@cakebase/db";
import type { Router } from "../router.ts";

export interface AiRouteDeps {
	gateway: AiGateway;
	prompts: PromptStore;
	hitlManager: McpHitlManager;
	mcpConfig: McpConfig;
	devMcpDeps: DevMcpDeps;
	prodMcpDeps: ProdMcpDeps;
	branchManager: BranchManager;
	authService?: AuthService;
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
		},
	});
}

async function readJsonObject(req: Request): Promise<Record<string, unknown>> {
	const text = await req.text();
	if (!text.trim()) {
		return {};
	}
	const parsed = JSON.parse(text);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new SyntaxError("Request body must be a JSON object");
	}
	return parsed as Record<string, unknown>;
}

export function registerAiRoutes(router: Router, deps: AiRouteDeps): void {
	// AI Gateway completion
	router.add(
		"POST",
		"/v1/ai/complete",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const branch =
				typeof body.branch === "string" && body.branch
					? body.branch
					: ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" && body.tenantId
					? body.tenantId
					: ctx.requestContext.tenantId;

			const conn = await deps.branchManager.getConnection(branch);
			try {
				const result = await deps.gateway.complete(conn, {
					tenantId,
					branch,
					prompt: typeof body.prompt === "string" ? body.prompt : undefined,
					promptVersion:
						typeof body.promptVersion === "number" ? body.promptVersion : undefined,
					messages: Array.isArray(body.messages)
						? (body.messages as AiMessage[])
						: undefined,
					providers: Array.isArray(body.providers)
						? (body.providers as AiProviderName[])
						: undefined,
					model: typeof body.model === "string" ? body.model : undefined,
					maxTokens: typeof body.maxTokens === "number" ? body.maxTokens : undefined,
					variables:
						body.variables && typeof body.variables === "object"
							? (body.variables as Record<string, unknown>)
							: undefined,
				});
				return jsonResponse(result);
			} catch (err) {
				if (err instanceof BudgetExceededError) {
					return jsonResponse(
						{
							error: err.message,
							tokensUsed: err.tokensUsed,
							maxTokens: err.maxTokens,
						},
						429,
					);
				}
				if (err instanceof AiGatewayError) {
					return jsonResponse(
						{
							error: err.message,
							attemptedProviders: err.attemptedProviders,
							errors: err.errors,
						},
						502,
					);
				}
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "AI completion failed" },
					500,
				);
			}
		},
		{ roles: ["all", "api"], tag: "ai" },
	);

	// List versioned prompts
	router.add(
		"GET",
		"/v1/ai/prompts",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const name = ctx.url.searchParams.get("name") ?? undefined;
			const conn = await deps.branchManager.getConnection(branch);
			const prompts = await deps.prompts.listPrompts(conn, { branch, name });
			return jsonResponse({ prompts });
		},
		{ roles: ["all", "api", "admin"], tag: "ai" },
	);

	// Save a versioned prompt
	router.add(
		"POST",
		"/v1/ai/prompts",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			if (typeof body.name !== "string" || !body.name.trim()) {
				return jsonResponse({ error: "Field 'name' is required" }, 400);
			}
			if (typeof body.template !== "string") {
				return jsonResponse({ error: "Field 'template' is required" }, 400);
			}

			const branch =
				typeof body.branch === "string" && body.branch
					? body.branch
					: ctx.requestContext.branch;
			const conn = await deps.branchManager.getConnection(branch);
			const saved = await deps.prompts.savePrompt(conn, {
				name: body.name,
				branch,
				template: body.template,
				variables: Array.isArray(body.variables)
					? body.variables.map(String)
					: undefined,
				modelHint: typeof body.modelHint === "string" ? body.modelHint : null,
				version: typeof body.version === "number" ? body.version : undefined,
			});
			return jsonResponse({ prompt: saved }, 201);
		},
		{ roles: ["all", "api", "admin"], tag: "ai" },
	);

	// Dev MCP endpoints (hard kill switch checked inside handleDevMcpHttp)
	for (const method of ["POST", "GET", "DELETE"] as const) {
		router.add(
			method,
			"/_mcp/dev",
			async (ctx) => handleDevMcpHttp(ctx.req, deps.devMcpDeps, deps.mcpConfig),
			{ roles: ["all", "api", "admin"], tag: "mcp-dev" },
		);
	}

	// Prod MCP endpoints (kill switch + JWT/branch auth checked inside handleProdMcpHttp)
	for (const method of ["POST", "GET", "DELETE"] as const) {
		router.add(
			method,
			"/_mcp/v1",
			async (ctx) =>
				handleProdMcpHttp(
					ctx.req,
					deps.prodMcpDeps,
					deps.mcpConfig,
					ctx.requestContext.branch,
				),
			{ roles: ["all", "api", "admin"], tag: "mcp-prod" },
		);
	}

	// Admin: AI usage
	router.add(
		"GET",
		"/_admin/api/ai/usage",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const conn = await deps.branchManager.getConnection(branch);
			const usage = await deps.gateway.getTenantUsage(conn, { tenantId, branch });
			return jsonResponse({ usage });
		},
		{ roles: ["all", "admin"], tag: "ai-admin" },
	);

	// Admin: AI budgets
	router.add(
		"POST",
		"/_admin/api/ai/budgets",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const tenantId =
				typeof body.tenantId === "string" && body.tenantId
					? body.tenantId
					: ctx.requestContext.tenantId;
			const branch =
				typeof body.branch === "string" && body.branch
					? body.branch
					: ctx.requestContext.branch;

			if (typeof body.maxTokens !== "number" || !Number.isFinite(body.maxTokens)) {
				return jsonResponse({ error: "Field 'maxTokens' must be a number" }, 400);
			}

			const conn = await deps.branchManager.getConnection(branch);
			await deps.gateway.setTenantBudget(conn, {
				tenantId,
				branch,
				maxTokens: body.maxTokens,
				periodMs: typeof body.periodMs === "number" ? body.periodMs : undefined,
			});
			const usage = await deps.gateway.getTenantUsage(conn, { tenantId, branch });
			return jsonResponse({ budget: usage });
		},
		{ roles: ["all", "admin"], tag: "ai-admin" },
	);

	// Admin: MCP status
	router.add(
		"GET",
		"/_admin/api/mcp/status",
		() =>
			jsonResponse({
				devEnabled: deps.mcpConfig.devEnabled,
				prodEnabled: deps.mcpConfig.prodEnabled,
				nodeEnv: deps.mcpConfig.nodeEnv,
				devBlockedReason: deps.mcpConfig.devBlockedReason,
			}),
		{ roles: ["all", "admin"], tag: "mcp-admin" },
	);

	// Admin: list HITL approvals
	router.add(
		"GET",
		"/_admin/api/mcp/approvals",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? undefined;
			const status = ctx.url.searchParams.get("status") as HitlApprovalStatus | null;
			const conn = await deps.branchManager.getConnection(branch);
			const approvals = await deps.hitlManager.listApprovals(conn, {
				branch: ctx.url.searchParams.get("branch") ?? undefined,
				tenantId,
				status: status ?? undefined,
			});
			return jsonResponse({ approvals });
		},
		{ roles: ["all", "admin"], tag: "mcp-admin" },
	);

	// Admin: approve HITL request
	router.add(
		"POST",
		"/_admin/api/mcp/approvals/:id/approve",
		async (ctx) => {
			let body: Record<string, unknown> = {};
			try {
				body = await readJsonObject(ctx.req);
			} catch {
				body = {};
			}
			const branch =
				typeof body.branch === "string" && body.branch
					? body.branch
					: ctx.requestContext.branch;
			const approverId =
				typeof body.approverId === "string" && body.approverId
					? body.approverId
					: ctx.requestContext.actorId ?? "admin";
			const conn = await deps.branchManager.getConnection(branch);
			const approval = await deps.hitlManager.approveRequest(conn, ctx.params.id, approverId);
			if (!approval) {
				return jsonResponse({ error: "Approval request not found" }, 404);
			}
			return jsonResponse({ approval });
		},
		{ roles: ["all", "admin"], tag: "mcp-admin" },
	);

	// Admin: reject HITL request
	router.add(
		"POST",
		"/_admin/api/mcp/approvals/:id/reject",
		async (ctx) => {
			let body: Record<string, unknown> = {};
			try {
				body = await readJsonObject(ctx.req);
			} catch {
				body = {};
			}
			const branch =
				typeof body.branch === "string" && body.branch
					? body.branch
					: ctx.requestContext.branch;
			const approverId =
				typeof body.approverId === "string" && body.approverId
					? body.approverId
					: ctx.requestContext.actorId ?? "admin";
			const reason = typeof body.reason === "string" ? body.reason : undefined;
			const conn = await deps.branchManager.getConnection(branch);
			const approval = await deps.hitlManager.rejectRequest(
				conn,
				ctx.params.id,
				approverId,
				reason,
			);
			if (!approval) {
				return jsonResponse({ error: "Approval request not found" }, 404);
			}
			return jsonResponse({ approval });
		},
		{ roles: ["all", "admin"], tag: "mcp-admin" },
	);
}
