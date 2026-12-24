import type { Database } from "bun:sqlite";
import type { SqlExecutor } from "@cakebase/db";
import type { EnqueueOptions, JobStatus, QueueBackend, QueueJob, QueueStats } from "./types.ts";

interface RawJobRow {
	id: string;
	queue_name: string;
	branch: string;
	tenant_id: string;
	payload_json: string;
	status: JobStatus;
	attempts: number;
	max_attempts: number;
	backoff_ms: number;
	run_at_ms: number;
	locked_by: string | null;
	locked_at_ms: number | null;
	last_error: string | null;
	idempotency_key: string | null;
	created_at_ms: number;
	updated_at_ms: number;
}

function rowToJob<TPayload = unknown>(row: RawJobRow): QueueJob<TPayload> {
	return {
		id: row.id,
		queueName: row.queue_name,
		branch: row.branch,
		tenantId: row.tenant_id,
		payload: JSON.parse(row.payload_json) as TPayload,
		status: row.status,
		attempts: Number(row.attempts),
		maxAttempts: Number(row.max_attempts),
		backoffMs: Number(row.backoff_ms),
		runAtMs: Number(row.run_at_ms),
		lockedBy: row.locked_by ?? null,
		lockedAtMs:
			row.locked_at_ms !== null && row.locked_at_ms !== undefined ? Number(row.locked_at_ms) : null,
		lastError: row.last_error ?? null,
		idempotencyKey: row.idempotency_key ?? null,
		createdAtMs: Number(row.created_at_ms),
		updatedAtMs: Number(row.updated_at_ms),
	};
}

function computeBackoffMs(backoffMs: number, attempts: number): number {
	const exp = Math.max(0, attempts - 1);
	return Math.round(backoffMs * Math.pow(2, exp));
}

function emptyStats(): QueueStats {
	return {
		pending: 0,
		active: 0,
		completed: 0,
		failed: 0,
		dlq: 0,
		total: 0,
	};
}

export class SqliteQueueBackend implements QueueBackend {
	private readonly db: Database;

	constructor(db: Database) {
		this.db = db;
	}

	async init(): Promise<void> {
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS _cakebase_jobs (
				id TEXT PRIMARY KEY,
				queue_name TEXT NOT NULL,
				branch TEXT NOT NULL DEFAULT 'main',
				tenant_id TEXT NOT NULL DEFAULT 'default',
				payload_json TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'pending',
				attempts INTEGER NOT NULL DEFAULT 0,
				max_attempts INTEGER NOT NULL DEFAULT 3,
				backoff_ms INTEGER NOT NULL DEFAULT 250,
				run_at_ms INTEGER NOT NULL,
				locked_by TEXT,
				locked_at_ms INTEGER,
				last_error TEXT,
				idempotency_key TEXT UNIQUE,
				created_at_ms INTEGER NOT NULL,
				updated_at_ms INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_cb_jobs_claim
				ON _cakebase_jobs (queue_name, status, run_at_ms, created_at_ms);
			CREATE INDEX IF NOT EXISTS idx_cb_jobs_branch_status
				ON _cakebase_jobs (branch, status);
			CREATE TABLE IF NOT EXISTS _cakebase_cron_leases (
				name TEXT PRIMARY KEY,
				owner_id TEXT NOT NULL,
				expires_at_ms INTEGER NOT NULL,
				updated_at_ms INTEGER NOT NULL
			);
		`);
	}

	async enqueue<TPayload = unknown>(
		queueName: string,
		payload: TPayload,
		opts: EnqueueOptions = {},
		nowMs = Date.now(),
	): Promise<QueueJob<TPayload>> {
		if (opts.idempotencyKey) {
			const existing = this.db
				.query<RawJobRow, [string]>(`SELECT * FROM _cakebase_jobs WHERE idempotency_key = ?`)
				.get(opts.idempotencyKey);
			if (existing) {
				return rowToJob<TPayload>(existing);
			}
		}

		const id = opts.id ?? crypto.randomUUID();
		const branch = opts.branch ?? "main";
		const tenantId = opts.tenantId ?? "default";
		const delayMs = opts.delayMs ?? 0;
		const maxAttempts = opts.maxAttempts ?? 3;
		const backoffMs = opts.backoffMs ?? 250;
		const runAtMs = nowMs + Math.max(0, delayMs);
		const payloadJson = JSON.stringify(payload ?? null);

		this.db
			.query(
				`INSERT INTO _cakebase_jobs (
					id, queue_name, branch, tenant_id, payload_json, status,
					attempts, max_attempts, backoff_ms, run_at_ms,
					locked_by, locked_at_ms, last_error, idempotency_key,
					created_at_ms, updated_at_ms
				) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
			)
			.run(
				id,
				queueName,
				branch,
				tenantId,
				payloadJson,
				maxAttempts,
				backoffMs,
				runAtMs,
				opts.idempotencyKey ?? null,
				nowMs,
				nowMs,
			);

		const created = this.db
			.query<RawJobRow, [string]>(`SELECT * FROM _cakebase_jobs WHERE id = ?`)
			.get(id);
		if (!created) {
			throw new Error(`Failed to reload enqueued job '${id}'`);
		}
		return rowToJob<TPayload>(created);
	}

	async claimNext(
		queueName: string,
		workerId: string,
		nowMs = Date.now(),
	): Promise<QueueJob | null> {
		const tx = this.db.transaction((): RawJobRow | null => {
			const updated = this.db
				.query<RawJobRow, [string, number, number, string, number]>(
					`UPDATE _cakebase_jobs
					 SET status = 'active',
					     attempts = attempts + 1,
					     locked_by = ?,
					     locked_at_ms = ?,
					     updated_at_ms = ?
					 WHERE id = (
					   SELECT id FROM _cakebase_jobs
					   WHERE queue_name = ?
					     AND status = 'pending'
					     AND run_at_ms <= ?
					   ORDER BY run_at_ms ASC, created_at_ms ASC
					   LIMIT 1
					 )
					 RETURNING *`,
				)
				.get(workerId, nowMs, nowMs, queueName, nowMs);
			return updated ?? null;
		});

		const row = tx.immediate();
		return row ? rowToJob(row) : null;
	}

	async complete(jobId: string, nowMs = Date.now()): Promise<void> {
		this.db
			.query(
				`UPDATE _cakebase_jobs
				 SET status = 'completed',
				     locked_by = NULL,
				     locked_at_ms = NULL,
				     updated_at_ms = ?
				 WHERE id = ?`,
			)
			.run(nowMs, jobId);
	}

	async fail(jobId: string, errorMessage: string, nowMs = Date.now()): Promise<QueueJob | null> {
		const tx = this.db.transaction((): RawJobRow | null => {
			const existing = this.db
				.query<RawJobRow, [string]>(`SELECT * FROM _cakebase_jobs WHERE id = ?`)
				.get(jobId);
			if (!existing) return null;

			const shouldDlq = existing.attempts >= existing.max_attempts;
			const nextStatus: JobStatus = shouldDlq ? "dlq" : "pending";
			const nextRunAt = shouldDlq
				? existing.run_at_ms
				: nowMs + computeBackoffMs(existing.backoff_ms, existing.attempts);

			const updated = this.db
				.query<RawJobRow, [JobStatus, number, string, number, string]>(
					`UPDATE _cakebase_jobs
					 SET status = ?,
					     run_at_ms = ?,
					     locked_by = NULL,
					     locked_at_ms = NULL,
					     last_error = ?,
					     updated_at_ms = ?
					 WHERE id = ?
					 RETURNING *`,
				)
				.get(nextStatus, nextRunAt, errorMessage, nowMs, jobId);

			return updated ?? null;
		});

		const row = tx.immediate();
		return row ? rowToJob(row) : null;
	}

	async getJob(jobId: string): Promise<QueueJob | null> {
		const row = this.db
			.query<RawJobRow, [string]>(`SELECT * FROM _cakebase_jobs WHERE id = ?`)
			.get(jobId);
		return row ? rowToJob(row) : null;
	}

	async listDlq(branch?: string): Promise<QueueJob[]> {
		const rows = branch
			? this.db
					.query<RawJobRow, [string]>(
						`SELECT * FROM _cakebase_jobs WHERE status = 'dlq' AND branch = ? ORDER BY updated_at_ms DESC`,
					)
					.all(branch)
			: this.db
					.query<RawJobRow, []>(
						`SELECT * FROM _cakebase_jobs WHERE status = 'dlq' ORDER BY updated_at_ms DESC`,
					)
					.all();
		return rows.map((row) => rowToJob(row));
	}

	async replayDlqJob(jobId: string, nowMs = Date.now()): Promise<QueueJob | null> {
		const row = this.db
			.query<RawJobRow, [number, number, string]>(
				`UPDATE _cakebase_jobs
				 SET status = 'pending',
				     attempts = 0,
				     run_at_ms = ?,
				     locked_by = NULL,
				     locked_at_ms = NULL,
				     last_error = NULL,
				     updated_at_ms = ?
				 WHERE id = ? AND status = 'dlq'
				 RETURNING *`,
			)
			.get(nowMs, nowMs, jobId);
		return row ? rowToJob(row) : null;
	}

	async stats(branch?: string): Promise<QueueStats> {
		const rows = branch
			? this.db
					.query<{ status: JobStatus; cnt: number }, [string]>(
						`SELECT status, COUNT(*) as cnt FROM _cakebase_jobs WHERE branch = ? GROUP BY status`,
					)
					.all(branch)
			: this.db
					.query<{ status: JobStatus; cnt: number }, []>(
						`SELECT status, COUNT(*) as cnt FROM _cakebase_jobs GROUP BY status`,
					)
					.all();

		const out = emptyStats();
		for (const row of rows) {
			const count = Number(row.cnt);
			out[row.status] = count;
			out.total += count;
		}
		return out;
	}

	async acquireLease(
		name: string,
		ownerId: string,
		ttlMs: number,
		nowMs = Date.now(),
	): Promise<boolean> {
		const expiresAtMs = nowMs + ttlMs;
		const tx = this.db.transaction((): boolean => {
			const existing = this.db
				.query<{ owner_id: string; expires_at_ms: number }, [string]>(
					`SELECT owner_id, expires_at_ms FROM _cakebase_cron_leases WHERE name = ?`,
				)
				.get(name);

			if (!existing || existing.expires_at_ms <= nowMs || existing.owner_id === ownerId) {
				this.db
					.query(
						`INSERT INTO _cakebase_cron_leases (name, owner_id, expires_at_ms, updated_at_ms)
						 VALUES (?, ?, ?, ?)
						 ON CONFLICT(name) DO UPDATE SET
						   owner_id = excluded.owner_id,
						   expires_at_ms = excluded.expires_at_ms,
						   updated_at_ms = excluded.updated_at_ms`,
					)
					.run(name, ownerId, expiresAtMs, nowMs);
				return true;
			}
			return false;
		});

		return tx.immediate();
	}

	async releaseLease(name: string, ownerId: string): Promise<void> {
		this.db
			.query(`DELETE FROM _cakebase_cron_leases WHERE name = ? AND owner_id = ?`)
			.run(name, ownerId);
	}
}

export class PostgresQueueBackend implements QueueBackend {
	private readonly sql: SqlExecutor;

	constructor(sql: SqlExecutor) {
		this.sql = sql;
	}

	async init(): Promise<void> {
		await this.sql.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_jobs (
				id TEXT PRIMARY KEY,
				queue_name TEXT NOT NULL,
				branch TEXT NOT NULL DEFAULT 'main',
				tenant_id TEXT NOT NULL DEFAULT 'default',
				payload_json TEXT NOT NULL,
				status TEXT NOT NULL DEFAULT 'pending',
				attempts INTEGER NOT NULL DEFAULT 0,
				max_attempts INTEGER NOT NULL DEFAULT 3,
				backoff_ms INTEGER NOT NULL DEFAULT 250,
				run_at_ms BIGINT NOT NULL,
				locked_by TEXT,
				locked_at_ms BIGINT,
				last_error TEXT,
				idempotency_key TEXT UNIQUE,
				created_at_ms BIGINT NOT NULL,
				updated_at_ms BIGINT NOT NULL
			)
		`);
		await this.sql.execute(`
			CREATE INDEX IF NOT EXISTS idx_cb_jobs_claim
				ON _cakebase_jobs (queue_name, status, run_at_ms, created_at_ms)
		`);
		await this.sql.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_cron_leases (
				name TEXT PRIMARY KEY,
				owner_id TEXT NOT NULL,
				expires_at_ms BIGINT NOT NULL,
				updated_at_ms BIGINT NOT NULL
			)
		`);
	}

	async enqueue<TPayload = unknown>(
		queueName: string,
		payload: TPayload,
		opts: EnqueueOptions = {},
		nowMs = Date.now(),
	): Promise<QueueJob<TPayload>> {
		if (opts.idempotencyKey) {
			const existing = await this.sql.query<RawJobRow>(
				`SELECT * FROM _cakebase_jobs WHERE idempotency_key = ?`,
				[opts.idempotencyKey],
			);
			if (existing.rows[0]) {
				return rowToJob<TPayload>(existing.rows[0]);
			}
		}

		const id = opts.id ?? crypto.randomUUID();
		const branch = opts.branch ?? "main";
		const tenantId = opts.tenantId ?? "default";
		const delayMs = opts.delayMs ?? 0;
		const maxAttempts = opts.maxAttempts ?? 3;
		const backoffMs = opts.backoffMs ?? 250;
		const runAtMs = nowMs + Math.max(0, delayMs);
		const payloadJson = JSON.stringify(payload ?? null);

		const res = await this.sql.query<RawJobRow>(
			`INSERT INTO _cakebase_jobs (
				id, queue_name, branch, tenant_id, payload_json, status,
				attempts, max_attempts, backoff_ms, run_at_ms,
				locked_by, locked_at_ms, last_error, idempotency_key,
				created_at_ms, updated_at_ms
			) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)
			RETURNING *`,
			[
				id,
				queueName,
				branch,
				tenantId,
				payloadJson,
				maxAttempts,
				backoffMs,
				runAtMs,
				opts.idempotencyKey ?? null,
				nowMs,
				nowMs,
			],
		);

		const row = res.rows[0];
		if (!row) {
			throw new Error(`Failed to enqueue job '${id}'`);
		}
		return rowToJob<TPayload>(row);
	}

	async claimNext(
		queueName: string,
		workerId: string,
		nowMs = Date.now(),
	): Promise<QueueJob | null> {
		return this.sql.transaction(async (tx) => {
			const res = await tx.query<RawJobRow>(
				`UPDATE _cakebase_jobs
				 SET status = 'active',
				     attempts = attempts + 1,
				     locked_by = ?,
				     locked_at_ms = ?,
				     updated_at_ms = ?
				 WHERE id = (
				   SELECT id FROM _cakebase_jobs
				   WHERE queue_name = ?
				     AND status = 'pending'
				     AND run_at_ms <= ?
				   ORDER BY run_at_ms ASC, created_at_ms ASC
				   LIMIT 1
				   FOR UPDATE SKIP LOCKED
				 )
				 RETURNING *`,
				[workerId, nowMs, nowMs, queueName, nowMs],
			);
			return res.rows[0] ? rowToJob(res.rows[0]) : null;
		});
	}

	async complete(jobId: string, nowMs = Date.now()): Promise<void> {
		await this.sql.execute(
			`UPDATE _cakebase_jobs
			 SET status = 'completed',
			     locked_by = NULL,
			     locked_at_ms = NULL,
			     updated_at_ms = ?
			 WHERE id = ?`,
			[nowMs, jobId],
		);
	}

	async fail(jobId: string, errorMessage: string, nowMs = Date.now()): Promise<QueueJob | null> {
		return this.sql.transaction(async (tx) => {
			const found = await tx.query<RawJobRow>(
				`SELECT * FROM _cakebase_jobs WHERE id = ? FOR UPDATE`,
				[jobId],
			);
			const existing = found.rows[0];
			if (!existing) return null;

			const shouldDlq = Number(existing.attempts) >= Number(existing.max_attempts);
			const nextStatus: JobStatus = shouldDlq ? "dlq" : "pending";
			const nextRunAt = shouldDlq
				? Number(existing.run_at_ms)
				: nowMs + computeBackoffMs(Number(existing.backoff_ms), Number(existing.attempts));

			const res = await tx.query<RawJobRow>(
				`UPDATE _cakebase_jobs
				 SET status = ?,
				     run_at_ms = ?,
				     locked_by = NULL,
				     locked_at_ms = NULL,
				     last_error = ?,
				     updated_at_ms = ?
				 WHERE id = ?
				 RETURNING *`,
				[nextStatus, nextRunAt, errorMessage, nowMs, jobId],
			);
			return res.rows[0] ? rowToJob(res.rows[0]) : null;
		});
	}

	async getJob(jobId: string): Promise<QueueJob | null> {
		const res = await this.sql.query<RawJobRow>(`SELECT * FROM _cakebase_jobs WHERE id = ?`, [
			jobId,
		]);
		return res.rows[0] ? rowToJob(res.rows[0]) : null;
	}

	async listDlq(branch?: string): Promise<QueueJob[]> {
		const res = branch
			? await this.sql.query<RawJobRow>(
					`SELECT * FROM _cakebase_jobs WHERE status = 'dlq' AND branch = ? ORDER BY updated_at_ms DESC`,
					[branch],
				)
			: await this.sql.query<RawJobRow>(
					`SELECT * FROM _cakebase_jobs WHERE status = 'dlq' ORDER BY updated_at_ms DESC`,
				);
		return res.rows.map((row) => rowToJob(row));
	}

	async replayDlqJob(jobId: string, nowMs = Date.now()): Promise<QueueJob | null> {
		const res = await this.sql.query<RawJobRow>(
			`UPDATE _cakebase_jobs
			 SET status = 'pending',
			     attempts = 0,
			     run_at_ms = ?,
			     locked_by = NULL,
			     locked_at_ms = NULL,
			     last_error = NULL,
			     updated_at_ms = ?
			 WHERE id = ? AND status = 'dlq'
			 RETURNING *`,
			[nowMs, nowMs, jobId],
		);
		return res.rows[0] ? rowToJob(res.rows[0]) : null;
	}

	async stats(branch?: string): Promise<QueueStats> {
		const res = branch
			? await this.sql.query<{ status: JobStatus; cnt: number }>(
					`SELECT status, COUNT(*) as cnt FROM _cakebase_jobs WHERE branch = ? GROUP BY status`,
					[branch],
				)
			: await this.sql.query<{ status: JobStatus; cnt: number }>(
					`SELECT status, COUNT(*) as cnt FROM _cakebase_jobs GROUP BY status`,
				);

		const out = emptyStats();
		for (const row of res.rows) {
			const count = Number(row.cnt);
			out[row.status] = count;
			out.total += count;
		}
		return out;
	}

	async acquireLease(
		name: string,
		ownerId: string,
		ttlMs: number,
		nowMs = Date.now(),
	): Promise<boolean> {
		const expiresAtMs = nowMs + ttlMs;
		const res = await this.sql.query<{ name: string }>(
			`INSERT INTO _cakebase_cron_leases (name, owner_id, expires_at_ms, updated_at_ms)
			 VALUES (?, ?, ?, ?)
			 ON CONFLICT(name) DO UPDATE SET
			   owner_id = EXCLUDED.owner_id,
			   expires_at_ms = EXCLUDED.expires_at_ms,
			   updated_at_ms = EXCLUDED.updated_at_ms
			 WHERE _cakebase_cron_leases.expires_at_ms <= ?
			    OR _cakebase_cron_leases.owner_id = EXCLUDED.owner_id
			 RETURNING name`,
			[name, ownerId, expiresAtMs, nowMs, nowMs],
		);
		return res.rows.length > 0;
	}

	async releaseLease(name: string, ownerId: string): Promise<void> {
		await this.sql.execute(`DELETE FROM _cakebase_cron_leases WHERE name = ? AND owner_id = ?`, [
			name,
			ownerId,
		]);
	}
}

export interface RedisQueueBackendOptions {
	url?: string;
	client?: Bun.RedisClient;
	prefix?: string;
}

export class RedisQueueBackend implements QueueBackend {
	private readonly client: Bun.RedisClient;
	private readonly ownsClient: boolean;
	private readonly prefix: string;

	constructor(opts: RedisQueueBackendOptions = {}) {
		if (opts.client) {
			this.client = opts.client;
			this.ownsClient = false;
		} else {
			this.client = new Bun.RedisClient(opts.url);
			this.ownsClient = true;
		}
		this.prefix = opts.prefix ?? "cb:queue";
	}

	private jobKey(id: string): string {
		return `${this.prefix}:job:${id}`;
	}

	private readyKey(queueName: string): string {
		return `${this.prefix}:q:${queueName}:ready`;
	}

	private delayedKey(queueName: string): string {
		return `${this.prefix}:q:${queueName}:delayed`;
	}

	private dlqKey(): string {
		return `${this.prefix}:dlq`;
	}

	private allJobsKey(): string {
		return `${this.prefix}:jobs`;
	}

	private idemKey(key: string): string {
		return `${this.prefix}:idem:${key}`;
	}

	private leaseKey(name: string): string {
		return `${this.prefix}:lease:${name}`;
	}

	private parseJobHash(data: Record<string, string> | null): QueueJob | null {
		if (!data || !data.id) return null;
		return {
			id: data.id,
			queueName: data.queueName,
			branch: data.branch,
			tenantId: data.tenantId,
			payload: JSON.parse(data.payloadJson ?? "null"),
			status: data.status as JobStatus,
			attempts: Number(data.attempts ?? 0),
			maxAttempts: Number(data.maxAttempts ?? 3),
			backoffMs: Number(data.backoffMs ?? 250),
			runAtMs: Number(data.runAtMs ?? 0),
			lockedBy: data.lockedBy || null,
			lockedAtMs: data.lockedAtMs ? Number(data.lockedAtMs) : null,
			lastError: data.lastError || null,
			idempotencyKey: data.idempotencyKey || null,
			createdAtMs: Number(data.createdAtMs ?? 0),
			updatedAtMs: Number(data.updatedAtMs ?? 0),
		};
	}

	private async saveJob(job: QueueJob): Promise<void> {
		await this.client.send("HSET", [
			this.jobKey(job.id),
			"id",
			job.id,
			"queueName",
			job.queueName,
			"branch",
			job.branch,
			"tenantId",
			job.tenantId,
			"payloadJson",
			JSON.stringify(job.payload ?? null),
			"status",
			job.status,
			"attempts",
			String(job.attempts),
			"maxAttempts",
			String(job.maxAttempts),
			"backoffMs",
			String(job.backoffMs),
			"runAtMs",
			String(job.runAtMs),
			"lockedBy",
			job.lockedBy ?? "",
			"lockedAtMs",
			job.lockedAtMs !== null ? String(job.lockedAtMs) : "",
			"lastError",
			job.lastError ?? "",
			"idempotencyKey",
			job.idempotencyKey ?? "",
			"createdAtMs",
			String(job.createdAtMs),
			"updatedAtMs",
			String(job.updatedAtMs),
		]);
		await this.client.send("SADD", [this.allJobsKey(), job.id]);
	}

	async init(): Promise<void> {
		if (!this.client.connected) {
			await this.client.connect();
		}
	}

	async enqueue<TPayload = unknown>(
		queueName: string,
		payload: TPayload,
		opts: EnqueueOptions = {},
		nowMs = Date.now(),
	): Promise<QueueJob<TPayload>> {
		if (opts.idempotencyKey) {
			const existingId = await this.client.get(this.idemKey(opts.idempotencyKey));
			if (existingId) {
				const existingJob = await this.getJob(existingId);
				if (existingJob) {
					return existingJob as QueueJob<TPayload>;
				}
			}
		}

		const id = opts.id ?? crypto.randomUUID();
		const delayMs = Math.max(0, opts.delayMs ?? 0);
		const job: QueueJob<TPayload> = {
			id,
			queueName,
			branch: opts.branch ?? "main",
			tenantId: opts.tenantId ?? "default",
			payload,
			status: "pending",
			attempts: 0,
			maxAttempts: opts.maxAttempts ?? 3,
			backoffMs: opts.backoffMs ?? 250,
			runAtMs: nowMs + delayMs,
			lockedBy: null,
			lockedAtMs: null,
			lastError: null,
			idempotencyKey: opts.idempotencyKey ?? null,
			createdAtMs: nowMs,
			updatedAtMs: nowMs,
		};

		await this.saveJob(job);
		if (opts.idempotencyKey) {
			await this.client.set(this.idemKey(opts.idempotencyKey), id);
		}

		if (delayMs > 0) {
			await this.client.send("ZADD", [this.delayedKey(queueName), String(job.runAtMs), id]);
		} else {
			await this.client.send("RPUSH", [this.readyKey(queueName), id]);
		}

		return job;
	}

	private async promoteDelayed(queueName: string, nowMs: number): Promise<void> {
		const due = (await this.client.send("ZRANGEBYSCORE", [
			this.delayedKey(queueName),
			"-inf",
			String(nowMs),
		])) as string[] | null;

		if (!due || due.length === 0) return;

		for (const id of due) {
			const removed = Number(await this.client.send("ZREM", [this.delayedKey(queueName), id]));
			if (removed > 0) {
				await this.client.send("RPUSH", [this.readyKey(queueName), id]);
			}
		}
	}

	async claimNext(
		queueName: string,
		workerId: string,
		nowMs = Date.now(),
	): Promise<QueueJob | null> {
		await this.promoteDelayed(queueName, nowMs);
		const id = (await this.client.send("LPOP", [this.readyKey(queueName)])) as string | null;
		if (!id) return null;

		const job = await this.getJob(id);
		if (!job) return null;

		job.status = "active";
		job.attempts += 1;
		job.lockedBy = workerId;
		job.lockedAtMs = nowMs;
		job.updatedAtMs = nowMs;
		await this.saveJob(job);
		return job;
	}

	async complete(jobId: string, nowMs = Date.now()): Promise<void> {
		const job = await this.getJob(jobId);
		if (!job) return;
		job.status = "completed";
		job.lockedBy = null;
		job.lockedAtMs = null;
		job.updatedAtMs = nowMs;
		await this.saveJob(job);
	}

	async fail(jobId: string, errorMessage: string, nowMs = Date.now()): Promise<QueueJob | null> {
		const job = await this.getJob(jobId);
		if (!job) return null;

		const shouldDlq = job.attempts >= job.maxAttempts;
		job.lockedBy = null;
		job.lockedAtMs = null;
		job.lastError = errorMessage;
		job.updatedAtMs = nowMs;

		if (shouldDlq) {
			job.status = "dlq";
			await this.saveJob(job);
			await this.client.send("RPUSH", [this.dlqKey(), job.id]);
		} else {
			job.status = "pending";
			const delayMs = computeBackoffMs(job.backoffMs, job.attempts);
			job.runAtMs = nowMs + delayMs;
			await this.saveJob(job);
			if (delayMs > 0) {
				await this.client.send("ZADD", [
					this.delayedKey(job.queueName),
					String(job.runAtMs),
					job.id,
				]);
			} else {
				await this.client.send("RPUSH", [this.readyKey(job.queueName), job.id]);
			}
		}

		return job;
	}

	async getJob(jobId: string): Promise<QueueJob | null> {
		const raw = (await this.client.send("HGETALL", [this.jobKey(jobId)])) as
			Record<string, string> | string[] | null;
		if (!raw) return null;
		if (Array.isArray(raw)) {
			if (raw.length === 0) return null;
			const obj: Record<string, string> = {};
			for (let i = 0; i < raw.length; i += 2) {
				obj[raw[i]] = raw[i + 1];
			}
			return this.parseJobHash(obj);
		}
		return this.parseJobHash(raw);
	}

	async listDlq(branch?: string): Promise<QueueJob[]> {
		const ids = (await this.client.send("LRANGE", [this.dlqKey(), "0", "-1"])) as string[] | null;
		if (!ids || ids.length === 0) return [];

		const out: QueueJob[] = [];
		for (const id of ids) {
			const job = await this.getJob(id);
			if (!job || job.status !== "dlq") continue;
			if (branch && job.branch !== branch) continue;
			out.push(job);
		}
		return out;
	}

	async replayDlqJob(jobId: string, nowMs = Date.now()): Promise<QueueJob | null> {
		const job = await this.getJob(jobId);
		if (!job || job.status !== "dlq") return null;

		job.status = "pending";
		job.attempts = 0;
		job.runAtMs = nowMs;
		job.lockedBy = null;
		job.lockedAtMs = null;
		job.lastError = null;
		job.updatedAtMs = nowMs;
		await this.saveJob(job);
		await this.client.send("LREM", [this.dlqKey(), "0", job.id]);
		await this.client.send("RPUSH", [this.readyKey(job.queueName), job.id]);
		return job;
	}

	async stats(branch?: string): Promise<QueueStats> {
		const ids = (await this.client.send("SMEMBERS", [this.allJobsKey()])) as string[] | null;
		const out = emptyStats();
		if (!ids || ids.length === 0) return out;

		for (const id of ids) {
			const job = await this.getJob(id);
			if (!job) continue;
			if (branch && job.branch !== branch) continue;
			out[job.status] += 1;
			out.total += 1;
		}
		return out;
	}

	async acquireLease(
		name: string,
		ownerId: string,
		ttlMs: number,
		_nowMs = Date.now(),
	): Promise<boolean> {
		const result = await this.client.send("SET", [
			this.leaseKey(name),
			ownerId,
			"NX",
			"PX",
			String(Math.max(1, ttlMs)),
		]);
		return result === "OK";
	}

	async releaseLease(name: string, ownerId: string): Promise<void> {
		const lua = `
			if redis.call("get", KEYS[1]) == ARGV[1] then
				return redis.call("del", KEYS[1])
			else
				return 0
			end
		`;
		await this.client.send("EVAL", [lua, "1", this.leaseKey(name), ownerId]);
	}

	async close(): Promise<void> {
		if (this.ownsClient) {
			this.client.close();
		}
	}
}
