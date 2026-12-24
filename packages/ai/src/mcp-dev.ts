import { type BranchManager, getStoredCollections, planMigrations } from "@cakebase/db";
import type { CakebaseQueue } from "@cakebase/queue";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { assertDevMcpAllowed, type McpConfig, McpDisabledError } from "./mcp-config.ts";

export interface DevMcpLogsAdapter {
	queryLogs(filter?: {
		branch?: string;
		level?: string;
		limit?: number;
	}): Promise<unknown[]> | unknown[];
}

export interface DevMcpDashboardsAdapter {
	saveDashboard(input: {
		name: string;
		metric?: string;
		branch?: string;
		config?: Record<string, unknown>;
	}): Promise<unknown> | unknown;
}

export interface DevMcpDeps {
	branchManager: BranchManager;
	queue?: CakebaseQueue;
	logs?: DevMcpLogsAdapter;
	dashboards?: DevMcpDashboardsAdapter;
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

export function createDevMcpServer(deps: DevMcpDeps): McpServer {
	const server = new McpServer({
		name: "cakebase-dev-mcp",
		version: "0.1.0",
	});

	// 1. inspect_schema
	server.registerTool(
		"inspect_schema",
		{
			description: "Inspect stored collection schemas for a branch.",
			inputSchema: {
				branch: z.string().optional().describe("Branch name (defaults to 'main')"),
			},
		},
		async ({ branch }) => {
			try {
				const targetBranch = branch ?? "main";
				const conn = await deps.branchManager.getConnection(targetBranch);
				const collections = await getStoredCollections(conn);
				return jsonToolResult({ branch: targetBranch, collections });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 2. dry_run_migration
	server.registerTool(
		"dry_run_migration",
		{
			description: "Preview pending migration plan for a branch without applying changes.",
			inputSchema: {
				branch: z.string().optional().describe("Branch name (defaults to 'main')"),
			},
		},
		async ({ branch }) => {
			try {
				const targetBranch = branch ?? "main";
				const conn = await deps.branchManager.getConnection(targetBranch);
				const collections = await getStoredCollections(conn);
				const plan = await planMigrations(conn, collections);
				return jsonToolResult({ branch: targetBranch, plan });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 3. branch_create
	server.registerTool(
		"branch_create",
		{
			description: "Create a new database branch.",
			inputSchema: {
				name: z.string().min(1).describe("New branch name"),
				parentBranch: z.string().optional().describe("Parent branch (defaults to 'main')"),
			},
		},
		async ({ name, parentBranch }) => {
			try {
				const info = await deps.branchManager.createBranch(name, parentBranch ?? "main");
				return jsonToolResult({ branch: info });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 4. branch_list
	server.registerTool(
		"branch_list",
		{
			description: "List all available database branches.",
			inputSchema: {},
		},
		async () => {
			try {
				const branches = await deps.branchManager.listBranches();
				return jsonToolResult({ branches });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 5. branch_diff
	server.registerTool(
		"branch_diff",
		{
			description: "Diff collection schemas between two branches.",
			inputSchema: {
				branchA: z.string().min(1).describe("Base branch name"),
				branchB: z.string().min(1).describe("Comparison branch name"),
			},
		},
		async ({ branchA, branchB }) => {
			try {
				const diff = await deps.branchManager.diffBranches(branchA, branchB);
				return jsonToolResult({ diff });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 6. branch_delete
	server.registerTool(
		"branch_delete",
		{
			description: "Delete a non-main database branch.",
			inputSchema: {
				name: z.string().min(1).describe("Branch name to delete"),
			},
		},
		async ({ name }) => {
			try {
				await deps.branchManager.deleteBranch(name);
				return jsonToolResult({ deleted: true, name });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 7. tail_logs
	server.registerTool(
		"tail_logs",
		{
			description: "Query recent structured logs.",
			inputSchema: {
				branch: z.string().optional().describe("Branch name"),
				level: z.string().optional().describe("Log level filter"),
				limit: z.number().int().positive().max(500).optional().describe("Max log entries"),
			},
		},
		async ({ branch, level, limit }) => {
			try {
				if (!deps.logs) {
					return jsonToolResult({ logs: [], warning: "Observability store not configured" });
				}
				const logs = await deps.logs.queryLogs({
					branch,
					level,
					limit: limit ?? 50,
				});
				return jsonToolResult({ logs });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 8. dlq_list
	server.registerTool(
		"dlq_list",
		{
			description: "List dead-letter queue jobs.",
			inputSchema: {
				branch: z.string().optional().describe("Optional branch filter"),
			},
		},
		async ({ branch }) => {
			try {
				if (!deps.queue) {
					return jsonToolResult({ jobs: [], warning: "Queue not configured" });
				}
				const jobs = await deps.queue.listDlq(branch);
				return jsonToolResult({ jobs });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 9. dlq_replay
	server.registerTool(
		"dlq_replay",
		{
			description: "Replay a job from the dead-letter queue.",
			inputSchema: {
				jobId: z.string().min(1).describe("Dead-letter job ID"),
			},
		},
		async ({ jobId }) => {
			try {
				if (!deps.queue) {
					return jsonToolResult({ error: "Queue not configured" }, true);
				}
				const job = await deps.queue.replayDlqJob(jobId);
				if (!job) {
					return jsonToolResult({ error: `DLQ job '${jobId}' not found` }, true);
				}
				return jsonToolResult({ replayed: true, job });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	// 10. generate_dashboard
	server.registerTool(
		"generate_dashboard",
		{
			description: "Create or update an observability dashboard definition.",
			inputSchema: {
				name: z.string().min(1).describe("Dashboard name"),
				metric: z.string().optional().describe("Primary metric or query"),
				branch: z.string().optional().describe("Target branch"),
			},
		},
		async ({ name, metric, branch }) => {
			try {
				const targetBranch = branch ?? "main";
				const config = {
					metric: metric ?? "requests_total",
					branch: targetBranch,
					generatedAt: new Date().toISOString(),
				};
				if (deps.dashboards) {
					const saved = await deps.dashboards.saveDashboard({
						name,
						metric: config.metric,
						branch: targetBranch,
						config,
					});
					return jsonToolResult({ saved: true, dashboard: saved });
				}
				return jsonToolResult({ saved: false, dashboard: { name, ...config } });
			} catch (err) {
				return jsonToolResult(
					{ error: err instanceof Error ? err.message : String(err) },
					true,
				);
			}
		},
	);

	return server;
}

export async function handleDevMcpHttp(
	req: Request,
	deps: DevMcpDeps,
	mcpConfig: McpConfig,
): Promise<Response> {
	try {
		assertDevMcpAllowed(mcpConfig);
	} catch (err) {
		if (err instanceof McpDisabledError) {
			return new Response(JSON.stringify({ error: err.message, mode: err.mode }), {
				status: err.status,
				headers: { "Content-Type": "application/json; charset=utf-8" },
			});
		}
		throw err;
	}

	const server = createDevMcpServer(deps);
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
