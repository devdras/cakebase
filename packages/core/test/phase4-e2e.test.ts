import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDirs: string[] = [];
function makeTmpDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

async function waitForLine(
	stream: ReadableStream<Uint8Array>,
	substring: string,
	timeoutMs = 10_000,
): Promise<string> {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let buf = "";
	const deadline = Date.now() + timeoutMs;

	while (Date.now() < deadline) {
		const chunk = await Promise.race([
			reader.read(),
			Bun.sleep(Math.max(10, deadline - Date.now())).then(() => ({ done: true, value: undefined })),
		]);
		if (chunk.value) {
			buf += decoder.decode(chunk.value, { stream: true });
			if (buf.includes(substring)) {
				reader.releaseLock();
				return buf;
			}
		}
		if (chunk.done) break;
	}
	reader.releaseLock();
	throw new Error(`Timed out waiting for "${substring}". Got:\n${buf}`);
}

async function runGit(cwd: string, args: string[]): Promise<void> {
	const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
	const code = await proc.exited;
	if (code !== 0) {
		const err = await new Response(proc.stderr).text();
		throw new Error(`git ${args.join(" ")} failed: ${err}`);
	}
}

describe("Phase 4 E2E integration", () => {
	test("two Git worktrees run cakebase dev concurrently against one daemon with isolated DBs", async () => {
		const root = makeTmpDir("cb-wt-");
		const repoMain = join(root, "repo-main");
		const repoFeat = join(root, "repo-feat");
		const sharedDataDir = join(root, "shared-data");
		mkdirSync(join(repoMain, "collections"), { recursive: true });
		writeFileSync(
			join(repoMain, "collections", "todos.json"),
			JSON.stringify({
				name: "todos",
				fields: [{ name: "title", type: "text", required: true }],
			}),
		);
		writeFileSync(join(repoMain, "README.md"), "cakebase worktree test\n");

		await runGit(repoMain, ["init", "-b", "main"]);
		await runGit(repoMain, ["config", "user.email", "test@example.com"]);
		await runGit(repoMain, ["config", "user.name", "Test"]);
		await runGit(repoMain, ["add", "."]);
		await runGit(repoMain, ["commit", "-m", "init"]);
		await runGit(repoMain, ["worktree", "add", "-b", "feat-ui", repoFeat]);

		const cliPath = join(import.meta.dir, "..", "src", "cli.ts");
		const port = 18345 + Math.floor(Math.random() * 500);

		const procMain = Bun.spawn(
			["bun", cliPath, "dev", "--port", String(port), "--data-dir", sharedDataDir],
			{ cwd: repoMain, stdout: "pipe", stderr: "pipe" },
		);

		let procFeat: ReturnType<typeof Bun.spawn> | null = null;
		try {
			const mainOut = await waitForLine(procMain.stdout, "cakebase dev (daemon)");
			expect(mainOut).toContain(`branch=main`);
			expect(mainOut).toContain(`http://main.localhost:${port}`);

			procFeat = Bun.spawn(
				["bun", cliPath, "dev", "--port", String(port), "--data-dir", sharedDataDir],
				{ cwd: repoFeat, stdout: "pipe", stderr: "pipe" },
			);
			const featOut = await waitForLine(
				procFeat.stdout as ReadableStream<Uint8Array>,
				"cakebase dev (client)",
			);
			expect(featOut).toContain(`branch=feat-ui`);
			expect(featOut).toContain(`http://feat-ui.localhost:${port}`);

			// Confirm both worktrees are registered on the single shared daemon
			const statusRes = await fetch(`http://127.0.0.1:${port}/_daemon/status`);
			expect(statusRes.status).toBe(200);
			const statusJson = (await statusRes.json()) as {
				worktrees: Array<{ branch: string }>;
			};
			expect(statusJson.worktrees.map((w) => w.branch).sort()).toEqual(["feat-ui", "main"]);

			// Write distinct records via Host subdomain routing (zero port conflicts!)
			const createMain = await fetch(`http://127.0.0.1:${port}/v1/collections/todos`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Host: `main.localhost:${port}`,
				},
				body: JSON.stringify({ title: "Main only todo" }),
			});
			expect(createMain.status).toBe(201);

			const createFeat = await fetch(`http://127.0.0.1:${port}/v1/collections/todos`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Host: `feat-ui.localhost:${port}`,
				},
				body: JSON.stringify({ title: "Feat UI only todo" }),
			});
			expect(createFeat.status).toBe(201);

			// Verify complete DB isolation between main and feat-ui
			const listMain = (await (
				await fetch(`http://127.0.0.1:${port}/v1/collections/todos`, {
					headers: { Host: `main.localhost:${port}` },
				})
			).json()) as { data: Array<{ title: string }> };
			const listFeat = (await (
				await fetch(`http://127.0.0.1:${port}/v1/collections/todos`, {
					headers: { Host: `feat-ui.localhost:${port}` },
				})
			).json()) as { data: Array<{ title: string }> };

			expect(listMain.data.map((r) => r.title)).toEqual(["Main only todo"]);
			expect(listFeat.data.map((r) => r.title)).toEqual(["Feat UI only todo"]);

			// Client exits cleanly without killing shared daemon
			procFeat.kill("SIGTERM");
			await procFeat.exited;
			procFeat = null;

			const healthAfterClientExit = await fetch(`http://127.0.0.1:${port}/healthz`);
			expect(healthAfterClientExit.status).toBe(200);
		} finally {
			procFeat?.kill("SIGTERM");
			procMain.kill("SIGTERM");
			await Promise.all([procFeat?.exited, procMain.exited]);
		}
	});

	test("compiled standalone binary from /tmp serves embedded Admin UI with uPlot, query metrics, and live SSE logs", async () => {
		const binPath = join(import.meta.dir, "..", "..", "..", "dist", "cakebase");
		if (!existsSync(binPath)) {
			throw new Error(`Compiled binary missing at ${binPath}. Run 'bun run build:binary' first.`);
		}

		const dataDir = makeTmpDir("cb-bin-e2e-");
		const port = 18900 + Math.floor(Math.random() * 500);
		const proc = Bun.spawn(
			[
				binPath,
				"serve",
				"--role",
				"all",
				"--host",
				"127.0.0.1",
				"--port",
				String(port),
				"--data-dir",
				dataDir,
			],
			{
				cwd: tmpdir(),
				env: {
					...process.env,
					CAKEBASE_MASTER_KEY: "compiled-binary-e2e-master-key-0123456789abcdef",
				},
				stdout: "pipe",
				stderr: "pipe",
			},
		);

		try {
			await waitForLine(proc.stdout, `listening on http://127.0.0.1:${port}`);

			// 1. Verify embedded Admin UI HTML + JS (with uPlot) + CSS served from binary
			const htmlRes = await fetch(`http://127.0.0.1:${port}/_admin`);
			expect(htmlRes.status).toBe(200);
			const html = await htmlRes.text();
			expect(html).toContain("<title>Cakebase Admin</title>");

			const jsMatch = html.match(/src="(\/_admin\/assets\/[^"]+\.js)"/);
			const cssMatch = html.match(/href="(\/_admin\/assets\/[^"]+\.css)"/);
			expect(jsMatch?.[1]).toBeTruthy();
			expect(cssMatch?.[1]).toBeTruthy();

			const jsRes = await fetch(`http://127.0.0.1:${port}${jsMatch![1]}`);
			expect(jsRes.status).toBe(200);
			const jsBody = await jsRes.text();
			expect(jsBody).toContain("uPlot");

			const cssRes = await fetch(`http://127.0.0.1:${port}${cssMatch![1]}`);
			expect(cssRes.status).toBe(200);
			expect((await cssRes.text()).length).toBeGreaterThan(100);

			// 2. Subscribe to live SSE log stream
			const sseAbort = new AbortController();
			const sseRes = await fetch(`http://127.0.0.1:${port}/_admin/api/logs/stream?branch=main`, {
				signal: sseAbort.signal,
			});
			expect(sseRes.status).toBe(200);
			const reader = sseRes.body!.getReader();
			const decoder = new TextDecoder();
			let sseText = "";
			const sseRead = (async () => {
				try {
					while (true) {
						const chunk = await reader.read();
						if (chunk.done) break;
						sseText += decoder.decode(chunk.value, { stream: true });
						if (sseText.includes("binary-sse-live-ping")) {
							sseAbort.abort();
							break;
						}
					}
				} catch {
					// aborted cleanly
				}
			})();

			// 3. Ingest OTLP log and verify SSE + uPlot time-series query
			const ingest = await fetch(`http://127.0.0.1:${port}/v1/otlp/logs`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify([
					{ service: "api", level: "info", statusCode: 200, message: "binary-sse-live-ping" },
					{ service: "api", level: "error", statusCode: 500, message: "sample-error" },
				]),
			});
			expect(ingest.status).toBe(200);

			await Promise.race([sseRead, Bun.sleep(1500)]);
			sseAbort.abort();
			expect(sseText).toContain("binary-sse-live-ping");

			const queryRes = await fetch(
				`http://127.0.0.1:${port}/_admin/api/observability/query?metric=requests&branch=main`,
			);
			expect(queryRes.status).toBe(200);
			const queryJson = (await queryRes.json()) as {
				timestamps: number[];
				values: number[];
				summary: { total: number; errors: number };
			};
			expect(queryJson.summary.total).toBeGreaterThanOrEqual(2);
			expect(queryJson.summary.errors).toBeGreaterThanOrEqual(1);
			expect(queryJson.timestamps.length).toBeGreaterThan(0);

			// 4. Clean SIGTERM exit
			proc.kill("SIGTERM");
			const exitCode = await proc.exited;
			expect(exitCode).toBe(0);
		} finally {
			proc.kill("SIGTERM");
			await proc.exited;
		}
	});
});
