import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	CakebaseQueue,
	CronScheduler,
	SqliteQueueBackend,
	matchesCron,
} from "../src/index.ts";

const tempDirs: string[] = [];

function createTempQueueDb(): Database {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-cron-test-"));
	tempDirs.push(dir);
	const db = new Database(join(dir, "queue.db"));
	db.exec("PRAGMA journal_mode = WAL;");
	return db;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("matchesCron", () => {
	test("matches wildcards, steps, ranges, and lists in UTC", () => {
		const d = new Date("2026-06-15T14:30:00Z"); // Monday (1), June (6), 15th
		expect(matchesCron("* * * * *", d)).toBe(true);
		expect(matchesCron("30 14 * * *", d)).toBe(true);
		expect(matchesCron("*/15 9-17 15 6 1", d)).toBe(true);
		expect(matchesCron("0,30 14 * * 1-5", d)).toBe(true);
		expect(matchesCron("15 14 * * *", d)).toBe(false);
		expect(matchesCron("30 14 * * 0", d)).toBe(false);
	});

	test("throws on invalid field count", () => {
		expect(() => matchesCron("* * *", new Date())).toThrow();
	});
});

describe("CronScheduler", () => {
	test("enforces distributed lease exclusion across instances", async () => {
		const db = createTempQueueDb();
		const queue = new CakebaseQueue(new SqliteQueueBackend(db));
		await queue.init();

		const schedulerA = new CronScheduler(queue, { ownerId: "node-a" });
		const schedulerB = new CronScheduler(queue, { ownerId: "node-b" });

		let runs = 0;
		const schedule = {
			name: "cleanup",
			expression: "0 * * * *",
			queueName: "maintenance",
			handler: async () => {
				runs += 1;
			},
		};

		schedulerA.register(schedule);
		schedulerB.register(schedule);

		const now = new Date("2026-06-15T10:00:05Z");
		const triggeredA = await schedulerA.tick(now, "main");
		const triggeredB = await schedulerB.tick(now, "main");

		expect(triggeredA).toEqual(["cleanup"]);
		expect(triggeredB).toEqual([]);
		expect(runs).toBe(1);

		// Next hour triggers again
		const nextHour = new Date("2026-06-15T11:00:05Z");
		expect(await schedulerB.tick(nextHour, "main")).toEqual(["cleanup"]);
		expect(runs).toBe(2);

		db.close();
	});

	test("disables recurring cron on non-main branches by default (Leak-Proof Branch Rule)", async () => {
		const db = createTempQueueDb();
		const queue = new CakebaseQueue(new SqliteQueueBackend(db));
		await queue.init();

		const scheduler = new CronScheduler(queue);
		const calls: string[] = [];

		scheduler.register({
			name: "billing-sweep",
			expression: "* * * * *",
			queueName: "billing",
			handler: async ({ branch }) => {
				calls.push(`default:${branch}`);
			},
		});

		scheduler.register({
			name: "branch-safe-check",
			expression: "* * * * *",
			queueName: "checks",
			allowBranchCron: true,
			handler: async ({ branch }) => {
				calls.push(`allowed:${branch}`);
			},
		});

		const now = new Date("2026-06-15T10:05:00Z");

		// On a feature branch, only allowBranchCron: true executes
		const featTriggered = await scheduler.tick(now, "feat/checkout-v2");
		expect(featTriggered).toEqual(["branch-safe-check"]);
		expect(calls).toEqual(["allowed:feat/checkout-v2"]);

		// On main, both execute
		const mainTriggered = await scheduler.tick(now, "main");
		expect(mainTriggered).toEqual(["billing-sweep", "branch-safe-check"]);
		expect(calls).toEqual([
			"allowed:feat/checkout-v2",
			"default:main",
			"allowed:main",
		]);

		db.close();
	});
});
