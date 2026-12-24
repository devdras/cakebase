import type { z } from "zod";

export type RpcRisk = "read" | "write" | "destructive";

export interface RpcContext {
	tenantId: string;
	branch: string;
	requestId?: string;
	actorId?: string;
	signal?: AbortSignal;
	metadata?: Record<string, unknown>;
}

export interface RpcDefinition<
	TInput extends z.ZodTypeAny = z.ZodTypeAny,
	TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
	readonly __kind: "cakebase-rpc";
	name: string;
	description?: string;
	input: TInput;
	output?: TOutput;
	risk: RpcRisk;
	mcpExpose: boolean;
	timeoutMs: number;
	worker: boolean;
	workerModule?: string;
	handler(input: z.infer<TInput>, ctx: RpcContext): Promise<unknown> | unknown;
}

export interface DefineRpcOptions<
	TInput extends z.ZodTypeAny = z.ZodTypeAny,
	TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
	name: string;
	description?: string;
	input: TInput;
	output?: TOutput;
	risk?: RpcRisk;
	mcpExpose?: boolean;
	timeoutMs?: number;
	worker?: boolean;
	workerModule?: string;
	handler(input: z.infer<TInput>, ctx: RpcContext): Promise<z.infer<TOutput>> | z.infer<TOutput>;
}

export interface RpcStepContext {
	run<T>(stepId: string, fn: () => Promise<T> | T): Promise<T>;
	sleep(stepId: string, ms: number): Promise<void>;
	waitForEvent<T = Record<string, unknown>>(
		stepId: string,
		opts: {
			event: string;
			timeoutMs: number;
			match?: Record<string, unknown> | ((payload: Record<string, unknown>) => boolean);
			throwOnTimeout?: boolean;
		},
	): Promise<T | null>;
}

export interface RpcWorkflowRunContext<TInput = unknown> {
	runId: string;
	workflowName: string;
	branch: string;
	tenantId: string;
	input: TInput;
}

export interface RpcWorkflowDefinition<
	TInput = unknown,
	TOutput = unknown,
> {
	readonly __kind: "cakebase-workflow";
	name: string;
	description?: string;
	input?: z.ZodTypeAny;
	event?: string;
	cron?: string;
	steps?: string[];
	run(ctx: RpcWorkflowRunContext<TInput>, step: RpcStepContext): Promise<TOutput>;
}

export interface DefineWorkflowOptions<
	TInput = unknown,
	TOutput = unknown,
> {
	name: string;
	description?: string;
	input?: z.ZodTypeAny;
	event?: string;
	cron?: string;
	steps?: string[];
	run(ctx: RpcWorkflowRunContext<TInput>, step: RpcStepContext): Promise<TOutput>;
}

export interface RpcDescriptor {
	name: string;
	description?: string;
	risk: RpcRisk;
	mcpExpose: boolean;
	timeoutMs: number;
	worker: boolean;
}

export class RpcNotFoundError extends Error {
	readonly rpcName: string;

	constructor(name: string) {
		super(`RPC '${name}' is not registered`);
		this.name = "RpcNotFoundError";
		this.rpcName = name;
	}
}

export class RpcValidationError extends Error {
	readonly phase: "input" | "output";
	readonly issues: z.ZodIssue[];

	constructor(phase: "input" | "output", rpcName: string, issues: z.ZodIssue[]) {
		super(`RPC '${rpcName}' ${phase} validation failed: ${issues.map((i) => i.message).join("; ")}`);
		this.name = "RpcValidationError";
		this.phase = phase;
		this.issues = issues;
	}
}

export class RpcTimeoutError extends Error {
	readonly rpcName: string;
	readonly timeoutMs: number;

	constructor(name: string, timeoutMs: number) {
		super(`RPC '${name}' timed out after ${timeoutMs}ms`);
		this.name = "RpcTimeoutError";
		this.rpcName = name;
		this.timeoutMs = timeoutMs;
	}
}
