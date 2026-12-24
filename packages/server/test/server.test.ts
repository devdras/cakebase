import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BranchManager, type CollectionSchema, applyMigrations } from "@cakebase/db";
import { SecretsVault, generateMasterKey } from "@cakebase/secrets";
import { CakebaseServer } from "../src/index.ts";

const POSTS_SCHEMA: CollectionSchema = {
	name: "posts",
	fields: [
		{ name: "title", type: "text", required: true },
		{ name: "published", type: "boolean", defaultValue: false },
	],
};

const cleanupDirs: string[] = [];

afterEach(() => {
	while (cleanupDirs.length > 0) {
		const dir = cleanupDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

async function createTestServer(role: "all" | "api" | "worker" | "admin" = "all") {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-server-test-"));
	cleanupDirs.push(dir);

	const branchManager = new BranchManager({ dataDir: dir, dialect: "sqlite" });
	await branchManager.initMain();
	const mainConn = await branchManager.getConnection("main");
	await applyMigrations(mainConn, [POSTS_SCHEMA], {
		backupDir: join(dir, "backups"),
		lockDir: join(dir, "locks"),
	});

	const secretsVault = new SecretsVault({
		dbPath: join(dir, "secrets.db"),
		masterKey: generateMasterKey(),
		kekId: "test-kek",
	});

	const server = new CakebaseServer({
		branchManager,
		secretsVault,
		role,
		collections: [POSTS_SCHEMA],
		onShutdown: async () => {
			secretsVault.close();
			await branchManager.closeAll();
		},
	});

	return { dir, branchManager, secretsVault, server };
}

describe("CakebaseServer", () => {
	test("healthz and readyz work on all roles", async () => {
		const { server } = await createTestServer("worker");
		try {
			const health = await server.fetch(new Request("http://localhost/healthz"));
			expect(health.status).toBe(200);
			const healthBody = (await health.json()) as { status: string; role: string };
			expect(healthBody.status).toBe("ok");
			expect(healthBody.role).toBe("worker");

			const ready = await server.fetch(new Request("http://localhost/readyz"));
			expect(ready.status).toBe(200);
			const readyBody = (await ready.json()) as { status: string; branch: string };
			expect(readyBody.status).toBe("ready");
			expect(readyBody.branch).toBe("main");
		} finally {
			await server.stop();
		}
	});

	test("enforces role gating for api vs admin", async () => {
		const apiEnv = await createTestServer("api");
		try {
			expect(
				(await apiEnv.server.fetch(new Request("http://localhost/v1/collections"))).status,
			).toBe(200);
			expect((await apiEnv.server.fetch(new Request("http://localhost/_admin"))).status).toBe(404);
			expect(
				(await apiEnv.server.fetch(new Request("http://localhost/_admin/api/branches"))).status,
			).toBe(404);
		} finally {
			await apiEnv.server.stop();
		}

		const adminEnv = await createTestServer("admin");
		try {
			expect(
				(await adminEnv.server.fetch(new Request("http://localhost/v1/collections"))).status,
			).toBe(404);
			expect((await adminEnv.server.fetch(new Request("http://localhost/_admin"))).status).toBe(
				200,
			);
			expect(
				(await adminEnv.server.fetch(new Request("http://localhost/_admin/api/branches"))).status,
			).toBe(200);
		} finally {
			await adminEnv.server.stop();
		}
	});

	test("supports full collection CRUD with tenant isolation", async () => {
		const { server } = await createTestServer("all");
		try {
			const listCols = await server.fetch(new Request("http://localhost/v1/collections"));
			expect(listCols.status).toBe(200);
			const colsBody = (await listCols.json()) as { collections: CollectionSchema[] };
			expect(colsBody.collections.map((c) => c.name)).toContain("posts");

			const createRes = await server.fetch(
				new Request("http://localhost/v1/collections/posts", {
					method: "POST",
					headers: {
						"content-type": "application/json",
						"x-cakebase-tenant": "tenant-a",
					},
					body: JSON.stringify({ title: "Hello World", published: true }),
				}),
			);
			expect(createRes.status).toBe(201);
			const created = (await createRes.json()) as { data: { id: string; title: string } };
			expect(created.data.title).toBe("Hello World");
			const id = created.data.id;

			// Other tenant cannot see it
			const otherGet = await server.fetch(
				new Request(`http://localhost/v1/collections/posts/${id}`, {
					headers: { "x-cakebase-tenant": "tenant-b" },
				}),
			);
			expect(otherGet.status).toBe(404);

			// Same tenant can patch & fetch
			const patchRes = await server.fetch(
				new Request(`http://localhost/v1/collections/posts/${id}`, {
					method: "PATCH",
					headers: {
						"content-type": "application/json",
						"x-cakebase-tenant": "tenant-a",
					},
					body: JSON.stringify({ title: "Updated Title" }),
				}),
			);
			expect(patchRes.status).toBe(200);
			const patched = (await patchRes.json()) as { data: { title: string } };
			expect(patched.data.title).toBe("Updated Title");

			const deleteRes = await server.fetch(
				new Request(`http://localhost/v1/collections/posts/${id}`, {
					method: "DELETE",
					headers: { "x-cakebase-tenant": "tenant-a" },
				}),
			);
			expect(deleteRes.status).toBe(200);

			const afterDelete = await server.fetch(
				new Request(`http://localhost/v1/collections/posts/${id}`, {
					headers: { "x-cakebase-tenant": "tenant-a" },
				}),
			);
			expect(afterDelete.status).toBe(404);
		} finally {
			await server.stop();
		}
	});

	test("supports branch and secrets admin APIs without leaking secret values", async () => {
		const { server } = await createTestServer("all");
		try {
			// Branches
			const createBranchRes = await server.fetch(
				new Request("http://localhost/_admin/api/branches", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ name: "feat-login", parentBranch: "main" }),
				}),
			);
			expect(createBranchRes.status).toBe(201);

			const listBranchesRes = await server.fetch(
				new Request("http://localhost/_admin/api/branches"),
			);
			expect(listBranchesRes.status).toBe(200);
			const branchesBody = (await listBranchesRes.json()) as { branches: Array<{ name: string }> };
			expect(branchesBody.branches.map((b) => b.name)).toContain("feat-login");

			const diffRes = await server.fetch(
				new Request("http://localhost/_admin/api/branches/diff?a=main&b=feat-login"),
			);
			expect(diffRes.status).toBe(200);

			const delBranchRes = await server.fetch(
				new Request("http://localhost/_admin/api/branches/feat-login", { method: "DELETE" }),
			);
			expect(delBranchRes.status).toBe(200);

			// Secrets
			const secretValue = "super-sensitive-token-999";
			const setSecretRes = await server.fetch(
				new Request("http://localhost/_admin/api/secrets", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						key: "STRIPE_KEY",
						value: secretValue,
						scope: "runtime_secret",
						branch: "main",
						projectId: "proj-1",
					}),
				}),
			);
			expect(setSecretRes.status).toBe(201);
			const setText = await setSecretRes.text();
			expect(setText).not.toContain(secretValue);

			const listSecretsRes = await server.fetch(
				new Request("http://localhost/_admin/api/secrets?projectId=proj-1&branch=main"),
			);
			expect(listSecretsRes.status).toBe(200);
			const listText = await listSecretsRes.text();
			expect(listText).toContain("STRIPE_KEY");
			expect(listText).not.toContain(secretValue);

			const rotateRes = await server.fetch(
				new Request("http://localhost/_admin/api/secrets/rotate", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ projectId: "proj-1" }),
				}),
			);
			expect(rotateRes.status).toBe(200);

			const auditRes = await server.fetch(
				new Request("http://localhost/_admin/api/secrets/audit?projectId=proj-1"),
			);
			expect(auditRes.status).toBe(200);
			const auditText = await auditRes.text();
			expect(auditText).not.toContain(secretValue);

			const delSecretRes = await server.fetch(
				new Request("http://localhost/_admin/api/secrets/STRIPE_KEY?projectId=proj-1&branch=main", {
					method: "DELETE",
				}),
			);
			expect(delSecretRes.status).toBe(200);
		} finally {
			await server.stop();
		}
	});

	test("hides stack traces on 500 errors", async () => {
		const { server } = await createTestServer("all");
		server.registerRoute("GET", "/boom", () => {
			throw new Error("internal database password leaked!");
		});
		try {
			const res = await server.fetch(new Request("http://localhost/boom"));
			expect(res.status).toBe(500);
			const body = (await res.json()) as { error: string; requestId: string };
			expect(body.error).toBe("Internal Server Error");
			expect(body.requestId).toBeTruthy();
		} finally {
			await server.stop();
		}
	});
});
