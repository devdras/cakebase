import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CakebaseQueue, SqliteQueueBackend, WorkflowEngine } from "../src/index.ts";

const tempDirs: string[] = [];

function createTempEnv() {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-wf-test-"));
	tempDirs.push(dir);
	const db = new Database(join(dir, "queue.db"));
	db.exec("PRAGMA journal_mode = WAL;");
	const queue = new CakebaseQueue(new SqliteQueueBackend(db));
	const engine = new WorkflowEngine({ queue, db });
	return { db, queue, engine };
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("WorkflowEngine durable execution", () => {
	test("E2E sleep: suspends worker, resumes after delay, memoizes prior step.run (s1Count === 1)", async () => {
		const { db, queue, engine } = createTempEnv();
		await queue.init();
		await engine.init();

		let s1Count = 0;
		let s2Count = 0;

		engine.register<{ orderId: string }, { total: number; status: string }>({
			name: "order-sleep-flow",
			async run(ctx, step) {
				const s1 = await step.run("s1", async () => {
					s1Count += 1;
					return { orderId: ctx.input.orderId, total: 42 };
				});

				await step.sleep("wait", 80);

				const s2 = await step.run("s2", async () => {
					s2Count += 1;
					return { total: s1.total * 2, status: "done" };
				});

				return s2;
			},
		});

		const run = await engine.trigger("order-sleep-flow", { orderId: "ord-1" });
		// First tick runs s1, hits sleep(80), suspends and frees worker immediately
		await queue.tick();

		expect(s1Count).toBe(1);
		expect(s2Count).toBe(0);

		const midRun = await engine.getRun(run.id);
		expect(midRun?.status).toBe("sleeping");

		// Wait past sleep duration
		await Bun.sleep(100);

		// Resume via queue.tick()
		await queue.tick();

		expect(s1Count).toBe(1);
		expect(s2Count).toBe(1);

		const finalRun = await engine.getRun(run.id);
		expect(finalRun?.status).toBe("completed");
		expect(finalRun?.output).toEqual({ total: 84, status: "done" });

		const steps = await engine.listSteps(run.id);
		expect(steps.map((s) => `${s.stepId}:${s.status}`)).toEqual([
			"s1:completed",
			"wait:completed",
			"s2:completed",
		]);

		db.close();
	});

	test("E2E waitForEvent: suspends until sendEvent resumes with exact payload and prior step runs once", async () => {
		const { db, queue, engine } = createTempEnv();
		await queue.init();
		await engine.init();

		let s1Count = 0;

		engine.register<{ orderId: string }, { prepared: boolean; approvedBy: string | null }>({
			name: "order-approval-flow",
			async run(ctx, step) {
				const prep = await step.run("prepare", async () => {
					s1Count += 1;
					return { prepared: true, orderId: ctx.input.orderId };
				});

				const approval = await step.waitForEvent<{ approvedBy: string; orderId: string }>(
					"approval",
					{
						event: "order/approved",
						timeoutMs: 5000,
						match: { orderId: ctx.input.orderId },
					},
				);

				return {
					prepared: prep.prepared,
					approvedBy: approval?.approvedBy ?? null,
				};
			},
		});

		const run = await engine.trigger(
			"order-approval-flow",
			{ orderId: "ord-99" },
			{ branch: "main", tenantId: "t1" },
		);
		await queue.tick();

		expect(s1Count).toBe(1);
		expect((await engine.getRun(run.id))?.status).toBe("waiting");

		// Non-matching event should NOT wake the workflow
		const miss = await engine.sendEvent(
			"order/approved",
			{ orderId: "ord-OTHER", approvedBy: "wrong" },
			{ branch: "main", tenantId: "t1" },
		);
		expect(miss.matchedRuns).toEqual([]);
		expect((await engine.getRun(run.id))?.status).toBe("waiting");

		// Matching event wakes the workflow
		const hit = await engine.sendEvent(
			"order/approved",
			{ orderId: "ord-99", approvedBy: "alice" },
			{ branch: "main", tenantId: "t1" },
		);
		expect(hit.matchedRuns).toEqual([run.id]);

		await queue.tick();

		expect(s1Count).toBe(1);
		const finalRun = await engine.getRun(run.id);
		expect(finalRun?.status).toBe("completed");
		expect(finalRun?.output).toEqual({
			prepared: true,
			approvedBy: "alice",
		});

		db.close();
	});

	test("waitForEvent returns null after timeout expires", async () => {
		const { db, queue, engine } = createTempEnv();
		await queue.init();
		await engine.init();

		engine.register({
			name: "timeout-flow",
			async run(_ctx, step) {
				const ev = await step.waitForEvent("wait", {
					event: "never/arrives",
					timeoutMs: 60,
				});
				return { timedOut: ev === null };
			},
		});

		const run = await engine.trigger("timeout-flow", {});
		await queue.tick();
		expect((await engine.getRun(run.id))?.status).toBe("waiting");

		await Bun.sleep(80);
		await queue.tick();

		const finalRun = await engine.getRun(run.id);
		expect(finalRun?.status).toBe("completed");
		expect(finalRun?.output).toEqual({ timedOut: true });

		db.close();
	});
});
