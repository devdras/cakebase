import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BranchManager, applyMigrations } from "@cakebase/db";
import { SecretsVault } from "@cakebase/secrets";
import { CakebaseServer } from "../src/server.ts";
import { branchTopic } from "../src/websocket.ts";

const tempDirs: string[] = [];
function makeTmpDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "cb-ws-test-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		rmSync(tempDirs.pop()!, { recursive: true, force: true });
	}
});

function waitForJsonMessage(ws: WebSocket, predicate?: (m: any) => boolean): Promise<any> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			ws.removeEventListener("message", handler);
			reject(new Error("Timed out waiting for WebSocket message"));
		}, 4000);
		const handler = (ev: MessageEvent) => {
			const parsed = JSON.parse(String(ev.data));
			if (!predicate || predicate(parsed)) {
				clearTimeout(timer);
				ws.removeEventListener("message", handler);
				resolve(parsed);
			}
		};
		ws.addEventListener("message", handler);
	});
}

function waitForOpen(ws: WebSocket): Promise<void> {
	return new Promise((resolve, reject) => {
		if (ws.readyState === WebSocket.OPEN) {
			resolve();
			return;
		}
		const timer = setTimeout(() => reject(new Error("WS open timeout")), 4000);
		ws.addEventListener("open", () => {
			clearTimeout(timer);
			resolve();
		});
		ws.addEventListener("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
	});
}

describe("Native Bun.serve WebSockets & RealtimeHub", () => {
	test("routes :param WebSocket rooms, isolates branches, and streams collection mutations to SSE + WS", async () => {
		const dataDir = makeTmpDir();
		const branches = new BranchManager({ dataDir, dialect: "sqlite" });
		await branches.initMain();
		const collections = [
			{
				name: "messages",
				fields: [{ name: "body", type: "text" as const, required: true }],
			},
		];
		const mainConn = await branches.getConnection("main");
		await applyMigrations(mainConn, collections);
		await branches.createBranch("feat-1", "main");

		const secrets = new SecretsVault({
			dbPath: join(dataDir, "secrets.db"),
			masterKey: "ws-test-master-key-0123456789abcdef",
		});

		const roomEvents: string[] = [];
		const server = new CakebaseServer({
			branchManager: branches,
			secretsVault: secrets,
			port: 0,
			collections,
			extraWebSockets: (wsRouter) => {
				wsRouter.add("/ws/rooms/:roomId", {
					open: (ws) => {
						const topic = branchTopic(ws.data.requestContext, `room:${ws.data.params.roomId}`);
						ws.subscribe(topic);
						ws.send(JSON.stringify({ type: "joined", room: ws.data.params.roomId, topic }));
					},
					message: (ws, raw) => {
						const topic = branchTopic(ws.data.requestContext, `room:${ws.data.params.roomId}`);
						const text = String(raw);
						roomEvents.push(`${ws.data.requestContext.branch}:${ws.data.params.roomId}:${text}`);
						ws.publish(topic, JSON.stringify({ type: "echo", text }));
					},
				});
			},
			onShutdown: async () => {
				secrets.close();
				await branches.closeAll();
			},
		});

		const addr = await server.start();
		const wsMain = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/rooms/lobby`);
		const wsFeat = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/rooms/lobby`, {
			headers: { "x-cakebase-branch": "feat-1" },
		} as any);
		const wsMain2 = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/rooms/lobby`);
		const wsRealtime = new WebSocket(`ws://127.0.0.1:${addr.port}/ws/realtime`);
		const sseAbort = new AbortController();

		try {
			await Promise.all([
				waitForOpen(wsMain),
				waitForOpen(wsFeat),
				waitForOpen(wsMain2),
				waitForOpen(wsRealtime),
			]);

			// Subscribe wsRealtime to main collection:messages
			const subAck = waitForJsonMessage(wsRealtime, (m) => m.type === "subscribed");
			wsRealtime.send(JSON.stringify({ action: "subscribe", channel: "collection:messages" }));
			expect((await subAck).channel).toBe("collection:messages");

			// Room broadcast on main reaches main2 but NOT feat-1
			let featGotMainMsg = false;
			wsFeat.addEventListener("message", (ev) => {
				if (String(ev.data).includes("hello-main")) featGotMainMsg = true;
			});
			const main2Echo = waitForJsonMessage(wsMain2, (m) => m.type === "echo");
			wsMain.send("hello-main");
			expect((await main2Echo).text).toBe("hello-main");
			await Bun.sleep(60);
			expect(featGotMainMsg).toBe(false);
			expect(roomEvents).toEqual(["main:lobby:hello-main"]);

			// Open SSE subscription for main messages
			const sseRes = await fetch(`http://127.0.0.1:${addr.port}/v1/realtime/collections/messages`, {
				signal: sseAbort.signal,
			});
			expect(sseRes.status).toBe(200);
			expect(sseRes.headers.get("x-accel-buffering")).toBe("no");
			const reader = sseRes.body!.getReader();
			const decoder = new TextDecoder();
			let sseText = "";
			const sseRead = (async () => {
				try {
					while (true) {
						const chunk = await reader.read();
						if (chunk.done) break;
						sseText += decoder.decode(chunk.value, { stream: true });
						if (
							sseText.includes("event: create") &&
							sseText.includes("event: update") &&
							sseText.includes("event: delete")
						) {
							sseAbort.abort();
							break;
						}
					}
				} catch {
					// aborted cleanly
				}
			})();

			const wsCreate = waitForJsonMessage(wsRealtime, (m) => m.type === "create");
			const createRes = await fetch(`http://127.0.0.1:${addr.port}/v1/collections/messages`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ body: "first!" }),
			});
			expect(createRes.status).toBe(201);
			const id = ((await createRes.json()) as { data: { id: string } }).data.id;
			expect((await wsCreate).recordId).toBe(id);

			const wsUpdate = waitForJsonMessage(wsRealtime, (m) => m.type === "update");
			const patchRes = await fetch(`http://127.0.0.1:${addr.port}/v1/collections/messages/${id}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ body: "edited!" }),
			});
			expect(patchRes.status).toBe(200);
			expect((await wsUpdate).record.body).toBe("edited!");

			const wsDelete = waitForJsonMessage(wsRealtime, (m) => m.type === "delete");
			const delRes = await fetch(`http://127.0.0.1:${addr.port}/v1/collections/messages/${id}`, {
				method: "DELETE",
			});
			expect(delRes.status).toBe(200);
			expect((await wsDelete).recordId).toBe(id);

			await Promise.race([sseRead, Bun.sleep(1500)]);
			expect(sseText).toContain("event: create");
			expect(sseText).toContain("event: update");
			expect(sseText).toContain("event: delete");
			expect(sseText).toContain("edited!");
		} finally {
			sseAbort.abort();
			wsMain.close();
			wsFeat.close();
			wsMain2.close();
			wsRealtime.close();
			await server.stop();
		}
	});
});
