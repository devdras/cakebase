import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfigFromDisk } from "../src/config.ts";

const cleanupDirs: string[] = [];
const savedEnv = { ...process.env };

afterEach(() => {
	while (cleanupDirs.length > 0) {
		const dir = cleanupDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
	for (const key of Object.keys(process.env)) {
		if (!(key in savedEnv)) {
			delete process.env[key];
		} else {
			process.env[key] = savedEnv[key];
		}
	}
});

describe("loadConfigFromDisk", () => {
	test("loads cakebase.toml and auto-generates .master.key in dev mode", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cakebase-cfg-toml-"));
		cleanupDirs.push(dir);

		writeFileSync(
			join(dir, "cakebase.toml"),
			`
role = "api"
port = 9090
data_dir = "./data"
project_id = "my-app"
`,
		);

		const cfg = await loadConfigFromDisk(dir);
		expect(cfg.role).toBe("api");
		expect(cfg.port).toBe(9090);
		expect(cfg.dataDir).toBe(join(dir, "data"));
		expect(cfg.projectId).toBe("my-app");
		expect(cfg.dialect).toBe("sqlite");

		const keyPath = join(dir, "data", ".master.key");
		expect(existsSync(keyPath)).toBe(true);
		const mode = statSync(keyPath).mode & 0o777;
		expect(mode).toBe(0o600);

		// Reloading reuses the persisted key
		const cfg2 = await loadConfigFromDisk(dir);
		expect(cfg2.masterKey).toBe(cfg.masterKey);
	});

	test("loads cakebase.json and respects env var and override precedence", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cakebase-cfg-json-"));
		cleanupDirs.push(dir);

		writeFileSync(
			join(dir, "cakebase.json"),
			JSON.stringify({
				role: "worker",
				port: 7070,
				dataDir: "./json-data",
			}),
		);

		process.env.CAKEBASE_PORT = "7777";
		process.env.CAKEBASE_DATABASE_URL = "postgres://user:pass@localhost:5432/db";

		const cfg = await loadConfigFromDisk(dir, { role: "admin" });
		expect(cfg.role).toBe("admin");
		expect(cfg.port).toBe(7777);
		expect(cfg.dialect).toBe("postgres");
		expect(cfg.dataDir).toBe(join(dir, "json-data"));
	});

	test("requires CAKEBASE_MASTER_KEY in production mode", async () => {
		const dir = mkdtempSync(join(tmpdir(), "cakebase-cfg-prod-"));
		cleanupDirs.push(dir);

		process.env.NODE_ENV = "production";
		delete process.env.CAKEBASE_MASTER_KEY;

		await expect(loadConfigFromDisk(dir)).rejects.toThrow("CAKEBASE_MASTER_KEY");
	});
});
