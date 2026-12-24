import type { BranchManager } from "@cakebase/db";
import type { CakebaseQueue, WorkflowEngine, WorkflowRunStatus } from "@cakebase/queue";
import {
	RpcNotFoundError,
	type RpcRegistry,
	RpcTimeoutError,
	RpcValidationError,
} from "@cakebase/rpc";
import type { Router } from "../router.ts";

export interface RpcQueueRouteDeps {
	rpcRegistry: RpcRegistry;
	queue?: CakebaseQueue;
	workflowEngine?: WorkflowEngine;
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

async function readJsonValue(req: Request): Promise<unknown> {
	const text = await req.text();
	if (!text.trim()) {
		return {};
	}
	return JSON.parse(text);
}

async function readJsonObject(req: Request): Promise<Record<string, unknown>> {
	const parsed = await readJsonValue(req);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new SyntaxError("Request body must be a JSON object");
	}
	return parsed as Record<string, unknown>;
}

export function registerRpcQueueRoutes(router: Router, deps: RpcQueueRouteDeps): void {
	// List registered RPCs
	router.add(
		"GET",
		"/v1/rpc",
		() => {
			return jsonResponse({
				rpcs: deps.rpcRegistry.listRpcDescriptors(),
			});
		},
		{ roles: ["api", "all"], tag: "rpc" },
	);

	// Invoke a registered RPC
	router.add(
		"POST",
		"/v1/rpc/:name",
		async (ctx) => {
			const name = ctx.params.name;
			let payload: unknown;
			try {
				payload = await readJsonValue(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			try {
				const result = await deps.rpcRegistry.invokeRpc(name, payload, {
					tenantId: ctx.requestContext.tenantId,
					branch: ctx.requestContext.branch,
					requestId: ctx.requestContext.requestId,
					actorId: ctx.requestContext.actorId,
					signal: ctx.req.signal,
				});
				return jsonResponse({ ok: true, result });
			} catch (err) {
				if (err instanceof RpcNotFoundError) {
					return jsonResponse({ error: err.message }, 404);
				}
				if (err instanceof RpcValidationError) {
					return jsonResponse(
						{ error: err.message, phase: err.phase, issues: err.issues },
						400,
					);
				}
				if (err instanceof RpcTimeoutError) {
					return jsonResponse({ error: err.message }, 504);
				}
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "RPC execution failed" },
					500,
				);
			}
		},
		{ roles: ["api", "all"], tag: "rpc" },
	);

	// Trigger a durable workflow
	router.add(
		"POST",
		"/v1/workflows/:name/trigger",
		async (ctx) => {
			if (!deps.workflowEngine) {
				return jsonResponse({ error: "WorkflowEngine is not configured" }, 503);
			}

			let input: unknown;
			try {
				input = await readJsonValue(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			try {
				const run = await deps.workflowEngine.trigger(ctx.params.name, input, {
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
				});
				return jsonResponse({ run }, 202);
			} catch (err) {
				const message = err instanceof Error ? err.message : "Failed to trigger workflow";
				const status = /not registered/i.test(message) ? 404 : 500;
				return jsonResponse({ error: message }, status);
			}
		},
		{ roles: ["api", "all"], tag: "workflows" },
	);

	// Deliver a workflow event (resumes waiting step.waitForEvent runs)
	router.add(
		"POST",
		"/v1/workflows/events/:event",
		async (ctx) => {
			if (!deps.workflowEngine) {
				return jsonResponse({ error: "WorkflowEngine is not configured" }, 503);
			}

			let payload: Record<string, unknown>;
			try {
				payload = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const result = await deps.workflowEngine.sendEvent(ctx.params.event, payload, {
				branch: ctx.requestContext.branch,
				tenantId: ctx.requestContext.tenantId,
			});
			return jsonResponse({ ok: true, ...result });
		},
		{ roles: ["api", "all"], tag: "workflows" },
	);

	// Admin: queue stats
	router.add(
		"GET",
		"/_admin/api/queues/stats",
		async (ctx) => {
			if (!deps.queue) {
				return jsonResponse({ error: "Queue is not configured" }, 503);
			}
			const branch = ctx.url.searchParams.get("branch") ?? undefined;
			const stats = await deps.queue.stats(branch);
			return jsonResponse({
				branch: branch ?? null,
				stats,
			});
		},
		{ roles: ["admin", "all"], tag: "admin" },
	);

	// Admin: list DLQ jobs
	router.add(
		"GET",
		"/_admin/api/queues/dlq",
		async (ctx) => {
			if (!deps.queue) {
				return jsonResponse({ error: "Queue is not configured" }, 503);
			}
			const branch = ctx.url.searchParams.get("branch") ?? undefined;
			const jobs = await deps.queue.listDlq(branch);
			return jsonResponse({ jobs });
		},
		{ roles: ["admin", "all"], tag: "admin" },
	);

	// Admin: replay a DLQ job
	router.add(
		"POST",
		"/_admin/api/queues/dlq/:jobId/replay",
		async (ctx) => {
			if (!deps.queue) {
				return jsonResponse({ error: "Queue is not configured" }, 503);
			}
			const job = await deps.queue.replayDlqJob(ctx.params.jobId);
			if (!job) {
				return jsonResponse({ error: `DLQ job '${ctx.params.jobId}' not found` }, 404);
			}
			return jsonResponse({ ok: true, job });
		},
		{ roles: ["admin", "all"], tag: "admin" },
	);

	// Admin: list workflow runs
	router.add(
		"GET",
		"/_admin/api/workflows/runs",
		async (ctx) => {
			if (!deps.workflowEngine) {
				return jsonResponse({ error: "WorkflowEngine is not configured" }, 503);
			}
			const workflowName = ctx.url.searchParams.get("workflowName") ?? undefined;
			const status = (ctx.url.searchParams.get("status") ?? undefined) as WorkflowRunStatus | undefined;
			const branch = ctx.url.searchParams.get("branch") ?? undefined;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? undefined;
			const rawLimit = ctx.url.searchParams.get("limit");
			const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;

			const runs = await deps.workflowEngine.listRuns({
				workflowName,
				status,
				branch,
				tenantId,
				limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
			});
			return jsonResponse({ runs });
		},
		{ roles: ["admin", "all"], tag: "admin" },
	);

	// Admin: inspect a workflow run and its memoized steps
	router.add(
		"GET",
		"/_admin/api/workflows/runs/:runId",
		async (ctx) => {
			if (!deps.workflowEngine) {
				return jsonResponse({ error: "WorkflowEngine is not configured" }, 503);
			}
			const run = await deps.workflowEngine.getRun(ctx.params.runId);
			if (!run) {
				return jsonResponse({ error: `Workflow run '${ctx.params.runId}' not found` }, 404);
			}
			const steps = await deps.workflowEngine.listSteps(run.id);
			return jsonResponse({ run, steps });
		},
		{ roles: ["admin", "all"], tag: "admin" },
	);
}
