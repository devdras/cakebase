# Neon Orb Arena — Realtime Multiplayer Game

A playable 2D HTML5 Canvas multiplayer arena game built on **Cakebase** and native **Bun 1.5 WebSockets**.

## Features

- **Server-authoritative 30Hz simulation** (`src/game-engine.ts`) with clean `step(dtSec)` method for both live tick loops and deterministic tests.
- **Native `Bun.serve` WebSockets** at `/ws/game/:roomId` using `branchTopic()` for branch- and tenant-isolated pub/sub rooms.
- **Live OpenFeature balance tuning** (`player_speed`, `orb_points`, `dash_cooldown_ms`): cached briefly and immediately invalidated via `product.invalidationBus` when updated in `/_admin/api/flags`.
- **Durable post-match workflow** (`postMatchRewards` via `defineWorkflow`): persists match history to `matches` and updates `leaderboard` XP, wins, best score, and rank (`Rookie` / `Challenger` / `Legend`).
- **Telemetry beacons**: the browser client sends WebSocket RTT pings via `navigator.sendBeacon("/v1/telemetry/beacon", ...)`.
- **Zero external CDNs**: the full dark neon Canvas UI is served directly from `GET /`.

## Run Locally

```bash
bun run examples/realtime-arena-game/src/server.ts
```

Then open **two or more browser tabs** at `http://127.0.0.1:8095/`.

- Move with **WASD** or **Arrow keys**
- Dash with **Space**
- Toggle **Spectate** to watch live matches without spawning
- Click **End Match** to trigger the durable `postMatchRewards` workflow and update the leaderboard

## Flip Game Balance Live Mid-Match

While players are collecting orbs, open `http://127.0.0.1:8095/_admin` or run:

```bash
curl -X POST http://127.0.0.1:8095/_admin/api/flags \
  -H "content-type: application/json" \
  -d '{"key":"orb_points","valueType":"number","defaultValue":25,"enabled":true}'
```

The new point value propagates immediately via `product.invalidationBus` to active rooms and broadcasts to connected clients — **zero restart required**.

## Run Tests

```bash
bun test examples/realtime-arena-game
```

## How Server-Authoritative WebSockets Work

1. Clients connect to `/ws/game/:roomId` and subscribe to `branchTopic(ctx, "game:" + roomId)`.
2. Clients only send intent messages (`join`, `input`, `ping`, `end_match`) — never positions or scores.
3. The server ticks `GameRoom.step(dtSec)` at 30Hz, resolves collisions and scores authoritatively, and broadcasts snapshots with `server.publish(topic, json)`.
4. When a match ends, `workflows.trigger("postMatchRewards", { summary })` records the match and awards XP durably in SQLite.
