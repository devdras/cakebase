import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockClamdServer } from "@cakebase/storage";
import { z } from "zod";
import { createCakebase, defineRpc, defineWorkflow } from "../src/index.ts";

// Valid 4x4 red PNG (base64)
const VALID_PNG_BYTES = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP8z4AATAxEcQAz0AEJ32R1/QAAAABJRU5ErkJggg==",
	"base64",
);

const tempDirs: string[] = [];
function makeTmpDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cb-phase2-e2e-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

describe("Phase 2 HTTP E2E integration", () => {
	test("auth + RLS, quarantine -> clamd -> Bun.Image WebP render, RPC, and durable workflow sleep", async () => {
		const dataDir = makeTmpDir();
		const clamd = createMockClamdServer({ port: 0 });
		let step1Runs = 0;

		const app = await createCakebase({
			mode: "library",
			dataDir,
			masterKey: "phase2-e2e-master-key-0123456789abcdef",
			clamAv: { host: "127.0.0.1", port: clamd.port, timeoutMs: 5000 },
			collections: [
				{
					name: "notes",
					fields: [
						{ name: "title", type: "text", required: true },
						{ name: "owner_id", type: "text", required: true },
					],
					rls: {
						read: "row.owner_id == auth.userId || hasRole('admin')",
						write: "input.owner_id == auth.userId || hasRole('admin')",
						delete: "row.owner_id == auth.userId || hasRole('admin')",
					},
				},
			],
			rpcs: [
				defineRpc({
					name: "echoUpper",
					input: z.object({ text: z.string().min(1) }),
					output: z.object({ upper: z.string() }),
					risk: "read",
					handler: async ({ text }) => ({ upper: text.toUpperCase() }),
				}),
			],
			workflows: [
				defineWorkflow({
					name: "sleepyJob",
					input: z.object({ label: z.string() }),
					run: async (ctx, step) => {
						const input = ctx.input as { label: string };
						const first = await step.run("s1", async () => {
							step1Runs++;
							return `done:${input.label}`;
						});
						await step.sleep("wait", 60);
						const second = await step.run("s2", async () => `${first}->resumed`);
						return { result: second };
					},
				}),
			],
		});

		try {
			// 1. Register two users and verify RLS allow/deny
			const regAlice = await app.fetch(
				new Request("http://127.0.0.1/v1/auth/register", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ email: "alice@example.com", password: "Password123!" }),
				}),
			);
			expect(regAlice.status).toBe(201);
			const aliceAuth = (await regAlice.json()) as {
				user: { id: string };
				accessToken: string;
			};

			const regBob = await app.fetch(
				new Request("http://127.0.0.1/v1/auth/register", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ email: "bob@example.com", password: "Password123!" }),
				}),
			);
			expect(regBob.status).toBe(201);
			const bobAuth = (await regBob.json()) as {
				user: { id: string };
				accessToken: string;
			};

			const createAliceNote = await app.fetch(
				new Request("http://127.0.0.1/v1/collections/notes", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${aliceAuth.accessToken}`,
					},
					body: JSON.stringify({ title: "Alice secret", owner_id: aliceAuth.user.id }),
				}),
			);
			expect(createAliceNote.status).toBe(201);
			const noteId = ((await createAliceNote.json()) as { data: { id: string } }).data.id;

			// Bob cannot write as Alice (403) or read Alice's note (403)
			const spoofWrite = await app.fetch(
				new Request("http://127.0.0.1/v1/collections/notes", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						Authorization: `Bearer ${bobAuth.accessToken}`,
					},
					body: JSON.stringify({ title: "Spoof", owner_id: aliceAuth.user.id }),
				}),
			);
			expect(spoofWrite.status).toBe(403);

			const bobRead = await app.fetch(
				new Request(`http://127.0.0.1/v1/collections/notes/${noteId}`, {
					headers: { Authorization: `Bearer ${bobAuth.accessToken}` },
				}),
			);
			expect(bobRead.status).toBe(403);

			const aliceRead = await app.fetch(
				new Request(`http://127.0.0.1/v1/collections/notes/${noteId}`, {
					headers: { Authorization: `Bearer ${aliceAuth.accessToken}` },
				}),
			);
			expect(aliceRead.status).toBe(200);

			// 2. Storage upload PNG -> quarantine 423 -> mock clamd scan -> clean -> WebP render
			const uploadRes = await app.fetch(
				new Request("http://127.0.0.1/v1/storage/upload/avatars/pic.png", {
					method: "POST",
					headers: { "Content-Type": "image/png" },
					body: VALID_PNG_BYTES,
				}),
			);
			expect(uploadRes.status).toBe(201);

			const blockedRes = await app.fetch(
				new Request("http://127.0.0.1/v1/storage/objects/avatars/pic.png"),
			);
			expect(blockedRes.status).toBe(423);

			const scanRes = await app.fetch(
				new Request("http://127.0.0.1/v1/storage/scan/avatars/pic.png", {
					method: "POST",
				}),
			);
			expect(scanRes.status).toBe(200);
			const scanJson = (await scanRes.json()) as { meta: { scanStatus: string } };
			expect(scanJson.meta.scanStatus).toBe("clean");

			const sig = app.storage.signRenderUrl({
				bucket: "avatars",
				path: "pic.png",
				width: 64,
			});
			const renderRes = await app.fetch(
				new Request(`http://127.0.0.1/v1/storage/render/avatars/pic.png?w=64&sig=${sig}`, {
					headers: { Accept: "image/webp" },
				}),
			);
			expect(renderRes.status).toBe(200);
			expect(renderRes.headers.get("content-type")).toBe("image/webp");
			const webpBytes = new Uint8Array(await renderRes.arrayBuffer());
			expect(Buffer.from(webpBytes.slice(0, 4)).toString("ascii")).toBe("RIFF");

			// 3. RPC execution
			const rpcRes = await app.fetch(
				new Request("http://127.0.0.1/v1/rpc/echoUpper", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ text: "cakebase" }),
				}),
			);
			expect(rpcRes.status).toBe(200);
			expect(await rpcRes.json()).toEqual({ ok: true, result: { upper: "CAKEBASE" } });

			// 4. Durable workflow trigger + step.sleep + resume with step 1 run once
			const wfRes = await app.fetch(
				new Request("http://127.0.0.1/v1/workflows/sleepyJob/trigger", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ label: "batch1" }),
				}),
			);
			expect(wfRes.status).toBe(202);
			const wfJson = (await wfRes.json()) as { run: { id: string } };

			// First tick runs s1 and suspends at step.sleep("wait", 60)
			await app.queue.tick();
			const sleepingRun = await app.workflows.getRun(wfJson.run.id);
			expect(sleepingRun?.status).toBe("sleeping");
			expect(step1Runs).toBe(1);

			await Bun.sleep(90);
			// Second tick resumes past sleep without re-running s1
			await app.queue.tick();
			const completedRun = await app.workflows.getRun(wfJson.run.id);
			expect(completedRun?.status).toBe("completed");
			expect(completedRun?.output).toEqual({ result: "done:batch1->resumed" });
			expect(step1Runs).toBe(1);
		} finally {
			await app.stop();
			clamd.stop();
		}
	});
});
