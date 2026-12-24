import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBunDesktopApp } from "../src/app.ts";

async function waitFor<T>(
	fn: () => Promise<T>,
	predicate: (value: T) => boolean,
	timeoutMs = 5000,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	let last: T;
	while (Date.now() < deadline) {
		last = await fn();
		if (predicate(last)) return last;
		await Bun.sleep(50);
	}
	return last!;
}

test("bun-desktop-app persists tasks across Bun.WebView reload and searches via RPC", async () => {
	const tmpDir = mkdtempSync(join(tmpdir(), "cakebase-bun-desktop-"));
	const app = await createBunDesktopApp({
		port: 0,
		dataDir: tmpDir,
	});
	const addr = await app.start();
	const wv = new Bun.WebView({ width: 1024, height: 700 });

	try {
		await wv.navigate(addr.url);

		const heading = await wv.evaluate(`document.querySelector("h1")?.textContent ?? ""`);
		expect(String(heading)).toContain("Cakebase QuickDesk");

		const hasInput = await wv.evaluate(`Boolean(document.querySelector("#task-title"))`);
		expect(hasInput).toBe(true);

		await wv.click("#task-title");
		await wv.type("Ship Cakebase Desktop");
		await wv.evaluate(`(() => {
			const el = document.querySelector("#task-title");
			if (el && el.value !== "Ship Cakebase Desktop") {
				el.value = "Ship Cakebase Desktop";
				el.dispatchEvent(new Event("input", { bubbles: true }));
			}
			return el?.value ?? "";
		})()`);

		await wv.click("#add-task-btn");

		const listAfterAdd = await waitFor(
			() => wv.evaluate(`document.querySelector("#task-list")?.textContent ?? ""`),
			(text) => String(text).includes("Ship Cakebase Desktop"),
		);
		expect(String(listAfterAdd)).toContain("Ship Cakebase Desktop");

		await wv.reload();

		const listAfterReload = await waitFor(
			() => wv.evaluate(`document.querySelector("#task-list")?.textContent ?? ""`),
			(text) => String(text).includes("Ship Cakebase Desktop"),
		);
		expect(String(listAfterReload)).toContain("Ship Cakebase Desktop");

		const rpcRes = await fetch(`${addr.url}/v1/rpc/desktop.searchAll`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ query: "Ship Cakebase" }),
		});
		expect(rpcRes.status).toBe(200);
		const rpcBody = (await rpcRes.json()) as {
			ok: boolean;
			result: {
				tasks: Array<{ title: string }>;
				snippets: Array<{ title: string }>;
			};
		};
		expect(rpcBody.ok).toBe(true);
		expect(rpcBody.result.tasks.some((t) => t.title === "Ship Cakebase Desktop")).toBe(true);
	} finally {
		wv.close();
		await app.stop();
		rmSync(tmpDir, { recursive: true, force: true });
	}
});
