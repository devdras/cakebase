import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CakebaseInstance } from "@cakebase/core";
import { type VpsBffApp, createVpsBffApp } from "../src/bff-app.ts";
import { createVpsBackend } from "../src/server.ts";

const DEPLOY_DIR = join(import.meta.dir, "..", "deploy");

describe("$5 VPS Local-to-Hosted Deployment Kit", () => {
	let backend: CakebaseInstance | null = null;
	let bff: VpsBffApp | null = null;
	let tempDir = "";

	afterEach(async () => {
		if (bff) {
			bff.stop();
			bff = null;
		}
		if (backend) {
			await backend.stop();
			backend = null;
		}
		if (tempDir) {
			rmSync(tempDir, { recursive: true, force: true });
			tempDir = "";
		}
	});

	it("1. local direct mode (ACCESS_MODE=direct) supports direct and BFF CRUD", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "cakebase-vps-local-"));
		backend = await createVpsBackend({
			dataDir: tempDir,
			port: 0,
			hostname: "127.0.0.1",
			accessMode: "direct",
		});
		const backendAddr = await backend.start();

		bff = createVpsBffApp({
			cakebaseUrl: backendAddr.url,
			port: 0,
			hostname: "127.0.0.1",
		});
		const bffAddr = bff.start();

		// UI renders
		const uiRes = await fetch(`${bffAddr.url}/`);
		expect(uiRes.status).toBe(200);
		expect(await uiRes.text()).toContain("Cakebase Tasks");

		// Direct backend create works in local direct mode
		const directRes = await fetch(`${backendAddr.url}/v1/collections/tasks`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				title: "Direct local task",
				done: false,
				owner_email: "dev@example.com",
			}),
		});
		expect(directRes.status).toBe(201);

		// BFF proxied list returns the record
		const listRes = await fetch(`${bffAddr.url}/api/cakebase/v1/collections/tasks`);
		expect(listRes.status).toBe(200);
		const body = (await listRes.json()) as {
			data?: Array<{ title: string }>;
		};
		const items = body.data ?? [];
		expect(items.some((t) => t.title === "Direct local task")).toBe(true);
	});

	it("2. production VPS mode (ACCESS_MODE=proxy_only) blocks direct browser calls with 403 and allows BFF proxy with zero code changes", async () => {
		const proxySecret = "vps-super-secret-proxy-token-123456";
		tempDir = mkdtempSync(join(tmpdir(), "cakebase-vps-prod-"));

		backend = await createVpsBackend({
			dataDir: tempDir,
			port: 0,
			hostname: "127.0.0.1",
			accessMode: "proxy_only",
			proxySecret,
			allowedOrigins: ["https://app.example.com"],
		});
		const backendAddr = await backend.start();

		// EXACT same createVpsBffApp — only env/config changes!
		bff = createVpsBffApp({
			cakebaseUrl: backendAddr.url,
			proxySecret,
			port: 0,
			hostname: "127.0.0.1",
		});
		const bffAddr = bff.start();

		// Direct unproxied call -> 403 Forbidden
		const directList = await fetch(`${backendAddr.url}/v1/collections/tasks`);
		expect(directList.status).toBe(403);

		// Health check stays exempt
		const healthRes = await fetch(`${backendAddr.url}/healthz`);
		expect(healthRes.status).toBe(200);

		// Proxied CRUD via BFF succeeds
		const createRes = await fetch(`${bffAddr.url}/api/cakebase/v1/collections/tasks`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				title: "Deploy single binary",
				done: false,
				owner_email: "ops@example.com",
			}),
		});
		expect(createRes.status).toBe(201);
		const created = (await createRes.json()) as { data?: { id: string } };
		const taskId = created.data?.id;
		expect(typeof taskId).toBe("string");

		// Update via BFF proxy
		const patchRes = await fetch(
			`${bffAddr.url}/api/cakebase/v1/collections/tasks/${encodeURIComponent(taskId!)}`,
			{
				method: "PATCH",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ done: true }),
			},
		);
		expect(patchRes.status).toBe(200);

		// List via BFF @cakebase/sdk/server endpoint
		const sdkListRes = await fetch(`${bffAddr.url}/api/tasks`);
		expect(sdkListRes.status).toBe(200);
		const sdkBody = (await sdkListRes.json()) as {
			data?: Array<{ id: string; done: boolean; title: string }>;
		};
		const tasks = sdkBody.data ?? [];
		const found = tasks.find((t) => t.id === taskId);
		expect(found?.title).toBe("Deploy single binary");
		expect(Boolean(found?.done)).toBe(true);

		// Delete via BFF proxy
		const delRes = await fetch(
			`${bffAddr.url}/api/cakebase/v1/collections/tasks/${encodeURIComponent(taskId!)}`,
			{ method: "DELETE" },
		);
		expect(delRes.status).toBe(200);
	});

	it("3. validates Caddyfile, systemd unit, and hot backup script hardening", () => {
		const caddyfile = readFileSync(join(DEPLOY_DIR, "Caddyfile"), "utf8");
		expect(caddyfile).toContain("flush_interval -1");
		expect(caddyfile).toContain("/_admin");
		expect(caddyfile).toContain("100.64.0.0/10");
		expect(caddyfile).toContain("ssh -L 8080:127.0.0.1:8080");

		const serviceUnit = readFileSync(join(DEPLOY_DIR, "cakebase.service"), "utf8");
		expect(serviceUnit).toContain("MemoryMax=512M");
		expect(serviceUnit).toContain("KillSignal=SIGTERM");
		expect(serviceUnit).toContain("ProtectSystem=strict");
		expect(serviceUnit).toContain("NoNewPrivileges=true");
		expect(serviceUnit).toContain("ReadWritePaths=/var/lib/cakebase");
		expect(serviceUnit).toContain("User=cakebase");

		const backupScript = readFileSync(join(DEPLOY_DIR, "backup-to-s3.sh"), "utf8");
		expect(backupScript).toContain("set -euo pipefail");
		expect(backupScript).toContain("VACUUM INTO");
		expect(backupScript).toContain("app.db");
		expect(backupScript).toContain("queue.db");
		expect(backupScript).toContain("logs.db");
		expect(backupScript).toContain("secrets.db");
	});
});
