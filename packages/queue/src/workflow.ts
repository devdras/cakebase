import type { Database } from "bun:sqlite";
import type { SqlExecutor } from "@cakebase/db";
import type { CakebaseQueue } from "./queue.ts";
import {
	type EventMatcher,
	type SendEventOptions,
	StepSleepSignal,
	StepWaitForEventSignal,
	type WaitForEventOptions,
	type WorkflowDefinition,
	type WorkflowListFilter,
	type WorkflowRun,
	type WorkflowRunStatus,
	type WorkflowStep,
	type WorkflowStepContext,
	type WorkflowStepStatus,
} from "./types.ts";

export const WORKFLOW_QUEUE_NAME = "__cakebase_workflows";

interface WorkflowJobPayload {
	runId: string;
	reason: "start" | "sleep" | "event" | "event-timeout";
	stepId?: string;
}

interface RawRunRow {
	id: string;
	workflow_name: string;
	branch: string;
	tenant_id: string;
	status: WorkflowRunStatus;
	input_json: string;
	output_json: string | null;
	error: string | null;
	created_at_ms: number;
	updated_at_ms: number;
}

interface RawStepRow {
	run_id: string;
	step_id: string;
	kind: "run" | "sleep" | "waitForEvent";
	status: WorkflowStepStatus;
	output_json: string | null;
	event_name: string | null;
	match_json: string | null;
	wake_at_ms: number | null;
	expires_at_ms: number | null;
	timed_out: number;
	created_at_ms: number;
	updated_at_ms: number;
}

interface WorkflowDbAdapter {
	init(): Promise<void>;
	query<T>(sql: string, params?: unknown[]): Promise<T[]>;
	execute(sql: string, params?: unknown[]): Promise<void>;
}

function isSqliteDatabase(db: Database | SqlExecutor): db is Database {
	return (
		typeof (db as Database).exec === "function" && typeof (db as SqlExecutor).execute !== "function"
	);
}

function createDbAdapter(db: Database | SqlExecutor): WorkflowDbAdapter {
	if (isSqliteDatabase(db)) {
		return {
			async init() {
				db.exec(`
					CREATE TABLE IF NOT EXISTS _cakebase_workflow_runs (
						id TEXT PRIMARY KEY,
						workflow_name TEXT NOT NULL,
						branch TEXT NOT NULL DEFAULT 'main',
						tenant_id TEXT NOT NULL DEFAULT 'default',
						status TEXT NOT NULL DEFAULT 'running',
						input_json TEXT NOT NULL,
						output_json TEXT,
						error TEXT,
						created_at_ms INTEGER NOT NULL,
						updated_at_ms INTEGER NOT NULL
					);
					CREATE INDEX IF NOT EXISTS idx_cb_wf_runs_lookup
						ON _cakebase_workflow_runs (workflow_name, branch, status);
					CREATE TABLE IF NOT EXISTS _cakebase_workflow_steps (
						run_id TEXT NOT NULL,
						step_id TEXT NOT NULL,
						kind TEXT NOT NULL,
						status TEXT NOT NULL,
						output_json TEXT,
						event_name TEXT,
						match_json TEXT,
						wake_at_ms INTEGER,
						expires_at_ms INTEGER,
						timed_out INTEGER NOT NULL DEFAULT 0,
						created_at_ms INTEGER NOT NULL,
						updated_at_ms INTEGER NOT NULL,
						PRIMARY KEY (run_id, step_id)
					);
					CREATE INDEX IF NOT EXISTS idx_cb_wf_steps_wait
						ON _cakebase_workflow_steps (status, event_name);
				`);
			},
			async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
				return db.query(sql).all(...(params as [])) as T[];
			},
			async execute(sql: string, params: unknown[] = []): Promise<void> {
				db.query(sql).run(...(params as []));
			},
		};
	}

	return {
		async init() {
			await db.execute(`
				CREATE TABLE IF NOT EXISTS _cakebase_workflow_runs (
					id TEXT PRIMARY KEY,
					workflow_name TEXT NOT NULL,
					branch TEXT NOT NULL DEFAULT 'main',
					tenant_id TEXT NOT NULL DEFAULT 'default',
					status TEXT NOT NULL DEFAULT 'running',
					input_json TEXT NOT NULL,
					output_json TEXT,
					error TEXT,
					created_at_ms BIGINT NOT NULL,
					updated_at_ms BIGINT NOT NULL
				)
			`);
			await db.execute(`
				CREATE TABLE IF NOT EXISTS _cakebase_workflow_steps (
					run_id TEXT NOT NULL,
					step_id TEXT NOT NULL,
					kind TEXT NOT NULL,
					status TEXT NOT NULL,
					output_json TEXT,
					event_name TEXT,
					match_json TEXT,
					wake_at_ms BIGINT,
					expires_at_ms BIGINT,
					timed_out INTEGER NOT NULL DEFAULT 0,
					created_at_ms BIGINT NOT NULL,
					updated_at_ms BIGINT NOT NULL,
					PRIMARY KEY (run_id, step_id)
				)
			`);
		},
		async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
			const res = await db.query<T>(sql, params);
			return res.rows;
		},
		async execute(sql: string, params: unknown[] = []): Promise<void> {
			await db.execute(sql, params);
		},
	};
}

function rowToRun(row: RawRunRow): WorkflowRun {
	return {
		id: row.id,
		workflowName: row.workflow_name,
		branch: row.branch,
		tenantId: row.tenant_id,
		status: row.status,
		input: JSON.parse(row.input_json),
		output:
			row.output_json !== null && row.output_json !== undefined
				? JSON.parse(row.output_json)
				: null,
		error: row.error ?? null,
		createdAtMs: Number(row.created_at_ms),
		updatedAtMs: Number(row.updated_at_ms),
	};
}

function rowToStep(row: RawStepRow): WorkflowStep {
	return {
		runId: row.run_id,
		stepId: row.step_id,
		kind: row.kind,
		status: row.status,
		output:
			row.output_json !== null && row.output_json !== undefined
				? JSON.parse(row.output_json)
				: null,
		eventName: row.event_name ?? null,
		matchFilter: row.match_json ? (JSON.parse(row.match_json) as Record<string, unknown>) : null,
		wakeAtMs:
			row.wake_at_ms !== null && row.wake_at_ms !== undefined ? Number(row.wake_at_ms) : null,
		expiresAtMs:
			row.expires_at_ms !== null && row.expires_at_ms !== undefined
				? Number(row.expires_at_ms)
				: null,
		timedOut: Boolean(row.timed_out),
		createdAtMs: Number(row.created_at_ms),
		updatedAtMs: Number(row.updated_at_ms),
	};
}

function matchesSubset(filter: Record<string, unknown>, payload: Record<string, unknown>): boolean {
	for (const [k, v] of Object.entries(filter)) {
		if (payload[k] !== v) {
			return false;
		}
	}
	return true;
}

export interface WorkflowEngineOptions {
	queue: CakebaseQueue;
	db: Database | SqlExecutor;
}

export interface TriggerWorkflowOptions {
	branch?: string;
	tenantId?: string;
	runId?: string;
	nowMs?: number;
}

export class WorkflowEngine {
	private readonly queue: CakebaseQueue;
	private readonly db: WorkflowDbAdapter;
	private readonly definitions = new Map<string, WorkflowDefinition>();
	private readonly matchPredicates = new Map<
		string,
		(payload: Record<string, unknown>) => boolean
	>();
	private workerRegistered = false;

	constructor(opts: WorkflowEngineOptions) {
		this.queue = opts.queue;
		this.db = createDbAdapter(opts.db);
	}

	async init(): Promise<void> {
		await this.db.init();
		if (!this.workerRegistered) {
			this.queue.registerWorker<WorkflowJobPayload>(WORKFLOW_QUEUE_NAME, async (job) => {
				await this.executeRun(job.payload.runId);
			});
			this.workerRegistered = true;
		}
	}

	register<TInput = unknown, TOutput = unknown>(def: WorkflowDefinition<TInput, TOutput>): this {
		this.definitions.set(def.name, def as WorkflowDefinition);
		return this;
	}

	listDefinitions(): WorkflowDefinition[] {
		return [...this.definitions.values()];
	}

	async trigger<TInput = unknown>(
		name: string,
		input: TInput,
		opts: TriggerWorkflowOptions = {},
	): Promise<WorkflowRun<TInput>> {
		const def = this.definitions.get(name);
		if (!def) {
			throw new Error(`Workflow '${name}' is not registered`);
		}

		const nowMs = opts.nowMs ?? Date.now();
		const runId = opts.runId ?? crypto.randomUUID();
		const branch = opts.branch ?? "main";
		const tenantId = opts.tenantId ?? "default";

		await this.db.execute(
			`INSERT INTO _cakebase_workflow_runs (
				id, workflow_name, branch, tenant_id, status,
				input_json, output_json, error, created_at_ms, updated_at_ms
			) VALUES (?, ?, ?, ?, 'running', ?, NULL, NULL, ?, ?)`,
			[runId, name, branch, tenantId, JSON.stringify(input ?? null), nowMs, nowMs],
		);

		await this.queue.enqueue<WorkflowJobPayload>(
			WORKFLOW_QUEUE_NAME,
			{ runId, reason: "start" },
			{ branch, tenantId },
			nowMs,
		);

		const run = await this.getRun(runId);
		if (!run) {
			throw new Error(`Failed to reload triggered workflow run '${runId}'`);
		}
		return run as WorkflowRun<TInput>;
	}

	private async getStepRow(runId: string, stepId: string): Promise<RawStepRow | null> {
		const rows = await this.db.query<RawStepRow>(
			`SELECT * FROM _cakebase_workflow_steps WHERE run_id = ? AND step_id = ?`,
			[runId, stepId],
		);
		return rows[0] ?? null;
	}

	private async upsertStep(row: {
		runId: string;
		stepId: string;
		kind: "run" | "sleep" | "waitForEvent";
		status: WorkflowStepStatus;
		outputJson: string | null;
		eventName?: string | null;
		matchJson?: string | null;
		wakeAtMs?: number | null;
		expiresAtMs?: number | null;
		timedOut?: boolean;
		nowMs?: number;
	}): Promise<void> {
		const nowMs = row.nowMs ?? Date.now();
		await this.db.execute(
			`INSERT INTO _cakebase_workflow_steps (
				run_id, step_id, kind, status, output_json,
				event_name, match_json, wake_at_ms, expires_at_ms,
				timed_out, created_at_ms, updated_at_ms
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(run_id, step_id) DO UPDATE SET
				status = excluded.status,
				output_json = excluded.output_json,
				event_name = excluded.event_name,
				match_json = excluded.match_json,
				wake_at_ms = excluded.wake_at_ms,
				expires_at_ms = excluded.expires_at_ms,
				timed_out = excluded.timed_out,
				updated_at_ms = excluded.updated_at_ms`,
			[
				row.runId,
				row.stepId,
				row.kind,
				row.status,
				row.outputJson,
				row.eventName ?? null,
				row.matchJson ?? null,
				row.wakeAtMs ?? null,
				row.expiresAtMs ?? null,
				row.timedOut ? 1 : 0,
				nowMs,
				nowMs,
			],
		);
	}

	private async updateRunStatus(
		runId: string,
		status: WorkflowRunStatus,
		extra: { output?: unknown; error?: string | null; nowMs?: number } = {},
	): Promise<void> {
		const nowMs = extra.nowMs ?? Date.now();
		if (status === "completed") {
			await this.db.execute(
				`UPDATE _cakebase_workflow_runs
				 SET status = ?, output_json = ?, error = NULL, updated_at_ms = ?
				 WHERE id = ?`,
				[status, JSON.stringify(extra.output ?? null), nowMs, runId],
			);
			return;
		}
		if (status === "failed") {
			await this.db.execute(
				`UPDATE _cakebase_workflow_runs
				 SET status = ?, error = ?, updated_at_ms = ?
				 WHERE id = ?`,
				[status, extra.error ?? "Workflow failed", nowMs, runId],
			);
			return;
		}
		await this.db.execute(
			`UPDATE _cakebase_workflow_runs
			 SET status = ?, updated_at_ms = ?
			 WHERE id = ?`,
			[status, nowMs, runId],
		);
	}

	private createStepContext(run: WorkflowRun, def: WorkflowDefinition): WorkflowStepContext {
		return {
			run: async <T>(stepId: string, fn: () => Promise<T> | T): Promise<T> => {
				const existing = await this.getStepRow(run.id, stepId);
				if (existing && existing.status === "completed") {
					return (
						existing.output_json !== null && existing.output_json !== undefined
							? JSON.parse(existing.output_json)
							: undefined
					) as T;
				}

				const result = await fn();
				await this.upsertStep({
					runId: run.id,
					stepId,
					kind: "run",
					status: "completed",
					outputJson: JSON.stringify(result ?? null),
				});
				return result;
			},

			sleep: async (stepId: string, ms: number): Promise<void> => {
				const nowMs = Date.now();
				const existing = await this.getStepRow(run.id, stepId);

				if (existing && existing.status === "completed") {
					return;
				}

				if (existing && existing.status === "sleeping") {
					const wakeAtMs = Number(existing.wake_at_ms ?? 0);
					if (wakeAtMs <= nowMs) {
						await this.upsertStep({
							runId: run.id,
							stepId,
							kind: "sleep",
							status: "completed",
							outputJson: JSON.stringify({ wokeAtMs: nowMs }),
							wakeAtMs,
							nowMs,
						});
						return;
					}
					throw new StepSleepSignal(stepId, wakeAtMs);
				}

				const wakeAtMs = nowMs + Math.max(0, ms);
				await this.upsertStep({
					runId: run.id,
					stepId,
					kind: "sleep",
					status: "sleeping",
					outputJson: null,
					wakeAtMs,
					nowMs,
				});
				await this.updateRunStatus(run.id, "sleeping", { nowMs });

				await this.queue.enqueue<WorkflowJobPayload>(
					WORKFLOW_QUEUE_NAME,
					{ runId: run.id, reason: "sleep", stepId },
					{ branch: run.branch, tenantId: run.tenantId, delayMs: Math.max(0, ms) },
					nowMs,
				);

				throw new StepSleepSignal(stepId, wakeAtMs);
			},

			waitForEvent: async <T = Record<string, unknown>>(
				stepId: string,
				opts: WaitForEventOptions,
			): Promise<T | null> => {
				const nowMs = Date.now();
				const existing = await this.getStepRow(run.id, stepId);

				if (existing && existing.status === "completed") {
					if (existing.timed_out) {
						if (opts.throwOnTimeout) {
							throw new Error(`Workflow step '${stepId}' timed out waiting for '${opts.event}'`);
						}
						return null;
					}
					return (
						existing.output_json !== null && existing.output_json !== undefined
							? JSON.parse(existing.output_json)
							: null
					) as T | null;
				}

				if (existing && existing.status === "waiting") {
					const expiresAtMs = Number(existing.expires_at_ms ?? 0);
					if (expiresAtMs <= nowMs) {
						await this.upsertStep({
							runId: run.id,
							stepId,
							kind: "waitForEvent",
							status: "completed",
							outputJson: null,
							eventName: opts.event,
							expiresAtMs,
							timedOut: true,
							nowMs,
						});
						if (opts.throwOnTimeout) {
							throw new Error(`Workflow step '${stepId}' timed out waiting for '${opts.event}'`);
						}
						return null;
					}
					throw new StepWaitForEventSignal(stepId, opts.event, expiresAtMs);
				}

				const expiresAtMs = nowMs + Math.max(0, opts.timeoutMs);
				const matcher: EventMatcher | undefined = opts.match;
				let matchJson: string | null = null;
				if (typeof matcher === "function") {
					this.matchPredicates.set(`${def.name}:${stepId}`, matcher);
				} else if (matcher && typeof matcher === "object") {
					matchJson = JSON.stringify(matcher);
				}

				await this.upsertStep({
					runId: run.id,
					stepId,
					kind: "waitForEvent",
					status: "waiting",
					outputJson: null,
					eventName: opts.event,
					matchJson,
					expiresAtMs,
					timedOut: false,
					nowMs,
				});
				await this.updateRunStatus(run.id, "waiting", { nowMs });

				if (opts.timeoutMs > 0) {
					await this.queue.enqueue<WorkflowJobPayload>(
						WORKFLOW_QUEUE_NAME,
						{ runId: run.id, reason: "event-timeout", stepId },
						{ branch: run.branch, tenantId: run.tenantId, delayMs: opts.timeoutMs },
						nowMs,
					);
				}

				throw new StepWaitForEventSignal(stepId, opts.event, expiresAtMs);
			},
		};
	}

	private async executeRun(runId: string): Promise<void> {
		const run = await this.getRun(runId);
		if (!run) return;
		if (run.status === "completed" || run.status === "failed") return;

		const def = this.definitions.get(run.workflowName);
		if (!def) {
			await this.updateRunStatus(runId, "failed", {
				error: `Workflow '${run.workflowName}' is not registered`,
			});
			return;
		}

		await this.updateRunStatus(runId, "running");
		const stepCtx = this.createStepContext(run, def);

		try {
			const output = await def.run(
				{
					runId: run.id,
					workflowName: run.workflowName,
					branch: run.branch,
					tenantId: run.tenantId,
					input: run.input,
				},
				stepCtx,
			);
			await this.updateRunStatus(runId, "completed", { output });
		} catch (err) {
			if (err instanceof StepSleepSignal || err instanceof StepWaitForEventSignal) {
				// Expected control-flow suspension — worker exits cleanly and immediately!
				return;
			}
			const message = err instanceof Error ? err.message : String(err);
			await this.updateRunStatus(runId, "failed", { error: message });
		}
	}

	async sendEvent(
		eventName: string,
		payload: Record<string, unknown>,
		opts: SendEventOptions = {},
	): Promise<{ matchedRuns: string[] }> {
		const branch = opts.branch ?? "main";
		const tenantId = opts.tenantId ?? "default";
		const nowMs = Date.now();

		const rows = await this.db.query<RawStepRow & { workflow_name: string }>(
			`SELECT s.*, r.workflow_name
			 FROM _cakebase_workflow_steps s
			 JOIN _cakebase_workflow_runs r ON r.id = s.run_id
			 WHERE s.status = 'waiting'
			   AND s.event_name = ?
			   AND r.branch = ?
			   AND r.tenant_id = ?`,
			[eventName, branch, tenantId],
		);

		const matchedRuns: string[] = [];

		for (const row of rows) {
			const predicate = this.matchPredicates.get(`${row.workflow_name}:${row.step_id}`);
			if (predicate && !predicate(payload)) {
				continue;
			}

			if (row.match_json) {
				const filter = JSON.parse(row.match_json) as Record<string, unknown>;
				if (!matchesSubset(filter, payload)) {
					continue;
				}
			}

			await this.upsertStep({
				runId: row.run_id,
				stepId: row.step_id,
				kind: "waitForEvent",
				status: "completed",
				outputJson: JSON.stringify(payload ?? null),
				eventName,
				matchJson: row.match_json,
				expiresAtMs: row.expires_at_ms !== null ? Number(row.expires_at_ms) : null,
				timedOut: false,
				nowMs,
			});
			await this.updateRunStatus(row.run_id, "running", { nowMs });

			await this.queue.enqueue<WorkflowJobPayload>(
				WORKFLOW_QUEUE_NAME,
				{ runId: row.run_id, reason: "event", stepId: row.step_id },
				{ branch, tenantId },
				nowMs,
			);

			matchedRuns.push(row.run_id);
		}

		return { matchedRuns };
	}

	async tick(nowMs?: number): Promise<number> {
		return this.queue.tick(nowMs);
	}

	start(pollMs = 50): void {
		this.queue.start(pollMs);
	}

	stop(): void {
		this.queue.stop();
	}

	async getRun(runId: string): Promise<WorkflowRun | null> {
		const rows = await this.db.query<RawRunRow>(
			`SELECT * FROM _cakebase_workflow_runs WHERE id = ?`,
			[runId],
		);
		return rows[0] ? rowToRun(rows[0]) : null;
	}

	async listRuns(filter: WorkflowListFilter = {}): Promise<WorkflowRun[]> {
		const clauses: string[] = [];
		const params: unknown[] = [];

		if (filter.workflowName) {
			clauses.push("workflow_name = ?");
			params.push(filter.workflowName);
		}
		if (filter.status) {
			clauses.push("status = ?");
			params.push(filter.status);
		}
		if (filter.branch) {
			clauses.push("branch = ?");
			params.push(filter.branch);
		}
		if (filter.tenantId) {
			clauses.push("tenant_id = ?");
			params.push(filter.tenantId);
		}

		const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const limit = Math.max(1, Math.min(500, filter.limit ?? 100));
		params.push(limit);

		const rows = await this.db.query<RawRunRow>(
			`SELECT * FROM _cakebase_workflow_runs ${where} ORDER BY created_at_ms DESC LIMIT ?`,
			params,
		);
		return rows.map((r) => rowToRun(r));
	}

	async listSteps(runId: string): Promise<WorkflowStep[]> {
		const rows = await this.db.query<RawStepRow>(
			`SELECT * FROM _cakebase_workflow_steps WHERE run_id = ? ORDER BY created_at_ms ASC`,
			[runId],
		);
		return rows.map((r) => rowToStep(r));
	}
}
