import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ArenaGameInstance, createArenaGame } from "../src/app.ts";
import type { RoomSnapshot } from "../src/game-engine.ts";

interface WsClient {
	ws: WebSocket;
	messages: Array<Record<string, unknown>>;
	playerId: string;
	waitFor(
		predicate: (msg: Record<string, unknown>) => boolean,
		timeoutMs?: number,
	): Promise<Record<string, unknown>>;
	send(payload: Record<string, unknown>): void;
	close(): Promise<void>;
}

function connectWs(url: string): Promise<WsClient> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url);
		const messages: Array<Record<string, unknown>> = [];
		const waiters: Array<{
			predicate: (msg: Record<string, unknown>) => boolean;
			resolve: (msg: Record<string, unknown>) => void;
			timer: ReturnType<typeof setTimeout>;
		}> = [];
		let playerId = "";

		const client: WsClient = {
			ws,
			messages,
			get playerId() {
				return playerId;
			},
			waitFor(predicate, timeoutMs = 4_000) {
				const existing = messages.find(predicate);
				if (existing) return Promise.resolve(existing);
				return new Promise((res, rej) => {
					const timer = setTimeout(() => {
						rej(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
					}, timeoutMs);
					waiters.push({ predicate, resolve: res, timer });
				});
			},
			send(payload) {
				ws.send(JSON.stringify(payload));
			},
			close() {
				return new Promise((res) => {
					if (ws.readyState === WebSocket.CLOSED) {
						res();
						return;
					}
					ws.addEventListener("close", () => res(), { once: true });
					ws.close();
				});
			},
		};

		ws.addEventListener("message", (event) => {
			let msg: Record<string, unknown>;
			try {
				msg = JSON.parse(String(event.data)) as Record<string, unknown>;
			} catch {
				return;
			}
			if (msg.type === "welcome" && typeof msg.playerId === "string") {
				playerId = msg.playerId;
			}
			messages.push(msg);
			for (let i = waiters.length - 1; i >= 0; i--) {
				const waiter = waiters[i]!;
				if (waiter.predicate(msg)) {
					clearTimeout(waiter.timer);
					waiters.splice(i, 1);
					waiter.resolve(msg);
				}
			}
		});

		ws.addEventListener("open", () => {
			client
				.waitFor((m) => m.type === "welcome")
				.then(() => resolve(client))
				.catch(reject);
		});
		ws.addEventListener("error", () => reject(new Error("WebSocket connection failed")));
	});
}

describe("Neon Orb Arena (realtime multiplayer E2E)", () => {
	let arena: ArenaGameInstance | null = null;
	let tempDir = "";

	afterEach(async () => {
		if (arena) {
			await arena.stop();
			arena = null;
		}
		if (tempDir) {
			rmSync(tempDir, { recursive: true, force: true });
			tempDir = "";
		}
	});

	it("handles 2 live WS clients, live OpenFeature orb_points update, and durable postMatchRewards workflow", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "cakebase-arena-test-"));
		arena = await createArenaGame({
			dataDir: tempDir,
			port: 0,
			hostname: "127.0.0.1",
			tickIntervalMs: 0, // deterministic stepping in test
		});

		const addr = await arena.start();
		const wsUrl = `${addr.url.replace(/^http/, "ws")}/ws/game/arena-1`;

		// Serve the game UI cleanly
		const uiRes = await fetch(`${addr.url}/`);
		expect(uiRes.status).toBe(200);
		const uiHtml = await uiRes.text();
		expect(uiHtml).toContain("Neon Orb Arena");
		expect(uiHtml).toContain("navigator.sendBeacon");

		// Connect 2 live WebSocket clients
		const c1 = await connectWs(wsUrl);
		const c2 = await connectWs(wsUrl);

		c1.send({ type: "join", name: "Nova" });
		c2.send({ type: "join", name: "Echo" });

		const joinedState = (await c1.waitFor(
			(m) => m.type === "state" && Array.isArray(m.players) && m.players.length === 2,
		)) as unknown as RoomSnapshot;
		expect(joinedState.players.length).toBe(2);

		// Verify ping/pong
		c1.send({ type: "ping", clientTs: 1234 });
		const pong = await c1.waitFor((m) => m.type === "pong");
		expect(pong.clientTs).toBe(1234);
		expect(typeof pong.serverTs).toBe("number");

		const room = arena.gameRooms.get("arena-1");
		expect(room).toBeDefined();
		room!.autoSpawnOrbs = false;
		room!.clearOrbs();

		const p1Before = room!.players.get(c1.playerId)!;
		const p2Before = room!.players.get(c2.playerId)!;
		const startX1 = p1Before.x;
		const startY2 = p2Before.y;

		// Place deterministic orb directly in player 1's path (+X)
		room!.spawnOrb({ id: "det-orb-1", x: startX1 + 24, y: p1Before.y });

		// Send WASD movement inputs over live WebSockets
		c1.send({ type: "input", dx: 1, dy: 0 });
		c2.send({ type: "input", dx: 0, dy: 1 });
		const deadline = Date.now() + 2_000;
		while (Date.now() < deadline) {
			if (
				room!.players.get(c1.playerId)?.input.dx === 1 &&
				room!.players.get(c2.playerId)?.input.dy === 1
			) {
				break;
			}
			await Bun.sleep(10);
		}
		expect(room!.players.get(c1.playerId)?.input.dx).toBe(1);
		expect(room!.players.get(c2.playerId)?.input.dy).toBe(1);

		const prevTick = room!.tick;
		await arena.stepAllRooms(0.15);

		const afterFirstStep = (await c1.waitFor(
			(m) => m.type === "state" && Number(m.tick) > prevTick,
		)) as unknown as RoomSnapshot;

		const p1After1 = afterFirstStep.players.find((p) => p.id === c1.playerId)!;
		const p2After1 = afterFirstStep.players.find((p) => p.id === c2.playerId)!;

		expect(p1After1.x).toBeGreaterThan(startX1);
		expect(p2After1.y).toBeGreaterThan(startY2);
		expect(p1After1.score).toBe(10);

		// Flip orb_points live to 25 via POST /_admin/api/flags (zero restart!)
		const flagRes = await fetch(`${addr.url}/_admin/api/flags`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				key: "orb_points",
				valueType: "number",
				defaultValue: 25,
				enabled: true,
			}),
		});
		expect(flagRes.status).toBe(200);

		// Wait for invalidation bus to broadcast updated balance to connected clients
		const updatedBalanceState = (await c1.waitFor(
			(m) =>
				m.type === "state" &&
				typeof m.balance === "object" &&
				m.balance !== null &&
				(m.balance as { orbPoints?: number }).orbPoints === 25,
		)) as unknown as RoomSnapshot;
		expect(updatedBalanceState.balance.orbPoints).toBe(25);

		// Place second deterministic orb in player 1's path and collect it
		const p1Mid = room!.players.get(c1.playerId)!;
		room!.spawnOrb({ id: "det-orb-2", x: p1Mid.x + 22, y: p1Mid.y });

		const tickBefore2 = room!.tick;
		await arena.stepAllRooms(0.15);

		const afterSecondStep = (await c1.waitFor(
			(m) => m.type === "state" && Number(m.tick) > tickBefore2,
		)) as unknown as RoomSnapshot;
		const p1After2 = afterSecondStep.players.find((p) => p.id === c1.playerId)!;
		expect(p1After2.score).toBe(35); // 10 + 25

		// End match -> triggers durable postMatchRewards workflow
		c1.send({ type: "end_match" });
		const matchEnded = await c1.waitFor((m) => m.type === "match_ended");
		expect(typeof matchEnded.runId).toBe("string");

		// Tick workflow queue until postMatchRewards completes
		await arena.workflows.tick();
		await arena.workflows.tick();

		const run = await arena.workflows.getRun(String(matchEnded.runId));
		expect(run?.status).toBe("completed");

		// Verify matches & leaderboard persisted
		const matchesRes = await fetch(`${addr.url}/api/matches`);
		expect(matchesRes.status).toBe(200);
		const matchesData = (await matchesRes.json()) as {
			matches: Array<{ room_id: string; winner_name: string; winner_score: number }>;
		};
		expect(matchesData.matches.length).toBe(1);
		expect(matchesData.matches[0]?.room_id).toBe("arena-1");
		expect(matchesData.matches[0]?.winner_name).toBe("Nova");
		expect(matchesData.matches[0]?.winner_score).toBe(35);

		const lbRes = await fetch(`${addr.url}/api/leaderboard`);
		expect(lbRes.status).toBe(200);
		const lbData = (await lbRes.json()) as {
			leaderboard: Array<{
				player_name: string;
				xp: number;
				wins: number;
				best_score: number;
				rank: string;
			}>;
		};
		const nova = lbData.leaderboard.find((r) => r.player_name === "Nova");
		const echo = lbData.leaderboard.find((r) => r.player_name === "Echo");

		expect(nova).toBeDefined();
		expect(nova?.wins).toBe(1);
		expect(nova?.best_score).toBe(35);
		expect(nova?.xp).toBe(85); // 35 score + 50 winner bonus
		expect(nova?.rank).toBe("Rookie");

		expect(echo).toBeDefined();
		expect(echo?.wins).toBe(0);
		expect(echo?.xp).toBe(15); // participation XP
		expect(echo?.rank).toBe("Rookie");

		await c1.close();
		await c2.close();
	});
});
