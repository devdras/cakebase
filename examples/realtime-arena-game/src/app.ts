import { join } from "node:path";
import {
	type CakebaseInstance,
	type CollectionSchema,
	type CreateCakebaseOptions,
	branchTopic,
	createCakebase,
	defineWorkflow,
	insertRecord,
	listRecords,
	updateRecord,
} from "@cakebase/core";
import {
	type BalanceConfig,
	GameRoom,
	type MatchSummary,
	computeRank,
	defaultBalance,
} from "./game-engine.ts";
import { renderArenaHtml } from "./ui.ts";

export const ARENA_COLLECTIONS: CollectionSchema[] = [
	{
		name: "matches",
		fields: [
			{ name: "room_id", type: "text", required: true },
			{ name: "winner_name", type: "text", required: true },
			{ name: "winner_score", type: "integer", required: true },
			{ name: "players_json", type: "text", required: true },
			{ name: "ended_at", type: "text", required: true },
		],
		indexes: [{ name: "idx_matches_room_id", fields: ["room_id"] }],
	},
	{
		name: "leaderboard",
		fields: [
			{ name: "player_name", type: "text", required: true, unique: true },
			{ name: "xp", type: "integer", required: true, defaultValue: 0 },
			{ name: "wins", type: "integer", required: true, defaultValue: 0 },
			{ name: "best_score", type: "integer", required: true, defaultValue: 0 },
			{ name: "rank", type: "text", required: true, defaultValue: "Rookie" },
		],
		indexes: [{ name: "idx_leaderboard_player_name", fields: ["player_name"], unique: true }],
	},
];

const BALANCE_FLAG_KEYS = new Set(["player_speed", "orb_points", "dash_cooldown_ms"]);
const BALANCE_CACHE_TTL_MS = 5_000;

interface CachedBalance {
	value: BalanceConfig;
	expiresAt: number;
}

interface RoomEntry {
	room: GameRoom;
	branch: string;
	tenantId: string;
}

export interface CreateArenaGameOptions extends Omit<CreateCakebaseOptions, "collections"> {
	/** Tick interval in milliseconds (defaults to 33ms / ~30Hz). Set to 0 to disable auto-loop. */
	tickIntervalMs?: number;
}

export interface ArenaGameInstance extends CakebaseInstance {
	gameRooms: Map<string, GameRoom>;
	getBalance(branch?: string, tenantId?: string, forceRefresh?: boolean): Promise<BalanceConfig>;
	stepAllRooms(dtSec?: number): Promise<void>;
	broadcastRoom(roomId: string): void;
}

interface PostMatchRewardsInput {
	summary: MatchSummary;
}

function asPositiveNumber(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export async function createArenaGame(
	opts: CreateArenaGameOptions = {},
): Promise<ArenaGameInstance> {
	const {
		tickIntervalMs = Math.round(1000 / 30),
		extraRoutes,
		extraWebSockets,
		workflows: extraWorkflows,
		...cakebaseOpts
	} = opts;

	const roomEntries = new Map<string, RoomEntry>();
	const gameRooms = new Map<string, GameRoom>();
	const balanceCache = new Map<string, CachedBalance>();

	let instanceRef: CakebaseInstance | null = null;

	const postMatchRewards = defineWorkflow<
		PostMatchRewardsInput,
		{ matchId: string; updatedPlayers: number }
	>({
		name: "postMatchRewards",
		description: "Persist match history and award leaderboard XP and ranks.",
		steps: ["save_match", "award_xp"],
		async run(ctx, step) {
			const summary = ctx.input.summary;
			const conn = await instanceRef!.branches.getConnection(ctx.branch);

			const savedMatch = await step.run("save_match", async () => {
				return insertRecord(conn, "matches", ctx.tenantId, {
					room_id: summary.roomId,
					winner_name: summary.winnerName,
					winner_score: summary.winnerScore,
					players_json: JSON.stringify(summary.players),
					ended_at: summary.endedAt,
				});
			});

			const awarded = await step.run("award_xp", async () => {
				const existingRows = await listRecords(conn, "leaderboard", ctx.tenantId);
				const byName = new Map<string, Record<string, unknown>>();
				for (const row of existingRows) {
					if (typeof row.player_name === "string") {
						byName.set(row.player_name, row);
					}
				}

				let updatedPlayers = 0;
				for (const player of summary.players) {
					const isWinner =
						player.name === summary.winnerName && player.score === summary.winnerScore;
					const earnedXp = Math.max(0, player.score) + (isWinner ? 50 : 15);
					const existing = byName.get(player.name);

					if (existing && typeof existing.id === "string") {
						const prevXp = typeof existing.xp === "number" ? existing.xp : 0;
						const prevWins = typeof existing.wins === "number" ? existing.wins : 0;
						const prevBest = typeof existing.best_score === "number" ? existing.best_score : 0;
						const nextXp = prevXp + earnedXp;
						const nextWins = prevWins + (isWinner ? 1 : 0);
						const nextBest = Math.max(prevBest, player.score);
						await updateRecord(conn, "leaderboard", ctx.tenantId, existing.id, {
							xp: nextXp,
							wins: nextWins,
							best_score: nextBest,
							rank: computeRank(nextXp),
						});
					} else {
						await insertRecord(conn, "leaderboard", ctx.tenantId, {
							player_name: player.name,
							xp: earnedXp,
							wins: isWinner ? 1 : 0,
							best_score: player.score,
							rank: computeRank(earnedXp),
						});
					}
					updatedPlayers++;
				}

				return { updatedPlayers };
			});

			return {
				matchId: typeof savedMatch.id === "string" ? savedMatch.id : "",
				updatedPlayers: awarded.updatedPlayers,
			};
		},
	});

	const getBalance = async (
		branch = "main",
		tenantId = "default",
		forceRefresh = false,
	): Promise<BalanceConfig> => {
		const cacheKey = `${branch}:${tenantId}`;
		const now = Date.now();
		if (!forceRefresh) {
			const cached = balanceCache.get(cacheKey);
			if (cached && cached.expiresAt > now) {
				return { ...cached.value };
			}
		}

		const defaults = defaultBalance();
		if (!instanceRef) {
			return defaults;
		}

		const conn = await instanceRef.branches.getConnection(branch);
		const [speedEval, pointsEval, dashEval] = await Promise.all([
			instanceRef.product.evaluateFlag(conn, { tenantId, branch, key: "player_speed" }),
			instanceRef.product.evaluateFlag(conn, { tenantId, branch, key: "orb_points" }),
			instanceRef.product.evaluateFlag(conn, { tenantId, branch, key: "dash_cooldown_ms" }),
		]);

		const resolved: BalanceConfig = {
			playerSpeed: asPositiveNumber(speedEval?.value, defaults.playerSpeed),
			orbPoints: asPositiveNumber(pointsEval?.value, defaults.orbPoints),
			dashCooldownMs: asPositiveNumber(dashEval?.value, defaults.dashCooldownMs),
		};

		balanceCache.set(cacheKey, {
			value: resolved,
			expiresAt: now + BALANCE_CACHE_TTL_MS,
		});
		return { ...resolved };
	};

	const getOrCreateRoom = async (
		roomId: string,
		branch: string,
		tenantId: string,
	): Promise<RoomEntry> => {
		let entry = roomEntries.get(roomId);
		if (!entry) {
			const balance = await getBalance(branch, tenantId);
			const room = new GameRoom(roomId, balance);
			entry = { room, branch, tenantId };
			roomEntries.set(roomId, entry);
			gameRooms.set(roomId, room);
		}
		return entry;
	};

	const broadcastRoom = (roomId: string): void => {
		if (!instanceRef) return;
		const entry = roomEntries.get(roomId);
		if (!entry) return;
		const topic = branchTopic({ branch: entry.branch, tenantId: entry.tenantId }, `game:${roomId}`);
		instanceRef.server.publish(topic, JSON.stringify(entry.room.getSnapshot()));
	};

	const instance = await createCakebase({
		dataDir: join(process.cwd(), ".cakebase"),
		hostname: "127.0.0.1",
		port: 8095,
		...cakebaseOpts,
		collections: ARENA_COLLECTIONS,
		workflows: [postMatchRewards, ...(extraWorkflows ?? [])],
		extraRoutes(router) {
			router.add(
				"GET",
				"/",
				() =>
					new Response(renderArenaHtml(), {
						status: 200,
						headers: { "content-type": "text/html; charset=utf-8" },
					}),
				{ roles: ["api", "all"], tag: "arena" },
			);

			router.add(
				"GET",
				"/api/balance",
				async (ctx) => {
					const balance = await getBalance(ctx.requestContext.branch, ctx.requestContext.tenantId);
					return new Response(JSON.stringify({ balance }), {
						headers: { "content-type": "application/json; charset=utf-8" },
					});
				},
				{ roles: ["api", "all"], tag: "arena" },
			);

			router.add(
				"GET",
				"/api/leaderboard",
				async (ctx) => {
					const conn = await instance.branches.getConnection(ctx.requestContext.branch);
					const rows = await listRecords(conn, "leaderboard", ctx.requestContext.tenantId);
					rows.sort((a, b) => {
						const xpDiff =
							(typeof b.xp === "number" ? b.xp : 0) - (typeof a.xp === "number" ? a.xp : 0);
						if (xpDiff !== 0) return xpDiff;
						return (
							(typeof b.best_score === "number" ? b.best_score : 0) -
							(typeof a.best_score === "number" ? a.best_score : 0)
						);
					});
					return new Response(JSON.stringify({ leaderboard: rows }), {
						headers: { "content-type": "application/json; charset=utf-8" },
					});
				},
				{ roles: ["api", "all"], tag: "arena" },
			);

			router.add(
				"GET",
				"/api/matches",
				async (ctx) => {
					const conn = await instance.branches.getConnection(ctx.requestContext.branch);
					const rows = await listRecords(conn, "matches", ctx.requestContext.tenantId);
					rows.sort((a, b) => String(b.ended_at ?? "").localeCompare(String(a.ended_at ?? "")));
					return new Response(JSON.stringify({ matches: rows }), {
						headers: { "content-type": "application/json; charset=utf-8" },
					});
				},
				{ roles: ["api", "all"], tag: "arena" },
			);

			extraRoutes?.(router);
		},
		extraWebSockets(wsRouter) {
			wsRouter.add("/ws/game/:roomId", {
				async open(ws) {
					const roomId = ws.data.params.roomId ?? "arena-1";
					const playerId = crypto.randomUUID().slice(0, 8);
					ws.data.state.playerId = playerId;
					ws.data.state.roomId = roomId;

					const { branch, tenantId } = ws.data.requestContext;
					const topic = branchTopic({ branch, tenantId }, `game:${roomId}`);
					ws.subscribe(topic);

					const entry = await getOrCreateRoom(roomId, branch, tenantId);
					const freshBalance = await getBalance(branch, tenantId);
					entry.room.updateBalance(freshBalance);

					ws.send(
						JSON.stringify({
							type: "welcome",
							playerId,
							roomId,
							balance: entry.room.balance,
						}),
					);
					ws.send(JSON.stringify(entry.room.getSnapshot()));
				},

				async message(ws, rawMessage) {
					const text = typeof rawMessage === "string" ? rawMessage : rawMessage.toString("utf8");
					let msg: unknown;
					try {
						msg = JSON.parse(text);
					} catch {
						return;
					}
					if (!isRecord(msg) || typeof msg.type !== "string") return;

					const roomId = String(ws.data.state.roomId ?? ws.data.params.roomId ?? "arena-1");
					const playerId = String(ws.data.state.playerId ?? "");
					const { branch, tenantId } = ws.data.requestContext;
					const entry = await getOrCreateRoom(roomId, branch, tenantId);
					const topic = branchTopic({ branch, tenantId }, `game:${roomId}`);

					if (msg.type === "ping") {
						ws.send(
							JSON.stringify({
								type: "pong",
								clientTs: msg.clientTs,
								serverTs: Date.now(),
							}),
						);
						return;
					}

					if (msg.type === "join") {
						const name = typeof msg.name === "string" ? msg.name : `Pilot-${playerId.slice(0, 4)}`;
						const spectate = msg.spectate === true;
						if (entry.room.ended) {
							entry.room.resetMatch();
						}
						entry.room.join(playerId, name, spectate);
						instance.server.publish(topic, JSON.stringify(entry.room.getSnapshot()));
						return;
					}

					if (msg.type === "input") {
						const dx = typeof msg.dx === "number" ? msg.dx : 0;
						const dy = typeof msg.dy === "number" ? msg.dy : 0;
						const dash = msg.dash === true;
						entry.room.setInput(playerId, { dx, dy, dash });
						return;
					}

					if (msg.type === "end_match") {
						if (entry.room.ended) return;
						const summary = entry.room.endMatch();
						const run = await instance.workflows.trigger(
							"postMatchRewards",
							{ summary },
							{ branch, tenantId },
						);
						instance.server.publish(
							topic,
							JSON.stringify({
								type: "match_ended",
								roomId,
								summary,
								runId: run.id,
							}),
						);
						instance.server.publish(topic, JSON.stringify(entry.room.getSnapshot()));
					}
				},

				close(ws) {
					const roomId = String(ws.data.state.roomId ?? ws.data.params.roomId ?? "arena-1");
					const playerId = String(ws.data.state.playerId ?? "");
					const entry = roomEntries.get(roomId);
					if (!entry) return;
					entry.room.leave(playerId);
					if (entry.room.isEmpty && entry.room.ended) {
						roomEntries.delete(roomId);
						gameRooms.delete(roomId);
						return;
					}
					broadcastRoom(roomId);
				},
			});

			extraWebSockets?.(wsRouter);
		},
	});

	instanceRef = instance;

	// Pre-seed OpenFeature game-balance flags on main if missing.
	const mainConn = await instance.branches.getConnection("main");
	const existingFlags = await instance.product.listFlags(mainConn, "default", "main");
	const existingKeys = new Set(existingFlags.map((f) => f.key));
	const defaults = defaultBalance();
	const seedDefs = [
		{
			key: "player_speed",
			defaultValue: defaults.playerSpeed,
			description: "Base player movement speed in px/sec",
		},
		{
			key: "orb_points",
			defaultValue: defaults.orbPoints,
			description: "Points awarded per collected orb",
		},
		{
			key: "dash_cooldown_ms",
			defaultValue: defaults.dashCooldownMs,
			description: "Cooldown between Spacebar dashes in milliseconds",
		},
	];
	for (const def of seedDefs) {
		if (!existingKeys.has(def.key)) {
			await instance.product.setFlag(mainConn, {
				tenantId: "default",
				key: def.key,
				valueType: "number",
				defaultValue: def.defaultValue,
				description: def.description,
				enabled: true,
			});
		}
	}

	// Invalidate balance cache immediately on OpenFeature flag updates.
	const unsubFlags = instance.product.invalidationBus.subscribe((event) => {
		if (event.key && !BALANCE_FLAG_KEYS.has(event.key)) return;
		const eventBranch = event.branch ?? "main";
		const eventTenant = event.tenantId ?? "default";
		balanceCache.delete(`${eventBranch}:${eventTenant}`);
		balanceCache.delete("main:default");

		void (async () => {
			for (const [roomId, entry] of roomEntries) {
				if (entry.branch === eventBranch || eventBranch === "main") {
					const updated = await getBalance(entry.branch, entry.tenantId, true);
					entry.room.updateBalance(updated);
					broadcastRoom(roomId);
				}
			}
		})();
	});

	let lastStepMs = Date.now();
	const stepAllRooms = async (overrideDtSec?: number): Promise<void> => {
		const now = Date.now();
		const dtSec = overrideDtSec ?? Math.min(0.1, Math.max(0.001, (now - lastStepMs) / 1000));
		lastStepMs = now;

		for (const [roomId, entry] of roomEntries) {
			if (entry.room.ended || entry.room.isEmpty) continue;
			const balance = await getBalance(entry.branch, entry.tenantId);
			entry.room.updateBalance(balance);
			entry.room.step(dtSec);
			broadcastRoom(roomId);
		}
	};

	let tickTimer: ReturnType<typeof setInterval> | null = null;
	const origStart = instance.start.bind(instance);
	const origStop = instance.stop.bind(instance);

	return {
		...instance,
		gameRooms,
		getBalance,
		stepAllRooms,
		broadcastRoom,
		async start() {
			const addr = await origStart();
			if (tickIntervalMs > 0 && !tickTimer) {
				lastStepMs = Date.now();
				tickTimer = setInterval(() => {
					void stepAllRooms();
				}, tickIntervalMs);
			}
			return addr;
		},
		async stop(timeoutMs?: number) {
			if (tickTimer) {
				clearInterval(tickTimer);
				tickTimer = null;
			}
			unsubFlags();
			await origStop(timeoutMs);
		},
	};
}
