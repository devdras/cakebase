---
title: Realtime & Games
section: Building Apps
slug: realtime-and-games
summary: Native Bun.serve WebSockets with branchTopic isolation, PocketBase-style SSE collection streams, Supabase-style broadcast channels, and a deep walkthrough of Neon Orb Arena.
order: 8
---

Cakebase includes two native realtime primitives built directly on `Bun.serve` — **no Socket.io, no Phoenix server, no external broker required** on a single node.

## 1. PocketBase-Style SSE Collection Streams

Subscribe to live `create`, `update`, and `delete` events on any collection via Server-Sent Events:

```text
GET /v1/realtime/collections/:name
```

Server response headers automatically include:

```http
Content-Type: text/event-stream; charset=utf-8
Cache-Control: no-cache, no-transform
Connection: keep-alive
X-Accel-Buffering: no
```

The hub sends a `connected` event immediately, emits typed `create`/`update`/`delete` events as mutations happen, and keeps connections alive with periodic `: heartbeat <timestamp>` comments every 15 seconds.

> **Reverse-proxy tip:** In Caddy, always set `flush_interval -1`. In Nginx, set `proxy_buffering off` so SSE events aren't trapped in proxy buffers.

## 2. Supabase-Style WebSocket Broadcast (`/ws/realtime`)

Connect over WebSocket to `/ws/realtime` for bidirectional channels and broadcasts. Supported JSON commands:

| `action`      | Required Fields      | Server Response / Behavior                                                                                 |
| ------------- | -------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ping`        | —                    | `{ type: "pong", ts }`                                                                                     |
| `subscribe`   | `channel`            | Subscribes socket to `branchTopic(ctx, channel)` and replies `subscribed`                                  |
| `unsubscribe` | `channel`            | Unsubscribes from the scoped topic and replies `unsubscribed`                                              |
| `broadcast`   | `channel`, `payload` | Publishes `{ type: "broadcast", channel, payload, branch, tenantId, ts }` to all subscribers on that topic |

## 3. Branch & Tenant Isolation with `branchTopic()`

Never subscribe a WebSocket directly to a raw string like `"chat:general"`. If two branches (`main` and `feat-ui`) or two tenants share a server, their messages would collide.

Cakebase scopes every SSE and WebSocket topic using `branchTopic(requestContext, channel)`:

```ts
import { branchTopic } from "@cakebase/server";

const topic = branchTopic(ws.data.requestContext, `game:${roomId}`);
ws.subscribe(topic);
server.publish(topic, JSON.stringify(snapshot));
```

With `branchTopic()`, `main` and `feat-ui` never cross-talk, even inside the same process.

## Deep Walkthrough: Neon Orb Arena (`examples/realtime-arena-game`)

**Neon Orb Arena** is a playable 2D HTML5 Canvas multiplayer arena game built entirely on Cakebase and native `Bun.serve` WebSockets.

### Architecture Highlights

1. **Server-authoritative 30Hz loop:** `src/game-engine.ts` exposes a clean `step(dtSec)` simulation method. Clients only send intent (`join`, `input`, `ping`, `end_match`) — never positions or scores.
2. **Scoped WebSocket rooms:** Clients connect to `/ws/game/:roomId` and subscribe via `branchTopic(ctx, "game:" + roomId)`. The server broadcasts state snapshots with `server.publish(topic, json)`.
3. **Live OpenFeature tuning mid-match:** Balance flags (`player_speed`, `orb_points`, `dash_cooldown_ms`) are cached briefly and immediately invalidated via `product.invalidationBus` when updated. Change `orb_points` mid-game with zero restart:
   ```bash
   curl -X POST http://127.0.0.1:8095/_admin/api/flags \
     -H "content-type: application/json" \
     -d '{"key":"orb_points","valueType":"number","defaultValue":25,"enabled":true}'
   ```
4. **Durable post-match workflow:** Clicking **End Match** triggers `workflows.trigger("postMatchRewards", { summary })` to record match history in `matches` and award XP/ranks (`Rookie`, `Challenger`, `Legend`) in `leaderboard` durably inside `queue.db`.
5. **Latency telemetry beacons:** The browser sends WebSocket RTT pings via `navigator.sendBeacon("/v1/telemetry/beacon", ...)` without interrupting the render loop.

Run it locally and open two browser tabs:

```bash
bun run examples/realtime-arena-game/src/server.ts
# Open http://127.0.0.1:8095/ in 2+ tabs
bun test examples/realtime-arena-game
```
