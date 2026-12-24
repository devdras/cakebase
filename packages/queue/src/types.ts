export type JobStatus = "pending" | "active" | "completed" | "failed" | "dlq";

export interface QueueJob<TPayload = unknown> {
	id: string;
	queueName: string;
	branch: string;
	tenantId: string;
	payload: TPayload;
	status: JobStatus;
	attempts: number;
	maxAttempts: number;
	backoffMs: number;
	runAtMs: number;
	lockedBy: string | null;
	lockedAtMs: number | null;
	lastError: string | null;
	idempotencyKey: string | null;
	createdAtMs: number;
	updatedAtMs: number;
}

export interface EnqueueOptions {
	id?: string;
	branch?: string;
	tenantId?: string;
	delayMs?: number;
	maxAttempts?: number;
	backoffMs?: number;
	idempotencyKey?: string;
}

export interface QueueStats {
	pending: number;
	active: number;
	completed: number;
	failed: number;
	dlq: number;
	total: number;
}

export interface QueueWorkerContext {
	workerId: string;
	attempt: number;
}

export type QueueWorkerHandler<TPayload = unknown> = (
	job: QueueJob<TPayload>,
	ctx: QueueWorkerContext,
) => Promise<void> | void;

export interface QueueWorkerOptions {
	concurrency?: number;
}

export interface QueueBackend {
	init(): Promise<void>;
	enqueue<TPayload = unknown>(
		queueName: string,
		payload: TPayload,
		opts?: EnqueueOptions,
		nowMs?: number,
	): Promise<QueueJob<TPayload>>;
	claimNext(queueName: string, workerId: string, nowMs?: number): Promise<QueueJob | null>;
	complete(jobId: string, nowMs?: number): Promise<void>;
	fail(jobId: string, errorMessage: string, nowMs?: number): Promise<QueueJob | null>;
	getJob(jobId: string): Promise<QueueJob | null>;
	listDlq(branch?: string): Promise<QueueJob[]>;
	replayDlqJob(jobId: string, nowMs?: number): Promise<QueueJob | null>;
	stats(branch?: string): Promise<QueueStats>;
	acquireLease(name: string, ownerId: string, ttlMs: number, nowMs?: number): Promise<boolean>;
	releaseLease(name: string, ownerId: string): Promise<void>;
	close?(): Promise<void> | void;
}

export interface CronSchedule {
	name: string;
	expression: string;
	queueName: string;
	payload?: unknown;
	branch?: string;
	tenantId?: string;
	allowBranchCron?: boolean;
	leaseTtlMs?: number;
	handler?: (ctx: {
		schedule: CronSchedule;
		branch: string;
		triggeredAt: Date;
	}) => Promise<void> | void;
}

export type WorkflowRunStatus = "running" | "sleeping" | "waiting" | "completed" | "failed";
export type WorkflowStepStatus = "completed" | "sleeping" | "waiting" | "failed";

export interface WorkflowRun<TInput = unknown, TOutput = unknown> {
	id: string;
	workflowName: string;
	branch: string;
	tenantId: string;
	status: WorkflowRunStatus;
	input: TInput;
	output: TOutput | null;
	error: string | null;
	createdAtMs: number;
	updatedAtMs: number;
}

export interface WorkflowStep<TOutput = unknown> {
	runId: string;
	stepId: string;
	kind: "run" | "sleep" | "waitForEvent";
	status: WorkflowStepStatus;
	output: TOutput | null;
	eventName: string | null;
	matchFilter: Record<string, unknown> | null;
	wakeAtMs: number | null;
	expiresAtMs: number | null;
	timedOut: boolean;
	createdAtMs: number;
	updatedAtMs: number;
}

export type EventMatcher =
	Record<string, unknown> | ((payload: Record<string, unknown>) => boolean);

export interface WaitForEventOptions {
	event: string;
	timeoutMs: number;
	match?: EventMatcher;
	throwOnTimeout?: boolean;
}

export interface WorkflowStepContext {
	run<T>(stepId: string, fn: () => Promise<T> | T): Promise<T>;
	sleep(stepId: string, ms: number): Promise<void>;
	waitForEvent<T = Record<string, unknown>>(
		stepId: string,
		opts: WaitForEventOptions,
	): Promise<T | null>;
}

export interface WorkflowRunContext<TInput = unknown> {
	runId: string;
	workflowName: string;
	branch: string;
	tenantId: string;
	input: TInput;
}

export interface WorkflowDefinition<TInput = unknown, TOutput = unknown> {
	name: string;
	event?: string;
	cron?: string;
	run(ctx: WorkflowRunContext<TInput>, step: WorkflowStepContext): Promise<TOutput>;
}

export interface SendEventOptions {
	branch?: string;
	tenantId?: string;
}

export interface WorkflowListFilter {
	workflowName?: string;
	status?: WorkflowRunStatus;
	branch?: string;
	tenantId?: string;
	limit?: number;
}

export class StepSleepSignal extends Error {
	readonly stepId: string;
	readonly wakeAtMs: number;

	constructor(stepId: string, wakeAtMs: number) {
		super(`Workflow step '${stepId}' sleeping until ${wakeAtMs}`);
		this.name = "StepSleepSignal";
		this.stepId = stepId;
		this.wakeAtMs = wakeAtMs;
	}
}

export class StepWaitForEventSignal extends Error {
	readonly stepId: string;
	readonly eventName: string;
	readonly expiresAtMs: number;

	constructor(stepId: string, eventName: string, expiresAtMs: number) {
		super(`Workflow step '${stepId}' waiting for event '${eventName}'`);
		this.name = "StepWaitForEventSignal";
		this.stepId = stepId;
		this.eventName = eventName;
		this.expiresAtMs = expiresAtMs;
	}
}
