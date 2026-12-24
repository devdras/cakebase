import type { Router } from "./router.ts";
import { type WebSocketRouter, branchTopic } from "./websocket.ts";

export interface CollectionRealtimeEvent {
	type: "create" | "update" | "delete";
	collection: string;
	branch: string;
	tenantId: string;
	recordId: string;
	record?: Record<string, unknown>;
	ts: number;
}

export interface BroadcastMessage {
	channel: string;
	payload: unknown;
	branch: string;
	tenantId: string;
	ts: number;
}

type EventListener = (event: CollectionRealtimeEvent) => void;

export interface RealtimeHubOptions {
	publishWs?: (topic: string, data: string) => void;
	heartbeatMs?: number;
}

export class RealtimeHub {
	private readonly listeners = new Map<string, Set<EventListener>>();
	private publishWs?: (topic: string, data: string) => void;
	private readonly heartbeatMs: number;

	constructor(opts: RealtimeHubOptions = {}) {
		this.publishWs = opts.publishWs;
		this.heartbeatMs = opts.heartbeatMs ?? 15_000;
	}

	setWsPublisher(fn: (topic: string, data: string) => void): void {
		this.publishWs = fn;
	}

	subscribe(topic: string, listener: EventListener): () => void {
		let set = this.listeners.get(topic);
		if (!set) {
			set = new Set();
			this.listeners.set(topic, set);
		}
		set.add(listener);
		return () => {
			set?.delete(listener);
			if (set && set.size === 0) {
				this.listeners.delete(topic);
			}
		};
	}

	publishCollectionEvent(event: Omit<CollectionRealtimeEvent, "ts">): CollectionRealtimeEvent {
		const full: CollectionRealtimeEvent = { ...event, ts: Date.now() };
		const topic = branchTopic(
			{ branch: full.branch, tenantId: full.tenantId },
			`collection:${full.collection}`,
		);
		const encoded = JSON.stringify(full);

		const set = this.listeners.get(topic);
		if (set) {
			for (const listener of set) {
				try {
					listener(full);
				} catch {
					// Keep fan-out resilient if one subscriber fails
				}
			}
		}

		if (this.publishWs) {
			this.publishWs(topic, encoded);
		}

		return full;
	}

	createCollectionSseResponse(
		req: Request,
		opts: { collection: string; branch: string; tenantId: string },
	): Response {
		const topic = branchTopic(opts, `collection:${opts.collection}`);
		const encoder = new TextEncoder();
		let unsubscribe: (() => void) | null = null;
		let heartbeat: ReturnType<typeof setInterval> | null = null;
		let closed = false;

		const cleanup = () => {
			if (closed) return;
			closed = true;
			if (heartbeat) {
				clearInterval(heartbeat);
				heartbeat = null;
			}
			if (unsubscribe) {
				unsubscribe();
				unsubscribe = null;
			}
		};

		const stream = new ReadableStream<Uint8Array>({
			start: (controller) => {
				const send = (chunk: string) => {
					if (closed) return;
					try {
						controller.enqueue(encoder.encode(chunk));
					} catch {
						cleanup();
					}
				};

				send(
					`event: connected\ndata: ${JSON.stringify({ collection: opts.collection, branch: opts.branch, tenantId: opts.tenantId })}\n\n`,
				);

				unsubscribe = this.subscribe(topic, (ev) => {
					send(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
				});

				heartbeat = setInterval(() => {
					send(`: heartbeat ${Date.now()}\n\n`);
				}, this.heartbeatMs);

				req.signal.addEventListener("abort", () => {
					cleanup();
					try {
						controller.close();
					} catch {
						// already closed
					}
				});
			},
			cancel: () => {
				cleanup();
			},
		});

		return new Response(stream, {
			status: 200,
			headers: {
				"Content-Type": "text/event-stream; charset=utf-8",
				"Cache-Control": "no-cache, no-transform",
				Connection: "keep-alive",
				"X-Accel-Buffering": "no",
			},
		});
	}
}

interface RealtimeWsCommand {
	action?: "subscribe" | "unsubscribe" | "broadcast" | "ping";
	channel?: string;
	payload?: unknown;
}

export function registerRealtimeRoutes(
	router: Router,
	wsRouter: WebSocketRouter,
	hub: RealtimeHub,
	getPublisher: () => ((topic: string, data: string) => void) | undefined,
): void {
	// PocketBase-style SSE collection subscription
	router.add(
		"GET",
		"/v1/realtime/collections/:name",
		(ctx) =>
			hub.createCollectionSseResponse(ctx.req, {
				collection: ctx.params.name,
				branch: ctx.requestContext.branch,
				tenantId: ctx.requestContext.tenantId,
			}),
		{ roles: ["all", "api"], tag: "realtime" },
	);

	// Supabase-style WebSocket broadcast + collection change channel
	wsRouter.add("/ws/realtime", {
		open: (ws) => {
			ws.send(
				JSON.stringify({
					type: "connected",
					branch: ws.data.requestContext.branch,
					tenantId: ws.data.requestContext.tenantId,
					ts: Date.now(),
				}),
			);
		},
		message: (ws, raw) => {
			let msg: RealtimeWsCommand;
			try {
				const text = typeof raw === "string" ? raw : raw.toString("utf8");
				msg = JSON.parse(text) as RealtimeWsCommand;
			} catch {
				ws.send(JSON.stringify({ type: "error", error: "Invalid JSON message" }));
				return;
			}

			if (msg.action === "ping") {
				ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
				return;
			}

			if (!msg.channel || typeof msg.channel !== "string") {
				ws.send(JSON.stringify({ type: "error", error: "Field 'channel' is required" }));
				return;
			}

			const scopedTopic = branchTopic(ws.data.requestContext, msg.channel);

			if (msg.action === "subscribe") {
				ws.subscribe(scopedTopic);
				ws.send(JSON.stringify({ type: "subscribed", channel: msg.channel }));
				return;
			}

			if (msg.action === "unsubscribe") {
				ws.unsubscribe(scopedTopic);
				ws.send(JSON.stringify({ type: "unsubscribed", channel: msg.channel }));
				return;
			}

			if (msg.action === "broadcast") {
				const event: BroadcastMessage = {
					channel: msg.channel,
					payload: msg.payload ?? null,
					branch: ws.data.requestContext.branch,
					tenantId: ws.data.requestContext.tenantId,
					ts: Date.now(),
				};
				const encoded = JSON.stringify({ type: "broadcast", ...event });
				ws.publish(scopedTopic, encoded);
				const pub = getPublisher();
				if (!ws.isSubscribed(scopedTopic) && pub) {
					pub(scopedTopic, encoded);
				}
				return;
			}

			ws.send(JSON.stringify({ type: "error", error: `Unknown action: ${String(msg.action)}` }));
		},
	});
}
