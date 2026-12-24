import type { LogEntry } from "./store.ts";

export interface LogStreamFilter {
	branch?: string;
	tenantId?: string;
	level?: string;
	service?: string;
}

export type LogStreamListener = (entry: LogEntry) => void;

export interface RedisPubSubAdapter {
	publish(channel: string, message: string): Promise<void> | void;
	subscribe(
		channel: string,
		handler: (message: string) => void,
	): Promise<() => Promise<void> | void> | (() => void);
}

export interface LogStreamBusOptions {
	redis?: RedisPubSubAdapter;
	channel?: string;
}

interface Subscriber {
	filter: LogStreamFilter;
	listener: LogStreamListener;
}

function matchesFilter(entry: LogEntry, filter: LogStreamFilter): boolean {
	if (filter.branch && entry.branch !== filter.branch) return false;
	if (filter.tenantId && entry.tenantId !== filter.tenantId) return false;
	if (filter.level && entry.level.toLowerCase() !== filter.level.toLowerCase()) return false;
	if (filter.service && entry.service !== filter.service) return false;
	return true;
}

export class LogStreamBus {
	private readonly subscribers = new Set<Subscriber>();
	private readonly redis?: RedisPubSubAdapter;
	private readonly channel: string;
	private redisUnsubscribe?: () => Promise<void> | void;
	private redisStarted = false;

	constructor(options: LogStreamBusOptions = {}) {
		this.redis = options.redis;
		this.channel = options.channel ?? "cakebase:observability:logs";
	}

	async startRedisSubscription(): Promise<void> {
		if (!this.redis || this.redisStarted) return;
		this.redisStarted = true;
		this.redisUnsubscribe = await this.redis.subscribe(this.channel, (message) => {
			try {
				const entry = JSON.parse(message) as LogEntry;
				this.emitLocal(entry);
			} catch {
				// ignore malformed fan-out payloads
			}
		});
	}

	async stop(): Promise<void> {
		if (this.redisUnsubscribe) {
			await this.redisUnsubscribe();
			this.redisUnsubscribe = undefined;
		}
		this.redisStarted = false;
		this.subscribers.clear();
	}

	subscribe(filter: LogStreamFilter, listener: LogStreamListener): () => void {
		const sub: Subscriber = { filter, listener };
		this.subscribers.add(sub);
		return () => {
			this.subscribers.delete(sub);
		};
	}

	get subscriberCount(): number {
		return this.subscribers.size;
	}

	private emitLocal(entry: LogEntry): void {
		for (const sub of this.subscribers) {
			if (matchesFilter(entry, sub.filter)) {
				sub.listener(entry);
			}
		}
	}

	publish(entry: LogEntry): void {
		this.emitLocal(entry);
		if (this.redis) {
			void Promise.resolve(this.redis.publish(this.channel, JSON.stringify(entry))).catch(() => {
				// fan-out errors must not break log ingestion
			});
		}
	}

	createLogSseResponse(
		req: Request,
		filter: LogStreamFilter = {},
		options: { heartbeatMs?: number } = {},
	): Response {
		const encoder = new TextEncoder();
		const heartbeatMs = Math.max(1000, options.heartbeatMs ?? 15_000);
		let cleanup = () => {};

		const stream = new ReadableStream<Uint8Array>({
			start: (controller) => {
				let closed = false;
				const closeStream = () => {
					if (closed) return;
					closed = true;
					clearInterval(heartbeatTimer);
					unsubscribe();
					req.signal.removeEventListener("abort", closeStream);
					try {
						controller.close();
					} catch {
						// already closed
					}
				};

				const sendRaw = (chunk: string) => {
					if (closed) return;
					try {
						controller.enqueue(encoder.encode(chunk));
					} catch {
						closeStream();
					}
				};

				const unsubscribe = this.subscribe(filter, (entry) => {
					sendRaw(`event: log\ndata: ${JSON.stringify(entry)}\n\n`);
				});

				const heartbeatTimer = setInterval(() => {
					sendRaw(": heartbeat\n\n");
				}, heartbeatMs);

				cleanup = closeStream;
				req.signal.addEventListener("abort", closeStream, { once: true });

				sendRaw(": connected\n\n");
				if (req.signal.aborted) {
					closeStream();
				}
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
			},
		});
	}
}
