export const ARENA_WIDTH = 800;
export const ARENA_HEIGHT = 500;
export const PLAYER_RADIUS = 18;
export const ORB_RADIUS = 10;
export const DASH_SPEED_MULTIPLIER = 2.6;
export const DASH_DURATION_MS = 180;
export const MAX_ORBS = 6;

export interface BalanceConfig {
	playerSpeed: number;
	orbPoints: number;
	dashCooldownMs: number;
}

export function defaultBalance(): BalanceConfig {
	return {
		playerSpeed: 220,
		orbPoints: 10,
		dashCooldownMs: 1500,
	};
}

export function computeRank(xp: number): "Rookie" | "Challenger" | "Legend" {
	if (xp >= 300) return "Legend";
	if (xp >= 100) return "Challenger";
	return "Rookie";
}

export interface PlayerInput {
	dx: number;
	dy: number;
	dash?: boolean;
}

export interface PlayerState {
	id: string;
	name: string;
	x: number;
	y: number;
	vx: number;
	vy: number;
	color: string;
	score: number;
	orbsCollected: number;
	dashRemainingMs: number;
	dashCooldownRemainingMs: number;
	input: { dx: number; dy: number; dashQueued: boolean };
}

export interface OrbState {
	id: string;
	x: number;
	y: number;
	color: string;
	valueMultiplier: number;
}

export interface ScoreboardEntry {
	id: string;
	name: string;
	color: string;
	score: number;
	orbsCollected: number;
}

export interface RoomSnapshot {
	type: "state";
	roomId: string;
	tick: number;
	ended: boolean;
	width: number;
	height: number;
	players: Array<{
		id: string;
		name: string;
		x: number;
		y: number;
		vx: number;
		vy: number;
		color: string;
		score: number;
		orbsCollected: number;
		dashRemainingMs: number;
		dashCooldownRemainingMs: number;
	}>;
	orbs: OrbState[];
	balance: BalanceConfig;
	scoreboard: ScoreboardEntry[];
	spectatorCount: number;
}

export interface MatchSummary {
	roomId: string;
	winnerName: string;
	winnerScore: number;
	players: Array<{
		id: string;
		name: string;
		score: number;
		orbsCollected: number;
	}>;
	endedAt: string;
}

export interface SpawnOrbOptions {
	id?: string;
	x?: number;
	y?: number;
	color?: string;
	valueMultiplier?: number;
}

const NEON_PLAYER_COLORS = ["#00f5d4", "#ff4d9d", "#7b61ff", "#ffd166", "#00bbf9", "#ff9f1c"];
const NEON_ORB_COLORS = ["#f9f871", "#00f5d4", "#ff6ec7", "#64dfdf", "#ffbe0b"];

function clamp(value: number, min: number, max: number): number {
	if (value < min) return min;
	if (value > max) return max;
	return value;
}

function round2(n: number): number {
	return Math.round(n * 100) / 100;
}

export class GameRoom {
	readonly roomId: string;
	readonly players = new Map<string, PlayerState>();
	readonly orbs = new Map<string, OrbState>();
	readonly spectators = new Set<string>();

	tick = 0;
	ended = false;
	autoSpawnOrbs = true;
	balance: BalanceConfig;

	private colorIndex = 0;
	private orbCounter = 0;

	constructor(roomId: string, balance?: Partial<BalanceConfig>) {
		this.roomId = roomId;
		this.balance = {
			...defaultBalance(),
			...balance,
		};
		for (let i = 0; i < MAX_ORBS; i++) {
			this.spawnOrb();
		}
	}

	updateBalance(next: Partial<BalanceConfig>): void {
		if (
			typeof next.playerSpeed === "number" &&
			Number.isFinite(next.playerSpeed) &&
			next.playerSpeed > 0
		) {
			this.balance.playerSpeed = next.playerSpeed;
		}
		if (
			typeof next.orbPoints === "number" &&
			Number.isFinite(next.orbPoints) &&
			next.orbPoints >= 0
		) {
			this.balance.orbPoints = next.orbPoints;
		}
		if (
			typeof next.dashCooldownMs === "number" &&
			Number.isFinite(next.dashCooldownMs) &&
			next.dashCooldownMs >= 0
		) {
			this.balance.dashCooldownMs = next.dashCooldownMs;
		}
	}

	join(id: string, name: string, spectate = false): { role: "player" | "spectator" } {
		const sanitizedName = name.trim().slice(0, 24) || `Pilot-${id.slice(0, 4)}`;
		if (spectate) {
			this.players.delete(id);
			this.spectators.add(id);
			return { role: "spectator" };
		}

		this.spectators.delete(id);
		const existing = this.players.get(id);
		if (existing) {
			existing.name = sanitizedName;
			return { role: "player" };
		}

		const color = NEON_PLAYER_COLORS[this.colorIndex % NEON_PLAYER_COLORS.length]!;
		this.colorIndex++;

		// Deterministic friendly spread for initial spawns around the arena center
		const angle = ((this.players.size * 2.1) % (Math.PI * 2)) + 0.35;
		const spawnDist = Math.min(180, 90 + this.players.size * 25);
		const x = clamp(
			ARENA_WIDTH / 2 + Math.cos(angle) * spawnDist,
			PLAYER_RADIUS + 20,
			ARENA_WIDTH - PLAYER_RADIUS - 20,
		);
		const y = clamp(
			ARENA_HEIGHT / 2 + Math.sin(angle) * spawnDist,
			PLAYER_RADIUS + 20,
			ARENA_HEIGHT - PLAYER_RADIUS - 20,
		);

		this.players.set(id, {
			id,
			name: sanitizedName,
			x: round2(x),
			y: round2(y),
			vx: 0,
			vy: 0,
			color,
			score: 0,
			orbsCollected: 0,
			dashRemainingMs: 0,
			dashCooldownRemainingMs: 0,
			input: { dx: 0, dy: 0, dashQueued: false },
		});

		return { role: "player" };
	}

	leave(id: string): void {
		this.players.delete(id);
		this.spectators.delete(id);
	}

	setInput(id: string, input: PlayerInput): void {
		const player = this.players.get(id);
		if (!player || this.ended) return;

		const rawDx = Number.isFinite(input.dx) ? input.dx : 0;
		const rawDy = Number.isFinite(input.dy) ? input.dy : 0;
		player.input.dx = clamp(rawDx, -1, 1);
		player.input.dy = clamp(rawDy, -1, 1);
		if (input.dash) {
			player.input.dashQueued = true;
		}
	}

	clearOrbs(): void {
		this.orbs.clear();
	}

	spawnOrb(opts: SpawnOrbOptions = {}): OrbState {
		const id = opts.id ?? `orb-${++this.orbCounter}`;
		const margin = ORB_RADIUS + 24;
		const x =
			typeof opts.x === "number" && Number.isFinite(opts.x)
				? clamp(opts.x, ORB_RADIUS, ARENA_WIDTH - ORB_RADIUS)
				: margin + Math.random() * (ARENA_WIDTH - margin * 2);
		const y =
			typeof opts.y === "number" && Number.isFinite(opts.y)
				? clamp(opts.y, ORB_RADIUS, ARENA_HEIGHT - ORB_RADIUS)
				: margin + Math.random() * (ARENA_HEIGHT - margin * 2);
		const color = opts.color ?? NEON_ORB_COLORS[this.orbCounter % NEON_ORB_COLORS.length]!;
		const valueMultiplier =
			typeof opts.valueMultiplier === "number" && opts.valueMultiplier > 0
				? opts.valueMultiplier
				: 1;

		const orb: OrbState = {
			id,
			x: round2(x),
			y: round2(y),
			color,
			valueMultiplier,
		};
		this.orbs.set(id, orb);
		return orb;
	}

	resetMatch(): void {
		this.ended = false;
		this.tick = 0;
		let idx = 0;
		for (const player of this.players.values()) {
			const angle = ((idx * 2.1) % (Math.PI * 2)) + 0.35;
			player.x = round2(clamp(ARENA_WIDTH / 2 + Math.cos(angle) * 120, 40, ARENA_WIDTH - 40));
			player.y = round2(clamp(ARENA_HEIGHT / 2 + Math.sin(angle) * 120, 40, ARENA_HEIGHT - 40));
			player.vx = 0;
			player.vy = 0;
			player.score = 0;
			player.orbsCollected = 0;
			player.dashRemainingMs = 0;
			player.dashCooldownRemainingMs = 0;
			player.input = { dx: 0, dy: 0, dashQueued: false };
			idx++;
		}
		this.orbs.clear();
		for (let i = 0; i < MAX_ORBS; i++) {
			this.spawnOrb();
		}
	}

	step(dtSec: number): void {
		if (this.ended) return;
		const dt = clamp(dtSec, 0, 0.25);
		const dtMs = dt * 1000;
		this.tick++;

		const collectDistSq = (PLAYER_RADIUS + ORB_RADIUS) * (PLAYER_RADIUS + ORB_RADIUS);

		for (const player of this.players.values()) {
			if (player.dashCooldownRemainingMs > 0) {
				player.dashCooldownRemainingMs = Math.max(0, player.dashCooldownRemainingMs - dtMs);
			}
			if (player.dashRemainingMs > 0) {
				player.dashRemainingMs = Math.max(0, player.dashRemainingMs - dtMs);
			}

			let dx = player.input.dx;
			let dy = player.input.dy;
			const mag = Math.hypot(dx, dy);
			if (mag > 1) {
				dx /= mag;
				dy /= mag;
			}

			if (player.input.dashQueued) {
				player.input.dashQueued = false;
				if (player.dashCooldownRemainingMs <= 0 && mag > 0) {
					player.dashRemainingMs = DASH_DURATION_MS;
					player.dashCooldownRemainingMs = this.balance.dashCooldownMs;
				}
			}

			const speed =
				this.balance.playerSpeed * (player.dashRemainingMs > 0 ? DASH_SPEED_MULTIPLIER : 1);
			player.vx = round2(dx * speed);
			player.vy = round2(dy * speed);

			player.x = round2(
				clamp(player.x + player.vx * dt, PLAYER_RADIUS, ARENA_WIDTH - PLAYER_RADIUS),
			);
			player.y = round2(
				clamp(player.y + player.vy * dt, PLAYER_RADIUS, ARENA_HEIGHT - PLAYER_RADIUS),
			);

			for (const [orbId, orb] of this.orbs) {
				const ox = player.x - orb.x;
				const oy = player.y - orb.y;
				if (ox * ox + oy * oy <= collectDistSq) {
					this.orbs.delete(orbId);
					player.score += Math.round(this.balance.orbPoints * orb.valueMultiplier);
					player.orbsCollected += 1;
				}
			}
		}

		if (this.autoSpawnOrbs) {
			while (this.orbs.size < MAX_ORBS) {
				this.spawnOrb();
			}
		}
	}

	getScoreboard(): ScoreboardEntry[] {
		return [...this.players.values()]
			.map((p) => ({
				id: p.id,
				name: p.name,
				color: p.color,
				score: p.score,
				orbsCollected: p.orbsCollected,
			}))
			.sort((a, b) => b.score - a.score || b.orbsCollected - a.orbsCollected);
	}

	getSnapshot(): RoomSnapshot {
		return {
			type: "state",
			roomId: this.roomId,
			tick: this.tick,
			ended: this.ended,
			width: ARENA_WIDTH,
			height: ARENA_HEIGHT,
			players: [...this.players.values()].map((p) => ({
				id: p.id,
				name: p.name,
				x: p.x,
				y: p.y,
				vx: p.vx,
				vy: p.vy,
				color: p.color,
				score: p.score,
				orbsCollected: p.orbsCollected,
				dashRemainingMs: Math.round(p.dashRemainingMs),
				dashCooldownRemainingMs: Math.round(p.dashCooldownRemainingMs),
			})),
			orbs: [...this.orbs.values()],
			balance: { ...this.balance },
			scoreboard: this.getScoreboard(),
			spectatorCount: this.spectators.size,
		};
	}

	endMatch(): MatchSummary {
		this.ended = true;
		const scoreboard = this.getScoreboard();
		const winner = scoreboard[0];
		return {
			roomId: this.roomId,
			winnerName: winner?.name ?? "None",
			winnerScore: winner?.score ?? 0,
			players: scoreboard.map((entry) => ({
				id: entry.id,
				name: entry.name,
				score: entry.score,
				orbsCollected: entry.orbsCollected,
			})),
			endedAt: new Date().toISOString(),
		};
	}

	get isEmpty(): boolean {
		return this.players.size === 0 && this.spectators.size === 0;
	}
}
