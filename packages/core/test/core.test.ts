import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CollectionSchema } from "@cakebase/db";
import { createCakebase } from "../src/index.ts";

const CLI_PATH = resolve(import.meta.dir, "../src/cli.ts");
const cleanupDirs: string[] = [];

afterEach(() => {
	while (cleanupDirs.length > 0) {
		const dir = cleanupDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

async function runCli(args: string[], cwd: string) {
	const proc = Bun.spawn(["bun", CLI_PATH, ...args], {
		cwd,
		stdout: "pipe",
		stderr: "pipe",
		env: { ...process.env, NODE_ENV: "development" },
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exitCode };
}

describe("createCakebase dual-mode engine", () => {
	test("works in library mode with inline collections and export/import round-trip", async () => {
		const dirA = mkdtempSync(join(tmpdir(), "cakebase-core-lib-a-"));
		const dirB = mkdtempSync(join(tmpdir(), "cakebase-core-lib-b-"));
		cleanupDirs.push(dirA, dirB);

		const tasks: CollectionSchema = {
			name: "tasks",
			fields: [
				{ name: "title", type: "text", required: true },
				{ name: "done", type: "boolean", defaultValue: false },
			],
		};

		const appA = await createCakebase({
			mode: "library",
			dataDir: dirA,
			collections: [tasks],
		});

		try {
			const createRes = await appA.fetch(
				new Request("http://localhost/v1/collections/tasks", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ title: "Ship Phase 1", done: true }),
				}),
			);
			expect(createRes.status).toBe(201);

			await appA.secrets.setSecret({
				key: "API_SECRET",
				value: "top-secret-value",
				scope: "runtime_secret",
				branch: "main",
				projectId: "default",
			});

			const bundle = await appA.exportData("main");
			expect(bundle.version).toBe(1);
			expect(bundle.records.tasks.length).toBe(1);
			expect(bundle.secrets.length).toBe(1);
			expect(JSON.stringify(bundle)).not.toContain("top-secret-value");

			const appB = await createCakebase({
				mode: "library",
				dataDir: dirB,
				collections: [],
			});
			try {
				const imported = await appB.importData(bundle, "main");
				expect(imported.imported).toBe(1);

				const listRes = await appB.fetch(new Request("http://localhost/v1/collections/tasks"));
				expect(listRes.status).toBe(200);
				const listBody = (await listRes.json()) as { data: Array<{ title: string }> };
				expect(listBody.data[0]?.title).toBe("Ship Phase 1");
			} finally {
				await appB.stop();
			}
		} finally {
			await appA.stop();
		}
	});

	test("loads collections from disk in appliance mode", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cakebase-core-disk-"));
		cleanupDirs.push(dir);
		const collectionsDir = join(dir, "collections");
		mkdirSync(collectionsDir, { recursive: true });
		writeFileSync(
			join(collectionsDir, "notes.json"),
			JSON.stringify({
				name: "notes",
				fields: [{ name: "body", type: "text", required: true }],
			}),
		);

		const app = await createCakebase({
			cwd: dir,
			mode: "appliance",
			dataDir: join(dir, "data"),
			collectionsDir,
		});
		try {
			const res = await app.fetch(new Request("http://localhost/v1/collections"));
			expect(res.status).toBe(200);
			const body = (await res.json()) as { collections: CollectionSchema[] };
			expect(body.collections.map((c) => c.name)).toContain("notes");
		} finally {
			await app.stop();
		}
	});
});

describe("CLI subcommands", () => {
	test("runs --version, --help, migrate, branch, and secrets commands", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cakebase-cli-test-"));
		cleanupDirs.push(dir);
		const dataDir = join(dir, "data");

		const ver = await runCli(["--version"], dir);
		expect(ver.exitCode).toBe(0);
		expect(ver.stdout.trim()).toBe("0.1.0");

		const help = await runCli(["--help"], dir);
		expect(help.exitCode).toBe(0);
		expect(help.stdout).toContain("cakebase serve");

		const dryRun = await runCli(["migrate", "--dry-run", `--data-dir=${dataDir}`], dir);
		expect(dryRun.exitCode).toBe(0);
		expect(dryRun.stdout).toContain('"dryRun": true');

		const createBr = await runCli(["branch", "create", "dev", `--data-dir=${dataDir}`], dir);
		expect(createBr.exitCode).toBe(0);
		expect(createBr.stdout).toContain('"dev"');

		const listBr = await runCli(["branch", "list", `--data-dir=${dataDir}`], dir);
		expect(listBr.exitCode).toBe(0);
		expect(listBr.stdout).toContain('"dev"');

		const diffBr = await runCli(["branch", "diff", "main", "dev", `--data-dir=${dataDir}`], dir);
		expect(diffBr.exitCode).toBe(0);

		const delBr = await runCli(["branch", "delete", "dev", `--data-dir=${dataDir}`], dir);
		expect(delBr.exitCode).toBe(0);

		const setSec = await runCli(
			["secrets", "set", "JWT_KEY", "s3cr3t-value", `--data-dir=${dataDir}`],
			dir,
		);
		expect(setSec.exitCode).toBe(0);
		expect(setSec.stdout).not.toContain("s3cr3t-value");

		const listSec = await runCli(["secrets", "list", `--data-dir=${dataDir}`], dir);
		expect(listSec.exitCode).toBe(0);
		expect(listSec.stdout).toContain("JWT_KEY");
		expect(listSec.stdout).not.toContain("s3cr3t-value");

		const getSec = await runCli(["secrets", "get", "JWT_KEY", `--data-dir=${dataDir}`], dir);
		expect(getSec.exitCode).toBe(0);
		expect(getSec.stdout.trim()).toBe("s3cr3t-value");

		const rotSec = await runCli(["secrets", "rotate", `--data-dir=${dataDir}`], dir);
		expect(rotSec.exitCode).toBe(0);

		const delSec = await runCli(["secrets", "delete", "JWT_KEY", `--data-dir=${dataDir}`], dir);
		expect(delSec.exitCode).toBe(0);
	});
});
