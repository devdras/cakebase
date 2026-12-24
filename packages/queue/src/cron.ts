import type { CakebaseQueue } from "./queue.ts";
import type { CronSchedule } from "./types.ts";

function matchesCronField(field: string, value: number, min: number, max: number): boolean {
	const trimmed = field.trim();
	if (trimmed === "*") return true;

	const parts = trimmed.split(",");
	for (const part of parts) {
		const token = part.trim();
		if (!token) continue;

		if (token.startsWith("*/")) {
			const step = Number.parseInt(token.slice(2), 10);
			if (Number.isInteger(step) && step > 0 && (value - min) % step === 0) {
				return true;
			}
			continue;
		}

		const [rangePart, stepPart] = token.split("/");
		const step = stepPart ? Number.parseInt(stepPart, 10) : 1;
		if (!Number.isInteger(step) || step <= 0) continue;

		if (rangePart.includes("-")) {
			const [startRaw, endRaw] = rangePart.split("-");
			const start = Number.parseInt(startRaw, 10);
			const end = Number.parseInt(endRaw, 10);
			if (
				Number.isInteger(start) &&
				Number.isInteger(end) &&
				start >= min &&
				end <= max &&
				value >= start &&
				value <= end &&
				(value - start) % step === 0
			) {
				return true;
			}
			continue;
		}

		if (rangePart === "*") {
			if ((value - min) % step === 0) return true;
			continue;
		}

		const exact = Number.parseInt(rangePart, 10);
		if (Number.isInteger(exact) && exact === value) {
			return true;
		}
	}

	return false;
}

/**
 * Simple 5-field cron expression matcher: `minute hour dayOfMonth month dayOfWeek`.
 * Evaluates in UTC to stay deterministic across environments.
 */
export function matchesCron(expr: string, date: Date): boolean {
	const fields = expr.trim().split(/\s+/);
	if (fields.length !== 5) {
		throw new Error(`Invalid 5-field cron expression: '${expr}'`);
	}

	const [minF, hourF, domF, monthF, dowF] = fields;
	const minute = date.getUTCMinutes();
	const hour = date.getUTCHours();
	const dayOfMonth = date.getUTCDate();
	const month = date.getUTCMonth() + 1;
	const dayOfWeek = date.getUTCDay();

	return (
		matchesCronField(minF, minute, 0, 59) &&
		matchesCronField(hourF, hour, 0, 23) &&
		matchesCronField(domF, dayOfMonth, 1, 31) &&
		matchesCronField(monthF, month, 1, 12) &&
		matchesCronField(dowF, dayOfWeek, 0, 6)
	);
}

export interface CronSchedulerOptions {
	ownerId?: string;
	defaultBranch?: string;
}

export class CronScheduler {
	private readonly queue: CakebaseQueue;
	private readonly ownerId: string;
	private readonly defaultBranch: string;
	private readonly schedules = new Map<string, CronSchedule>();
	private timer: ReturnType<typeof setInterval> | null = null;
	private ticking = false;

	constructor(queue: CakebaseQueue, opts: CronSchedulerOptions = {}) {
		this.queue = queue;
		this.ownerId = opts.ownerId ?? `cron-${crypto.randomUUID().slice(0, 8)}`;
		this.defaultBranch = opts.defaultBranch ?? "main";
	}

	register(schedule: CronSchedule): this {
		this.schedules.set(schedule.name, schedule);
		return this;
	}

	listSchedules(): CronSchedule[] {
		return [...this.schedules.values()];
	}

	/**
	 * Evaluates all registered schedules against `now`.
	 * Leak-Proof Branch Rule: non-`main` branches are skipped unless `schedule.allowBranchCron === true`.
	 * Returns names of schedules that acquired the lease and triggered.
	 */
	async tick(now = new Date(), branch?: string): Promise<string[]> {
		const backend = this.queue.getBackend();
		const nowMs = now.getTime();
		const minuteBucket = Math.floor(nowMs / 60_000);
		const triggered: string[] = [];

		for (const schedule of this.schedules.values()) {
			const effectiveBranch = branch ?? schedule.branch ?? this.defaultBranch;

			// Leak-Proof Branch Rule: recurring cron disabled on non-main branches by default
			if (effectiveBranch !== "main" && schedule.allowBranchCron !== true) {
				continue;
			}

			if (!matchesCron(schedule.expression, now)) {
				continue;
			}

			const leaseKey = `cron:${schedule.name}:${effectiveBranch}:${minuteBucket}`;
			const ttlMs = schedule.leaseTtlMs ?? 60_000;
			const acquired = await backend.acquireLease(leaseKey, this.ownerId, ttlMs, nowMs);
			if (!acquired) {
				continue;
			}

			if (schedule.handler) {
				await schedule.handler({ schedule, branch: effectiveBranch, triggeredAt: now });
			} else {
				await this.queue.enqueue(
					schedule.queueName,
					schedule.payload ?? { schedule: schedule.name, triggeredAt: now.toISOString() },
					{
						branch: effectiveBranch,
						tenantId: schedule.tenantId ?? "default",
						idempotencyKey: leaseKey,
					},
					nowMs,
				);
			}

			triggered.push(schedule.name);
		}

		return triggered;
	}

	start(intervalMs = 30_000): void {
		if (this.timer) return;
		this.timer = setInterval(() => {
			if (this.ticking) return;
			this.ticking = true;
			void this.tick(new Date()).finally(() => {
				this.ticking = false;
			});
		}, intervalMs);
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}
}
