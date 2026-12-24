import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BranchManager } from "@cakebase/db";
import {
	AiGateway,
	BudgetExceededError,
	PromptStore,
	renderPrompt,
} from "../src/index.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-ai-gw-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("PromptStore & AiGateway", () => {
	test("versioned prompts with branch override fallback to main", async () => {
		const dir = createTempDir();
		const bm = new BranchManager({ dataDir: dir, dialect: "sqlite" });
		await bm.initMain();
		const conn = await bm.getConnection("main");
		const store = new PromptStore();

		const v1 = await store.savePrompt(conn, {
			name: "welcome",
			branch: "main",
			template: "Hello {{name}} from main v1",
			modelHint: "gpt-4o-mini",
		});
		const v2 = await store.savePrompt(conn, {
			name: "welcome",
			branch: "main",
			template: "Hello {{name}} from main v2",
		});

		expect(v1.version).toBe(1);
		expect(v2.version).toBe(2);
		expect(v1.variables).toEqual(["name"]);

		// Missing branch falls back to latest main
		const fallback = await store.getPrompt(conn, {
			name: "welcome",
			branch: "feat-x",
		});
		expect(fallback?.branch).toBe("main");
		expect(fallback?.version).toBe(2);

		// Specific version on main
		const pinned = await store.getPrompt(conn, {
			name: "welcome",
			branch: "feat-x",
			version: 1,
		});
		expect(pinned?.version).toBe(1);
		expect(renderPrompt(pinned!.template, { name: "Ada" })).toBe("Hello Ada from main v1");

		// Branch override takes precedence
		await store.savePrompt(conn, {
			name: "welcome",
			branch: "feat-x",
			template: "Welcome {{name}} from feat-x",
		});
		const overridden = await store.getPrompt(conn, {
			name: "welcome",
			branch: "feat-x",
		});
		expect(overridden?.branch).toBe("feat-x");
		expect(overridden?.version).toBe(1);
		expect(renderPrompt(overridden!.template, { name: "Ada" })).toBe(
			"Welcome Ada from feat-x",
		);

		const all = await store.listPrompts(conn, { name: "welcome" });
		expect(all.length).toBe(3);

		await bm.closeAll();
	});

	test("gateway falls back from primary 500 to secondary provider and meters tokens", async () => {
		const dir = createTempDir();
		const bm = new BranchManager({ dataDir: dir, dialect: "sqlite" });
		await bm.initMain();
		const conn = await bm.getConnection("main");
		const prompts = new PromptStore();
		await prompts.savePrompt(conn, {
			name: "greet",
			branch: "main",
			template: "Greet {{user}} politely.",
		});

		const calls: string[] = [];
		const gateway = new AiGateway({
			prompts,
			defaultProviders: ["openai", "claude"],
			fetchImpl: async (url) => {
				const urlStr = String(url);
				calls.push(urlStr);
				if (urlStr.includes("openai.com")) {
					return new Response("upstream error", { status: 500 });
				}
				return new Response(
					JSON.stringify({
						model: "claude-3-5-sonnet-latest",
						content: [{ text: "Hello there, friend!" }],
						usage: { input_tokens: 12, output_tokens: 8 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const result = await gateway.complete(conn, {
			tenantId: "tenant-1",
			branch: "main",
			prompt: "greet",
			variables: { user: "Grace" },
			messages: [{ role: "user", content: "Hi!" }],
		});

		expect(calls.length).toBe(2);
		expect(result.provider).toBe("claude");
		expect(result.attemptedProviders).toEqual(["openai", "claude"]);
		expect(result.text).toBe("Hello there, friend!");
		expect(result.promptTokens).toBe(12);
		expect(result.completionTokens).toBe(8);
		expect(result.totalTokens).toBe(20);
		expect(result.promptVersion).toBe(1);
		expect(result.promptBranch).toBe("main");

		const usage = await gateway.getTenantUsage(conn, {
			tenantId: "tenant-1",
			branch: "main",
		});
		expect(usage.tokensUsed).toBe(20);
		expect(usage.requests).toBe(1);

		await bm.closeAll();
	});

	test("gateway enforces hard tenant budget cap BEFORE calling fetch", async () => {
		const dir = createTempDir();
		const bm = new BranchManager({ dataDir: dir, dialect: "sqlite" });
		await bm.initMain();
		const conn = await bm.getConnection("main");

		let fetchCount = 0;
		const gateway = new AiGateway({
			defaultProviders: ["openai"],
			fetchImpl: async () => {
				fetchCount++;
				return new Response(
					JSON.stringify({
						model: "gpt-4o-mini",
						choices: [{ message: { content: "ok" } }],
						usage: { prompt_tokens: 10, completion_tokens: 15, total_tokens: 25 },
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		await gateway.setTenantBudget(conn, {
			tenantId: "tenant-cap",
			branch: "main",
			maxTokens: 20,
		});

		// First call succeeds (0 < 20) and uses 25 tokens
		await gateway.complete(conn, {
			tenantId: "tenant-cap",
			branch: "main",
			messages: [{ role: "user", content: "First" }],
		});
		expect(fetchCount).toBe(1);

		// Second call MUST throw BudgetExceededError (429) without calling fetch
		let caught: unknown;
		try {
			await gateway.complete(conn, {
				tenantId: "tenant-cap",
				branch: "main",
				messages: [{ role: "user", content: "Second" }],
			});
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(BudgetExceededError);
		expect((caught as BudgetExceededError).status).toBe(429);
		expect(fetchCount).toBe(1);

		await bm.closeAll();
	});
});
