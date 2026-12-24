import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createCakebase } from "../packages/core/src/index.ts";

const REPO_ROOT = resolve(dirname(resolve(import.meta.path)), "..");
const OUT_DIR = join(REPO_ROOT, "apps/docs/assets");

async function waitFor(
	check: () => Promise<boolean>,
	label: string,
	timeoutMs = 5000,
): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (await check()) return;
		await Bun.sleep(100);
	}
	throw new Error(`Timed out waiting for: ${label}`);
}

async function saveWebpScreenshot(wv: Bun.WebView, outPath: string): Promise<number> {
	const blob = await wv.screenshot();
	if (!(blob instanceof Blob)) {
		throw new Error(`Expected Blob from wv.screenshot(), got ${typeof blob}`);
	}
	const pngBytes = new Uint8Array(await blob.arrayBuffer());
	const webpBuffer = await new Bun.Image(pngBytes).webp({ quality: 90 }).toBuffer();
	await Bun.write(outPath, webpBuffer);
	return webpBuffer.byteLength;
}

async function main(): Promise<void> {
	mkdirSync(OUT_DIR, { recursive: true });
	const tempDir = mkdtempSync(join(tmpdir(), "cakebase-docs-shots-"));
	const app = await createCakebase({
		dataDir: tempDir,
		port: 0,
		hostname: "127.0.0.1",
		accessMode: "direct",
	});

	const addr = await app.start();
	const wv = new Bun.WebView({ width: 1280, height: 800 });

	try {
		await wv.navigate(`${addr.url}/_admin`);
		await waitFor(
			async () =>
				Boolean(
					await wv.evaluate(
						`(() => Array.from(document.querySelectorAll(".nav-item")).some((el) => el.textContent?.trim() === "Collections"))()`,
					),
				),
			"Admin UI sidebar nav",
		);

		// Open Collections view
		await wv.evaluate(
			`(() => {
				const btn = Array.from(document.querySelectorAll(".nav-item")).find((el) => el.textContent?.trim() === "Collections");
				if (!btn) throw new Error("Collections nav item not found");
				btn.click();
				return true;
			})()`,
		);
		await waitFor(
			async () =>
				Boolean(
					await wv.evaluate(
						`(() => Boolean(document.querySelector(".view-header")) && document.body.innerText.includes("+ New Collection"))()`,
					),
				),
			"Collections view header",
		);

		// Open + New Collection builder and populate todos (title: text required, done: boolean)
		await wv.evaluate(
			`(() => {
				const btn = Array.from(document.querySelectorAll("button")).find((el) => el.textContent?.trim() === "+ New Collection");
				if (!btn) throw new Error("+ New Collection button not found");
				btn.click();
				return true;
			})()`,
		);
		await waitFor(
			async () =>
				Boolean(await wv.evaluate(`(() => Boolean(document.querySelector("#new-col-name")))()`)),
			"New collection form",
		);

		await wv.evaluate(
			`(() => {
				const setInput = (el, val) => {
					const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
					const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
					if (setter) setter.call(el, val);
					else el.value = val;
					el.dispatchEvent(new Event("input", { bubbles: true }));
					el.dispatchEvent(new Event("change", { bubbles: true }));
				};

				const nameInput = document.querySelector("#new-col-name");
				if (!nameInput) throw new Error("#new-col-name missing");
				setInput(nameInput, "todos");

				const addFieldBtn = Array.from(document.querySelectorAll("button")).find((el) => el.textContent?.trim() === "+ Add Field");
				if (!addFieldBtn) throw new Error("+ Add Field button missing");
				addFieldBtn.click();

				const fieldInputs = Array.from(document.querySelectorAll('input[placeholder="field_name"]'));
				if (fieldInputs.length < 2) throw new Error("Expected 2 field inputs after + Add Field");
				setInput(fieldInputs[0], "title");
				setInput(fieldInputs[1], "done");

				const secondRow = fieldInputs[1].parentElement;
				const secondSelect = secondRow?.querySelector("select");
				if (!secondSelect) throw new Error("Second field type select missing");
				setInput(secondSelect, "boolean");

				return {
					name: nameInput.value,
					fields: fieldInputs.map((i) => ({ name: i.value, type: i.parentElement?.querySelector("select")?.value })),
				};
			})()`,
		);

		await Bun.sleep(250);
		const shot1Path = join(OUT_DIR, "admin-create-collection.webp");
		const shot1Bytes = await saveWebpScreenshot(wv, shot1Path);
		process.stdout.write(`Saved ${shot1Path} (${shot1Bytes} bytes)\n`);

		// Submit Create Collection form
		await wv.evaluate(
			`(() => {
				const btn = Array.from(document.querySelectorAll('button[type="submit"]')).find((el) => el.textContent?.trim() === "Create Collection");
				if (!btn) throw new Error("Create Collection button missing");
				btn.click();
				return true;
			})()`,
		);

		await waitFor(async () => {
			const res = await fetch(`${addr.url}/_admin/api/collections`);
			if (!res.ok) return false;
			const body = (await res.json()) as { collections: Array<{ name: string }> };
			return body.collections.some((c) => c.name === "todos");
		}, "todos collection created");

		// Seed 2 realistic todo records via REST API
		for (const item of [
			{ title: "Set up Cakebase locally", done: true },
			{ title: "Connect Next.js app", done: false },
		]) {
			const res = await fetch(`${addr.url}/v1/collections/todos`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(item),
			});
			if (!res.ok) {
				throw new Error(`Failed to insert todo record: ${res.status} ${await res.text()}`);
			}
		}

		// Refresh Records table in UI
		await wv.evaluate(
			`(() => {
				const btn = Array.from(document.querySelectorAll("button")).find((el) => el.textContent?.trim() === "Refresh");
				if (!btn) throw new Error("Refresh button missing");
				btn.click();
				return true;
			})()`,
		);

		await waitFor(async () => {
			const result = (await wv.evaluate(
				`(() => ({
					rows: document.querySelectorAll("tbody tr").length,
					hasText: document.body.innerText.includes("Set up Cakebase locally") && document.body.innerText.includes("Connect Next.js app"),
				}))()`,
			)) as { rows: number; hasText: boolean };
			return result.rows === 2 && result.hasText;
		}, "2 todo records rendered in table");

		await Bun.sleep(300);
		const shot2Path = join(OUT_DIR, "admin-todos-records.webp");
		const shot2Bytes = await saveWebpScreenshot(wv, shot2Path);
		process.stdout.write(`Saved ${shot2Path} (${shot2Bytes} bytes)\n`);
	} finally {
		wv.close();
		await app.stop();
		rmSync(tempDir, { recursive: true, force: true });
	}
}

await main();
