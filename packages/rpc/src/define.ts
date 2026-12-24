import type { z } from "zod";
import type {
	DefineRpcOptions,
	DefineWorkflowOptions,
	RpcDefinition,
	RpcWorkflowDefinition,
} from "./types.ts";

const DEFAULT_RPC_TIMEOUT_MS = 30_000;

export function defineRpc<
	TInput extends z.ZodTypeAny,
	TOutput extends z.ZodTypeAny = z.ZodTypeAny,
>(opts: DefineRpcOptions<TInput, TOutput>): RpcDefinition<TInput, TOutput> {
	if (!opts.name || !opts.name.trim()) {
		throw new Error("defineRpc requires a non-empty 'name'");
	}
	return {
		__kind: "cakebase-rpc",
		name: opts.name.trim(),
		description: opts.description,
		input: opts.input,
		output: opts.output,
		risk: opts.risk ?? "write",
		mcpExpose: opts.mcpExpose ?? false,
		timeoutMs: opts.timeoutMs ?? DEFAULT_RPC_TIMEOUT_MS,
		worker: opts.worker ?? false,
		workerModule: opts.workerModule,
		handler: opts.handler,
	};
}

export function defineWorkflow<TInput = unknown, TOutput = unknown>(
	opts: DefineWorkflowOptions<TInput, TOutput>,
): RpcWorkflowDefinition<TInput, TOutput> {
	if (!opts.name || !opts.name.trim()) {
		throw new Error("defineWorkflow requires a non-empty 'name'");
	}
	return {
		__kind: "cakebase-workflow",
		name: opts.name.trim(),
		description: opts.description,
		input: opts.input,
		event: opts.event,
		cron: opts.cron,
		steps: opts.steps,
		run: opts.run,
	};
}

export function isRpcDefinition(value: unknown): value is RpcDefinition {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as Record<string, unknown>).__kind === "cakebase-rpc" &&
		typeof (value as Record<string, unknown>).name === "string" &&
		typeof (value as Record<string, unknown>).handler === "function"
	);
}

export function isWorkflowDefinition(value: unknown): value is RpcWorkflowDefinition {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as Record<string, unknown>).__kind === "cakebase-workflow" &&
		typeof (value as Record<string, unknown>).name === "string" &&
		typeof (value as Record<string, unknown>).run === "function"
	);
}
