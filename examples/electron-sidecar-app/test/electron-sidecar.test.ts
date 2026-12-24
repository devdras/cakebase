import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CakebaseSidecarManager } from "../electron/sidecar.ts";

interface NoteRecord {
	id: string;
	title: string;
	body?: string;
	pinned?: boolean | number;
}

interface SyncLogRecord {
	id: string;
	direction: string;
	summary: string;
}

const tempDirs: string[] = [];
const activeManagers: CakebaseSidecarManager[] = [];

function makeTempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cakebase-electron-sidecar-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	while (activeManagers.length > 0) {
		const mgr = activeManagers.pop()!;
		await mgr.stop();
	}
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop()!;
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("Cakebase Electron Sidecar E2E", () => {
	test("enforces proxy_only, executes RPCs & durable workflow, shuts down cleanly, and persists across restarts", async () => {
		const dataDir = makeTempDir();
		const masterKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

		// 1. Spawn first sidecar instance on an ephemeral port (devMode: true)
		const sidecar1 = new CakebaseSidecarManager({
			devMode: true,
			dataDir,
			masterKey,
			port: 0,
			accessMode: "proxy_only",
		});
		activeManagers.push(sidecar1);

		const ready1 = await sidecar1.start();
		expect(ready1.cakebaseReady).toBe(true);
		expect(ready1.port).toBeGreaterThan(0);
		expect(ready1.url).toBe(`http://127.0.0.1:${ready1.port}`);
		expect(sidecar1.proxySecret.length).toBe(64);

		// 2. /healthz is reachable without proxy secret
		const healthRes = await fetch(`${ready1.url}/healthz`);
		expect(healthRes.status).toBe(200);

		// 3. Direct unproxied request is blocked with 403
		const unproxiedRes = await fetch(`${ready1.url}/v1/collections/notes`);
		expect(unproxiedRes.status).toBe(403);

		// 4. Create notes via proxyFetch
		const createRes1 = await sidecar1.proxyFetch("/v1/collections/notes", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				title: "Architecture Spec",
				body: "Sidecar runs Bun 1.5 natively with WAL SQLite.",
				pinned: false,
			}),
		});
		expect(createRes1.status).toBe(201);
		const created1 = (await createRes1.json()) as { data: NoteRecord };
		expect(created1.data.id).toBeTruthy();

		const createRes2 = await sidecar1.proxyFetch("/v1/collections/notes", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				title: "Packing List",
				body: "Compile binary with bun compile.",
				pinned: false,
			}),
		});
		expect(createRes2.status).toBe(201);

		// 5. Toggle pin via RPC
		const pinRes = await sidecar1.proxyFetch("/v1/rpc/desktop.togglePin", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ id: created1.data.id }),
		});
		expect(pinRes.status).toBe(200);
		const pinBody = (await pinRes.json()) as { ok: boolean; result: NoteRecord };
		expect(pinBody.ok).toBe(true);
		expect(Boolean(pinBody.result.pinned)).toBe(true);

		// 6. Export Markdown via RPC
		const exportRes = await sidecar1.proxyFetch("/v1/rpc/desktop.exportMarkdown", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({}),
		});
		expect(exportRes.status).toBe(200);
		const exportBody = (await exportRes.json()) as { ok: boolean; result: string };
		expect(exportBody.ok).toBe(true);
		expect(exportBody.result).toContain("# Cakebase Desktop Notes");
		expect(exportBody.result).toContain("## Architecture Spec [Pinned]");
		expect(exportBody.result).toContain("## Packing List");

		// 7. Trigger durable cloudSyncWorkflow and confirm sync_log entry is written
		const syncRes = await sidecar1.proxyFetch("/v1/rpc/desktop.triggerSync", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ direction: "push" }),
		});
		expect(syncRes.status).toBe(200);
		const syncBody = (await syncRes.json()) as { ok: boolean; result: { runId: string } };
		expect(syncBody.ok).toBe(true);
		expect(syncBody.result.runId).toBeTruthy();

		let syncLogs: SyncLogRecord[] = [];
		for (let attempt = 0; attempt < 50; attempt++) {
			const logRes = await sidecar1.proxyFetch("/v1/collections/sync_log");
			expect(logRes.status).toBe(200);
			const logBody = (await logRes.json()) as { data: SyncLogRecord[] };
			syncLogs = logBody.data;
			if (syncLogs.length > 0) break;
			await Bun.sleep(50);
		}
		expect(syncLogs.length).toBeGreaterThanOrEqual(1);
		expect(syncLogs[0]?.direction).toBe("push");
		expect(syncLogs[0]?.summary).toContain("synced 2 notes");

		// 8. Stop first sidecar and assert clean exit code 0
		const exitCode = await sidecar1.stop();
		expect(exitCode).toBe(0);

		// 9. Restart a brand-new sidecar against the same dataDir and verify persistence
		const sidecar2 = new CakebaseSidecarManager({
			devMode: true,
			dataDir,
			masterKey,
			port: 0,
			accessMode: "proxy_only",
		});
		activeManagers.push(sidecar2);

		const ready2 = await sidecar2.start();
		expect(ready2.cakebaseReady).toBe(true);
		// Each launch generates a fresh proxy secret
		expect(sidecar2.proxySecret).not.toBe(sidecar1.proxySecret);

		const listRes = await sidecar2.proxyFetch("/v1/collections/notes");
		expect(listRes.status).toBe(200);
		const listBody = (await listRes.json()) as { data: NoteRecord[] };
		expect(listBody.data.length).toBe(2);

		const reloaded = listBody.data.find((n) => n.id === created1.data.id);
		expect(reloaded).toBeDefined();
		expect(reloaded?.title).toBe("Architecture Spec");
		expect(Boolean(reloaded?.pinned)).toBe(true);

		const exitCode2 = await sidecar2.stop();
		expect(exitCode2).toBe(0);
	}, 20_000);
});
