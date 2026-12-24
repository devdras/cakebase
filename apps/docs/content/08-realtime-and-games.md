---
title: Realtime & Games
section: Building Apps
slug: realtime-and-games
summary: Build live feeds and multiplayer games with native Bun.serve SSE streams, /ws/realtime broadcast channels, extraWebSockets, and branchTopic() isolation.
order: 8
---

Cakebase ships native SSE and WebSocket primitives on `Bun.serve` — no Socket.io, Phoenix, or external broker needed on a single node.

## SSE Collection Streams

Subscribe to live `create`, `update`, and `delete` events on any collection:

```text
GET /v1/realtime/collections/:name
```

Responses automatically send `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, and `X-Accel-Buffering: no`, plus `: heartbeat <ts>` comments every 15 seconds. (In Caddy, set `flush_interval -1`; see [Gotchas](/docs/gotchas).)

## WebSocket Broadcast (`/ws/realtime`)

Connect to `/ws/realtime` for bidirectional JSON commands:

| `action`      | Fields               | Behavior                                                                  |
| ------------- | -------------------- | ------------------------------------------------------------------------- |
| `ping`        | —                    | Replies `{ type: "pong", ts }`                                            |
| `subscribe`   | `channel`            | Subscribes socket to `branchTopic(ctx, channel)` and replies `subscribed` |
| `unsubscribe` | `channel`            | Unsubscribes from scoped topic and replies `unsubscribed`                 |
| `broadcast`   | `channel`, `payload` | Publishes `{ type: "broadcast", channel, payload, branch, tenantId, ts }` |

## Custom `extraWebSockets` & `branchTopic()`

Always scope custom WebSocket topics with `branchTopic()` so branches and tenants never cross-talk:

```ts
import { createCakebase } from "@cakebase/core";
import { branchTopic } from "@cakebase/server";

const cb = await createCakebase({
	port: 8080,
	extraWebSockets: (wsRouter) => {
		wsRouter.add("/ws/game/:roomId", {
			open(ws) {
				const topic = branchTopic(ws.data.requestContext, `game:${ws.data.params.roomId}`);
				ws.subscribe(topic);
			},
			message(ws, raw) {
				const topic = branchTopic(ws.data.requestContext, `game:${ws.data.params.roomId}`);
				ws.publish(topic, typeof raw === "string" ? raw : raw.toString());
			},
		});
	},
});
await cb.start();
```

## Walkthrough: Neon Orb Arena (`examples/realtime-arena-game`)

**Neon Orb Arena** is a playable 2D HTML5 Canvas multiplayer game running entirely on Cakebase:

1. **Authoritative 30Hz loop** — `src/game-engine.ts` runs `step(dtSec)` server-side; clients send intent only (`join`, `input`, `ping`, `end_match`).
2. **Branch-scoped rooms** — Players connect to `/ws/game/:roomId` using `branchTopic(ctx, "game:" + roomId)`.
3. **Live OpenFeature balance tuning** — Update `orb_points` or `player_speed` via `/_admin/api/flags` mid-match with zero restart.
4. **Durable post-match workflow** — Ending a match triggers `workflows.trigger("postMatchRewards", { summary })` inside `queue.db`.
5. **Latency beacons** — Browser sends RTT samples with `navigator.sendBeacon("/v1/telemetry/beacon", ...)`.

```bash
bun run examples/realtime-arena-game/src/server.ts
# Open http://127.0.0.1:8095/ in 2+ tabs
bun test examples/realtime-arena-game
```
