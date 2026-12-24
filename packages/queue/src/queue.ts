import type {
	EnqueueOptions,
	QueueBackend,
	QueueJob,
	QueueStats,
	QueueWorkerHandler,
	QueueWorkerOptions,
} from "./types.ts";

interface RegisteredWorker {
	queueName: string;
	handler: QueueWorkerHandler<unknown>;
	concurrency: number;
}

export class CakebaseQueue {
	private readonly backend: QueueBackend;
	private readonly workerId: string;
	private readonly workers = new Map<string, RegisteredWorker>();
	private timer: ReturnType<typeof setInterval> | null = null;
	private ticking = false;

	constructor(backend: QueueBackend, opts: { workerId?: string } = {}) {
		this.backend = backend;
		this.workerId = opts.workerId ?? `worker-${crypto.randomUUID().slice(0, 8)}`;
	}

	getBackend(): QueueBackend {
		return this.backend;
	}

	async init(): Promise<void> {
		await this.backend.init();
	}

	async enqueue<TPayload = unknown>(
		queueName: string,
		payload: TPayload,
		opts?: EnqueueOptions,
		nowMs?: number,
	): Promise<QueueJob<TPayload>> {
		return this.backend.enqueue<TPayload>(queueName, payload, opts, nowMs);
	}

	registerWorker<TPayload = unknown>(
		queueName: string,
		handler: QueueWorkerHandler<TPayload>,
		opts: QueueWorkerOptions = {},
	): this {
		this.workers.set(queueName, {
			queueName,
			handler: handler as QueueWorkerHandler<unknown>,
			concurrency: Math.max(1, opts.concurrency ?? 1),
		});
		return this;
	}

	/**
	 * Claims and processes ready jobs across all registered workers deterministically.
	 * Returns the number of jobs processed during this tick.
	 */
	async tick(nowMs = Date.now(), maxJobs = 100): Promise<number> {
		let processed = 0;

		for (const worker of this.workers.values()) {
			while (processed < maxJobs) {
				const job = await this.backend.claimNext(worker.queueName, this.workerId, nowMs);
				if (!job) break;

				processed += 1;
				try {
					await worker.handler(job, {
						workerId: this.workerId,
						attempt: job.attempts,
					});
					await this.backend.complete(job.id, nowMs);
				} catch (err) {
					const message = err instanceof Error ? err.message : String(err);
					await this.backend.fail(job.id, message, nowMs);
				}
			}
		}

		return processed;
	}

	start(pollMs = 100): void {
		if (this.timer) return;
		this.timer = setInterval(() => {
			if (this.ticking) return;
			this.ticking = true;
			void this.tick().finally(() => {
				this.ticking = false;
			});
		}, pollMs);
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	async listDlq(branch?: string): Promise<QueueJob[]> {
		return this.backend.listDlq(branch);
	}

	async replayDlqJob(jobId: string, nowMs?: number): Promise<QueueJob | null> {
		return this.backend.replayDlqJob(jobId, nowMs);
	}

	async getJob(jobId: string): Promise<QueueJob | null> {
		return this.backend.getJob(jobId);
	}

	async stats(branch?: string): Promise<QueueStats> {
		return this.backend.stats(branch);
	}

	async close(): Promise<void> {
		this.stop();
		await this.backend.close?.();
	}
}
