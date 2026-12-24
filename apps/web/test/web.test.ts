import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CakebaseInstance, generateMasterKey, listRecords } from "@cakebase/core";
import { createWebApp } from "../src/app.ts";

describe("apps/web — dogfooded site + embedded docs", () => {
	let dataDir: string;
	let app: CakebaseInstance;
	let baseUrl: string;
	let wsUrl: string;

	beforeAll(async () => {
		dataDir = mkdtempSync(join(tmpdir(), "cakebase-web-test-"));
		app = await createWebApp({
			dataDir,
			port: 0,
			hostname: "127.0.0.1",
			masterKey: Buffer.from(generateMasterKey()).toString("hex"),
		});
		const addr = await app.start();
		baseUrl = addr.url;
		wsUrl = addr.url.replace(/^http:/, "ws:");
	});

	afterAll(async () => {
		await app.stop();
		rmSync(dataDir, { recursive: true, force: true });
	});

	test("serves landing page with Cakey SVG, ETag 304, Cache-Control, and zero external CDNs", async () => {
		const res = await fetch(`${baseUrl}/`);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toContain("text/html");
		expect(res.headers.get("cache-control")).toContain("max-age=300");

		const etag = res.headers.get("etag");
		expect(etag).toBeTruthy();

		const html = await res.text();
		expect(html).toContain("cakey-hero-svg");
		expect(html).toContain("#e5a352");
		expect(html).toContain("The Bun backend");
		expect(html).toContain("in one file.");
		expect(html).not.toMatch(/fonts\.googleapis\.com/i);
		expect(html).not.toMatch(/cdn\.jsdelivr\.net/i);
		expect(html).not.toMatch(/unpkg\.com/i);

		const cachedRes = await fetch(`${baseUrl}/`, {
			headers: { "If-None-Match": etag! },
		});
		expect(cachedRes.status).toBe(304);

		for (const path of ["/favicon.svg", "/site.js", "/styles.css"]) {
			const assetRes = await fetch(`${baseUrl}${path}`);
			expect(assetRes.status).toBe(200);
			expect((await assetRes.text()).length).toBeGreaterThan(0);
		}
	});

	test("serves embedded docs routes and rewritten assets", async () => {
		const docsIndex = await fetch(`${baseUrl}/docs`);
		expect(docsIndex.status).toBe(200);
		const html = await docsIndex.text();
		expect(html).toContain('href="/docs/styles.css"');
		expect(html).toContain('src="/docs/app.js"');
		expect(html).toContain('href="/favicon.svg"');

		const deepRoute = await fetch(`${baseUrl}/docs/deploy-5-dollar-vps`);
		expect(deepRoute.status).toBe(200);
		expect(await deepRoute.text()).toContain('src="/docs/app.js"');

		const appJs = await fetch(`${baseUrl}/docs/app.js`);
		expect(appJs.status).toBe(200);
		expect((await appJs.text()).length).toBeGreaterThan(100);

		const stylesCss = await fetch(`${baseUrl}/docs/styles.css`);
		expect(stylesCss.status).toBe(200);
		expect((await stylesCss.text()).length).toBeGreaterThan(100);

		for (const assetPath of [
			"/docs/assets/admin-create-collection.webp",
			"/docs/assets/admin-todos-records.webp",
		]) {
			const imgRes = await fetch(`${baseUrl}${assetPath}`);
			expect(imgRes.status).toBe(200);
			expect(imgRes.headers.get("content-type")).toBe("image/webp");
			expect((await imgRes.arrayBuffer()).byteLength).toBeGreaterThan(0);
		}
	});

	test("site.joinWaitlist deduplicates emails and traps welcome email on staging branch", async () => {
		await app.branches.createBranch("staging", "main");

		const firstRes = await fetch(`${baseUrl}/v1/rpc/site.joinWaitlist`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-cakebase-branch": "staging",
			},
			body: JSON.stringify({ email: "Cakey@Example.com", source: "hero" }),
		});
		expect(firstRes.status).toBe(200);
		const first = (await firstRes.json()) as {
			ok: boolean;
			result: { joined: boolean; alreadyJoined: boolean; total: number; workflowRunId?: string };
		};
		expect(first.ok).toBe(true);
		expect(first.result.joined).toBe(true);
		expect(first.result.alreadyJoined).toBe(false);
		expect(first.result.total).toBe(1);
		expect(first.result.workflowRunId).toBeTruthy();

		// Duplicate signup (different casing)
		const dupRes = await fetch(`${baseUrl}/v1/rpc/site.joinWaitlist`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-cakebase-branch": "staging",
			},
			body: JSON.stringify({ email: "cakey@example.com" }),
		});
		expect(dupRes.status).toBe(200);
		const dup = (await dupRes.json()) as {
			result: { joined: boolean; alreadyJoined: boolean; total: number };
		};
		expect(dup.result.joined).toBe(true);
		expect(dup.result.alreadyJoined).toBe(true);
		expect(dup.result.total).toBe(1);

		// Tick durable workflow and verify email trapped in _cakebase_branch_sink on staging
		await app.workflows.tick();
		await new Promise((r) => setTimeout(r, 80));

		const stagingConn = await app.branches.getConnection("staging");
		const sinkRows = await stagingConn.query<{ kind: string; recipient: string; branch: string }>(
			`SELECT kind, recipient, branch FROM _cakebase_branch_sink WHERE branch = 'staging'`,
		);
		expect(sinkRows.rows.length).toBeGreaterThanOrEqual(1);
		expect(sinkRows.rows[0].kind).toBe("email");
		expect(sinkRows.rows[0].recipient).toBe("cakey@example.com");
	});

	test("site.submitDocsFeedback records helpful and not-helpful votes", async () => {
		const r1 = await fetch(`${baseUrl}/v1/rpc/site.submitDocsFeedback`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ slug: "deploy-5-dollar-vps", helpful: true }),
		});
		expect(r1.status).toBe(200);
		const d1 = (await r1.json()) as {
			result: { slug: string; helpfulCount: number; notHelpfulCount: number };
		};
		expect(d1.result.helpfulCount).toBe(1);
		expect(d1.result.notHelpfulCount).toBe(0);

		const r2 = await fetch(`${baseUrl}/v1/rpc/site.submitDocsFeedback`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ slug: "deploy-5-dollar-vps", helpful: false }),
		});
		expect(r2.status).toBe(200);
		const d2 = (await r2.json()) as {
			result: { slug: string; helpfulCount: number; notHelpfulCount: number };
		};
		expect(d2.result.helpfulCount).toBe(1);
		expect(d2.result.notHelpfulCount).toBe(1);
	});

	test("site.askDocs returns ranked guides with /docs/<slug> URLs", async () => {
		const vpsRes = await fetch(`${baseUrl}/v1/rpc/site.askDocs`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ query: "$5 VPS" }),
		});
		expect(vpsRes.status).toBe(200);
		const vpsData = (await vpsRes.json()) as {
			result: { results: Array<{ slug: string; url: string }> };
		};
		expect(vpsData.result.results.length).toBeGreaterThan(0);
		expect(vpsData.result.results[0].slug).toBe("deploy-5-dollar-vps");
		expect(vpsData.result.results[0].url).toBe("/docs/deploy-5-dollar-vps");

		const wsRes = await fetch(`${baseUrl}/v1/rpc/site.askDocs`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ query: "WebSocket" }),
		});
		expect(wsRes.status).toBe(200);
		const wsData = (await wsRes.json()) as {
			result: { results: Array<{ slug: string; url: string }> };
		};
		expect(wsData.result.results.length).toBeGreaterThan(0);
		expect(wsData.result.results[0].slug).toBe("realtime-and-games");
		expect(wsData.result.results[0].url).toBe("/docs/realtime-and-games");
	});

	test("WebSocket /ws/playground broadcasts notes to 2 clients and persists in sandbox_notes", async () => {
		const ws1 = new WebSocket(`${wsUrl}/ws/playground`);
		const ws2 = new WebSocket(`${wsUrl}/ws/playground`);

		const waitForOpen = (socket: WebSocket) =>
			new Promise<void>((resolve, reject) => {
				socket.addEventListener("open", () => resolve(), { once: true });
				socket.addEventListener("error", (e) => reject(e), { once: true });
			});

		await Promise.all([waitForOpen(ws1), waitForOpen(ws2)]);

		const receivedOn2 = new Promise<{
			type: string;
			note?: { author: string; message: string; color: string };
		}>((resolve) => {
			ws2.addEventListener("message", (ev) => {
				const data = JSON.parse(String(ev.data)) as {
					type: string;
					note?: { author: string; message: string; color: string };
				};
				if (data.type === "note") resolve(data);
			});
		});

		ws1.send(
			JSON.stringify({
				type: "note",
				author: "Chef Alice",
				message: "Fresh strawberry slice!",
				color: "strawberry",
			}),
		);

		const msg = await receivedOn2;
		expect(msg.type).toBe("note");
		expect(msg.note?.author).toBe("Chef Alice");
		expect(msg.note?.message).toBe("Fresh strawberry slice!");
		expect(msg.note?.color).toBe("strawberry");

		ws1.close();
		ws2.close();

		// Verify persisted in SQLite sandbox_notes
		const mainConn = await app.branches.getConnection("main");
		const rows = await listRecords(mainConn, "sandbox_notes", "default");
		expect(rows.some((r) => r.message === "Fresh strawberry slice!")).toBe(true);
	});
});
