import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
	RpcNotFoundError,
	RpcRegistry,
	RpcTimeoutError,
	RpcValidationError,
	defineRpc,
	defineWorkflow,
	generateRpcClientTypes,
	loadFunctionsFromDir,
} from "../src/index.ts";

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

describe("@cakebase/rpc", () => {
	test("validates input/output with Zod, tracks risk & mcpExpose, and handles missing RPC", async () => {
		const registry = new RpcRegistry();
		const createOrder = defineRpc({
			name: "orders.create",
			description: "Create a new order",
			input: z.object({
				sku: z.string().min(1),
				qty: z.number().int().positive(),
				note: z.string().optional(),
			}),
			output: z.object({
				orderId: z.string(),
				totalQty: z.number(),
			}),
			risk: "write",
			mcpExpose: true,
			handler: async (input, ctx) => ({
				orderId: `${ctx.branch}-${input.sku}`,
				totalQty: input.qty,
			}),
		});

		registry.registerRpc(createOrder);

		const res = await registry.invokeRpc(
			"orders.create",
			{ sku: "abc", qty: 3 },
			{ tenantId: "t1", branch: "main" },
		);
		expect(res).toEqual({ orderId: "main-abc", totalQty: 3 });

		const descriptors = registry.listRpcDescriptors();
		expect(descriptors).toEqual([
			{
				name: "orders.create",
				description: "Create a new order",
				risk: "write",
				mcpExpose: true,
				timeoutMs: 30_000,
				worker: false,
			},
		]);

		await expect(
			registry.invokeRpc("orders.create", { sku: "", qty: -1 }, { tenantId: "t1", branch: "main" }),
		).rejects.toBeInstanceOf(RpcValidationError);

		await expect(
			registry.invokeRpc("missing.rpc", {}, { tenantId: "t1", branch: "main" }),
		).rejects.toBeInstanceOf(RpcNotFoundError);
	});

	test("enforces timeoutMs via Promise.race + AbortController", async () => {
		const registry = new RpcRegistry();
		let aborted = false;

		registry.registerRpc(
			defineRpc({
				name: "slow.op",
				input: z.object({}),
				timeoutMs: 40,
				risk: "read",
				handler: async (_input, ctx) => {
					ctx.signal?.addEventListener("abort", () => {
						aborted = true;
					});
					await Bun.sleep(200);
					return { ok: true };
				},
			}),
		);

		await expect(
			registry.invokeRpc("slow.op", {}, { tenantId: "t1", branch: "main" }),
		).rejects.toBeInstanceOf(RpcTimeoutError);
		expect(aborted).toBe(true);
	});

	test("generates TypeScript client contract from Zod schemas", () => {
		const registry = new RpcRegistry();
		registry.registerRpc(
			defineRpc({
				name: "users.get",
				input: z.object({
					id: z.string(),
					includeMeta: z.boolean().optional(),
				}),
				output: z.object({
					id: z.string(),
					role: z.enum(["admin", "member"]),
					tags: z.array(z.string()),
				}),
				risk: "read",
				mcpExpose: true,
				handler: async (input) => ({ id: input.id, role: "member" as const, tags: [] }),
			}),
		);

		const dts = generateRpcClientTypes(registry);
		expect(dts).toContain("export interface CakebaseRpcContract");
		expect(dts).toContain('"users.get": {');
		expect(dts).toContain('risk: "read";');
		expect(dts).toContain("mcpExpose: true;");
		expect(dts).toContain("includeMeta?: boolean;");
		expect(dts).toContain('role: "admin" | "member";');
		expect(dts).toContain("tags: Array<string>;");
	});

	test("loadFunctionsFromDir scans *.ts files and registers RPCs & workflows", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cakebase-rpc-loader-"));
		tempDirs.push(dir);

		const rpcEntry = join(import.meta.dir, "../src/index.ts");
		const zodEntry = import.meta.resolve("zod");
		writeFileSync(
			join(dir, "hello.ts"),
			`
import { z } from ${JSON.stringify(zodEntry)};
import { defineRpc, defineWorkflow } from ${JSON.stringify(rpcEntry)};

export default defineRpc({
	name: "hello.greet",
	input: z.object({ name: z.string() }),
	output: z.object({ message: z.string() }),
	risk: "read",
	handler: ({ name }) => ({ message: "hi " + name }),
});

export const welcomeFlow = defineWorkflow({
	name: "welcome-flow",
	event: "user/created",
	async run(ctx, step) {
		return step.run("s1", () => ({ welcomed: ctx.branch }));
	},
});
`,
		);

		const registry = new RpcRegistry();
		const loaded = await loadFunctionsFromDir(dir, registry);
		expect(loaded.filesScanned).toBe(1);
		expect(loaded.loadedRpcs).toEqual(["hello.greet"]);
		expect(loaded.loadedWorkflows).toEqual(["welcome-flow"]);

		const out = await registry.invokeRpc(
			"hello.greet",
			{ name: "cake" },
			{ tenantId: "t1", branch: "main" },
		);
		expect(out).toEqual({ message: "hi cake" });

		const wf = defineWorkflow({
			name: "inline-wf",
			async run() {
				return 123;
			},
		});
		registry.registerWorkflow(wf);
		expect(
			registry
				.listWorkflows()
				.map((w) => w.name)
				.sort(),
		).toEqual(["inline-wf", "welcome-flow"]);
	});
});
