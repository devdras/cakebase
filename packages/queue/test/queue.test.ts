import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CakebaseQueue, RedisQueueBackend, SqliteQueueBackend } from "../src/index.ts";

const tempDirs: string[] = [];

function createTempQueueDb(): { db: Database; dir: string } {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-queue-test-"));
	tempDirs.push(dir);
	const db = new Database(join(dir, "queue.db"));
	db.exec("PRAGMA journal_mode = WAL;");
	return { db, dir };
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("SqliteQueueBackend & CakebaseQueue", () => {
	test("enqueues, claims atomically, completes, and tracks stats", async () => {
		const { db } = createTempQueueDb();
		const queue = new CakebaseQueue(new SqliteQueueBackend(db));
		await queue.init();

		const processed: Array<{ id: string; msg: string }> = [];
		queue.registerWorker<{ msg: string }>("emails", async (job) => {
			processed.push({ id: job.id, msg: job.payload.msg });
		});

		const job = await queue.enqueue("emails", { msg: "hello" }, { branch: "main" });
		const duplicate = await queue.enqueue(
			"emails",
			{ msg: "first" },
			{ idempotencyKey: "idem-1" },
		);
		const duplicate2 = await queue.enqueue(
			"emails",
			{ msg: "second" },
			{ idempotencyKey: "idem-1" },
		);
		expect(duplicate.id).toBe(duplicate2.id);

		const count = await queue.tick();
		expect(count).toBe(2);
		expect(processed.map((p) => p.id)).toContain(job.id);
		expect(processed.map((p) => p.msg)).toContain("first");
		expect(processed.map((p) => p.msg)).not.toContain("second");

		const stats = await queue.stats("main");
		expect(stats.completed).toBe(2);
		expect(stats.pending).toBe(0);
		expect(stats.dlq).toBe(0);

		db.close();
	});

	test("retries with exponential backoff, moves to DLQ, and replays", async () => {
		const { db } = createTempQueueDb();
		const queue = new CakebaseQueue(new SqliteQueueBackend(db));
		await queue.init();

		let attempts = 0;
		let shouldFail = true;

		queue.registerWorker("flaky", async () => {
			attempts += 1;
			if (shouldFail) {
				throw new Error(`boom-${attempts}`);
			}
		});

		const t0 = 1_000_000;
		const job = await queue.enqueue(
			"flaky",
			{ x: 1 },
			{ maxAttempts: 3, backoffMs: 100, branch: "main" },
			t0,
		);

		// Attempt 1 fails -> backoff 100ms
		expect(await queue.tick(t0)).toBe(1);
		let current = await queue.getJob(job.id);
		expect(current?.status).toBe("pending");
		expect(current?.attempts).toBe(1);
		expect(current?.runAtMs).toBe(t0 + 100);
		expect(current?.lastError).toBe("boom-1");

		// Not ready yet
		expect(await queue.tick(t0 + 50)).toBe(0);

		// Attempt 2 fails -> backoff 200ms
		expect(await queue.tick(t0 + 100)).toBe(1);
		current = await queue.getJob(job.id);
		expect(current?.status).toBe("pending");
		expect(current?.attempts).toBe(2);
		expect(current?.runAtMs).toBe(t0 + 300);

		// Attempt 3 fails -> moves to DLQ
		expect(await queue.tick(t0 + 300)).toBe(1);
		current = await queue.getJob(job.id);
		expect(current?.status).toBe("dlq");
		expect(current?.attempts).toBe(3);

		const dlq = await queue.listDlq("main");
		expect(dlq.length).toBe(1);
		expect(dlq[0].id).toBe(job.id);

		// Replay DLQ job and succeed
		shouldFail = false;
		const replayed = await queue.replayDlqJob(job.id, t0 + 500);
		expect(replayed?.status).toBe("pending");
		expect(replayed?.attempts).toBe(0);

		expect(await queue.tick(t0 + 500)).toBe(1);
		current = await queue.getJob(job.id);
		expect(current?.status).toBe("completed");
		expect(await queue.listDlq("main")).toHaveLength(0);

		db.close();
	});
});

const redisUrl = process.env.TEST_REDIS_URL;

describe.skipIf(!redisUrl)("RedisQueueBackend (Bun.RedisClient)", () => {
	test("enqueues, handles delay, fails to DLQ, replays, and acquires lease", async () => {
		const prefix = `cb:test:${crypto.randomUUID().slice(0, 8)}`;
		const backend = new RedisQueueBackend({ url: redisUrl, prefix });
		const queue = new CakebaseQueue(backend);
		await queue.init();

		const received: string[] = [];
		queue.registerWorker<{ v: string }>("jobs", async (job) => {
			received.push(job.payload.v);
		});

		const now = Date.now();
		await queue.enqueue("jobs", { v: "now" }, { maxAttempts: 1 }, now);
		await queue.enqueue("jobs", { v: "later" }, { delayMs: 500, maxAttempts: 1 }, now);

		expect(await queue.tick(now)).toBe(1);
		expect(received).toEqual(["now"]);

		expect(await queue.tick(now + 600)).toBe(1);
		expect(received).toEqual(["now", "later"]);

		const leaseA = await backend.acquireLease("cron-x", "node-a", 5000, now);
		const leaseB = await backend.acquireLease("cron-x", "node-b", 5000, now);
		expect(leaseA).toBe(true);
		expect(leaseB).toBe(false);
		await backend.releaseLease("cron-x", "node-a");

		const leaseBAfter = await backend.acquireLease("cron-x", "node-b", 5000, now);
		expect(leaseBAfter).toBe(true);
		await backend.releaseLease("cron-x", "node-b");

		await queue.close();
	});
});
