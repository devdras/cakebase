import type {
	CollectionListOptions,
	FetchLike,
	FlagEvaluationContext,
} from "./server.ts";
import { CakebaseClientError } from "./server.ts";

export type BeaconImpl = (url: string, data?: BodyInit | null) => boolean;

export interface EventSourceLike {
	onmessage: ((ev: { data: string }) => void) | null;
	onerror: ((ev: unknown) => void) | null;
	onopen: ((ev: unknown) => void) | null;
	close(): void;
}

export type EventSourceConstructorLike = new (url: string) => EventSourceLike;

export interface WebSocketLike {
	onmessage: ((ev: { data: string }) => void) | null;
	onerror: ((ev: unknown) => void) | null;
	onopen: ((ev: unknown) => void) | null;
	onclose: ((ev: unknown) => void) | null;
	close(): void;
}

export type WebSocketConstructorLike = new (url: string) => WebSocketLike;

export interface CakebaseBrowserClientOptions {
	baseUrl: string;
	tenantId?: string;
	branch?: string;
	getToken?: () => string | undefined | Promise<string | undefined>;
	fetchImpl?: FetchLike;
	EventSourceImpl?: EventSourceConstructorLike;
	WebSocketImpl?: WebSocketConstructorLike;
	beaconImpl?: BeaconImpl;
}

export interface QueryOptionsLike<TData = unknown> {
	queryKey: readonly unknown[];
	queryFn: () => Promise<TData>;
}

export interface MutationOptionsLike<TInput = unknown, TOutput = unknown> {
	mutationKey: readonly unknown[];
	mutationFn: (input: TInput) => Promise<TOutput>;
}

/**
 * Full-jitter exponential backoff:
 * `randomFn() * Math.min(maxDelayMs, baseDelayMs * 2^attempt)`
 */
export function computeJitteredBackoffMs(
	attempt: number,
	baseDelayMs = 250,
	maxDelayMs = 30_000,
	randomFn: () => number = Math.random,
): number {
	const safeAttempt = Math.max(0, Math.floor(attempt));
	const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** safeAttempt);
	return Math.max(0, randomFn() * cap);
}

export interface JitteredStreamOptions {
	url: string;
	transport?: "sse" | "ws";
	baseDelayMs?: number;
	maxDelayMs?: number;
	maxRetries?: number;
	randomFn?: () => number;
	EventSourceImpl?: EventSourceConstructorLike;
	WebSocketImpl?: WebSocketConstructorLike;
	onMessage?: (data: string) => void;
	onReconnect?: (attempt: number, delayMs: number) => void;
	onOpen?: () => void;
	onError?: (err: unknown) => void;
}

export interface JitteredStreamController {
	start(): void;
	stop(): void;
	readonly attempt: number;
	readonly active: boolean;
}

export function createJitteredStream(opts: JitteredStreamOptions): JitteredStreamController {
	const transport = opts.transport ?? (opts.url.startsWith("ws") ? "ws" : "sse");
	const baseDelayMs = opts.baseDelayMs ?? 250;
	const maxDelayMs = opts.maxDelayMs ?? 30_000;
	const maxRetries = opts.maxRetries ?? Number.POSITIVE_INFINITY;
	const randomFn = opts.randomFn ?? Math.random;

	let active = false;
	let attempt = 0;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let activeSource: EventSourceLike | WebSocketLike | null = null;

	const clearTimer = (): void => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	};

	const closeSocket = (): void => {
		if (activeSource) {
			activeSource.onmessage = null;
			activeSource.onerror = null;
			activeSource.onopen = null;
			if ("onclose" in activeSource) {
				activeSource.onclose = null;
			}
			activeSource.close();
			activeSource = null;
		}
	};

	const scheduleReconnect = (): void => {
		if (!active || attempt >= maxRetries) {
			return;
		}
		const delayMs = computeJitteredBackoffMs(attempt, baseDelayMs, maxDelayMs, randomFn);
		const currentAttempt = attempt;
		attempt += 1;
		opts.onReconnect?.(currentAttempt, delayMs);
		clearTimer();
		timer = setTimeout(() => {
			timer = null;
			if (active) {
				connect();
			}
		}, delayMs);
	};

	const connect = (): void => {
		closeSocket();

		if (transport === "ws") {
			const WsCtor =
				opts.WebSocketImpl ??
				(globalThis.WebSocket as unknown as WebSocketConstructorLike | undefined);
			if (!WsCtor) {
				throw new Error("WebSocket implementation is not available");
			}
			const ws = new WsCtor(opts.url);
			activeSource = ws;
			ws.onopen = () => {
				attempt = 0;
				opts.onOpen?.();
			};
			ws.onmessage = (ev) => {
				opts.onMessage?.(ev.data);
			};
			ws.onerror = (err) => {
				opts.onError?.(err);
			};
			ws.onclose = () => {
				if (active) {
					scheduleReconnect();
				}
			};
			return;
		}

		const EsCtor =
			opts.EventSourceImpl ??
			(globalThis.EventSource as unknown as EventSourceConstructorLike | undefined);
		if (!EsCtor) {
			throw new Error("EventSource implementation is not available");
		}
		const es = new EsCtor(opts.url);
		activeSource = es;
		es.onopen = () => {
			attempt = 0;
			opts.onOpen?.();
		};
		es.onmessage = (ev) => {
			opts.onMessage?.(ev.data);
		};
		es.onerror = (err) => {
			opts.onError?.(err);
			closeSocket();
			if (active) {
				scheduleReconnect();
			}
		};
	};

	return {
		start(): void {
			if (active) return;
			active = true;
			attempt = 0;
			connect();
		},
		stop(): void {
			active = false;
			clearTimer();
			closeSocket();
		},
		get attempt(): number {
			return attempt;
		},
		get active(): boolean {
			return active;
		},
	};
}

export interface TourStepDefinition {
	title: string;
	body: string;
	selector?: string;
	placement?: "top" | "bottom" | "left" | "right";
}

export interface TourDefinition {
	id: string;
	name: string;
	steps: TourStepDefinition[];
	[key: string]: unknown;
}

export interface LoadActiveToursParams {
	userId: string;
	locale?: string;
	context?: Record<string, unknown>;
}

export interface TourProgressResponse {
	ok?: boolean;
	status?: string;
	[key: string]: unknown;
}

export class TourOverlayController {
	private readonly baseUrl: string;
	private readonly fetchImpl: FetchLike;
	private readonly buildHeaders: () => Promise<Headers>;
	private tours: TourDefinition[] = [];
	private tourIndex = 0;
	private stepIndex = 0;
	private userId = "";
	private mountedEl: HTMLElement | null = null;

	constructor(opts: {
		baseUrl: string;
		fetchImpl: FetchLike;
		buildHeaders: () => Promise<Headers>;
	}) {
		this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
		this.fetchImpl = opts.fetchImpl;
		this.buildHeaders = opts.buildHeaders;
	}

	get currentTour(): TourDefinition | null {
		return this.tours[this.tourIndex] ?? null;
	}

	get currentStep(): TourStepDefinition | null {
		const tour = this.currentTour;
		if (!tour) return null;
		return tour.steps[this.stepIndex] ?? null;
	}

	get currentStepIndex(): number {
		return this.stepIndex;
	}

	get activeTours(): readonly TourDefinition[] {
		return this.tours;
	}

	async loadActiveTours(params: LoadActiveToursParams): Promise<TourDefinition[]> {
		this.userId = params.userId;
		const qs = new URLSearchParams({ userId: params.userId });
		if (params.locale) qs.set("locale", params.locale);
		if (params.context) qs.set("context", JSON.stringify(params.context));

		const headers = await this.buildHeaders();
		const res = await this.fetchImpl(`${this.baseUrl}/v1/tours/active?${qs.toString()}`, {
			method: "GET",
			headers,
		});
		if (!res.ok) {
			throw new CakebaseClientError(
				`Failed to load active tours (${res.status})`,
				res.status,
				await res.text(),
			);
		}
		const payload = (await res.json()) as { tours?: TourDefinition[] } | TourDefinition[];
		this.tours = Array.isArray(payload) ? payload : (payload.tours ?? []);
		this.tourIndex = 0;
		this.stepIndex = 0;
		return this.tours;
	}

	private async reportProgress(
		tourId: string,
		status: "in_progress" | "dismissed" | "completed",
	): Promise<TourProgressResponse> {
		const headers = await this.buildHeaders();
		headers.set("content-type", "application/json");
		const res = await this.fetchImpl(
			`${this.baseUrl}/v1/tours/${encodeURIComponent(tourId)}/progress`,
			{
				method: "POST",
				headers,
				body: JSON.stringify({
					userId: this.userId,
					status,
					stepIndex: this.stepIndex,
				}),
			},
		);
		if (!res.ok) {
			throw new CakebaseClientError(
				`Failed to record tour progress (${res.status})`,
				res.status,
				await res.text(),
			);
		}
		return (await res.json()) as TourProgressResponse;
	}

	async next(): Promise<TourStepDefinition | null> {
		const tour = this.currentTour;
		if (!tour) return null;
		if (this.stepIndex < tour.steps.length - 1) {
			this.stepIndex += 1;
			await this.reportProgress(tour.id, "in_progress");
			if (this.mountedEl) {
				this.mountOverlay();
			}
			return this.currentStep;
		}
		await this.complete();
		return this.currentStep;
	}

	async prev(): Promise<TourStepDefinition | null> {
		const tour = this.currentTour;
		if (!tour) return null;
		if (this.stepIndex > 0) {
			this.stepIndex -= 1;
			if (this.mountedEl) {
				this.mountOverlay();
			}
		}
		return this.currentStep;
	}

	async dismiss(): Promise<void> {
		const tour = this.currentTour;
		if (!tour) return;
		await this.reportProgress(tour.id, "dismissed");
		this.tours.splice(this.tourIndex, 1);
		this.stepIndex = 0;
		if (this.tourIndex >= this.tours.length) {
			this.tourIndex = 0;
		}
		this.unmountOverlay();
	}

	async complete(): Promise<void> {
		const tour = this.currentTour;
		if (!tour) return;
		await this.reportProgress(tour.id, "completed");
		this.tours.splice(this.tourIndex, 1);
		this.stepIndex = 0;
		if (this.tourIndex >= this.tours.length) {
			this.tourIndex = 0;
		}
		this.unmountOverlay();
	}

	mountOverlay(doc?: Document): HTMLElement | null {
		const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
		const step = this.currentStep;
		const tour = this.currentTour;
		if (!targetDoc || !step || !tour) {
			this.unmountOverlay();
			return null;
		}

		this.unmountOverlay();

		const card = targetDoc.createElement("div");
		card.setAttribute("role", "dialog");
		card.setAttribute("aria-label", `${tour.name}: ${step.title}`);
		card.setAttribute("data-cakebase-tour-id", tour.id);
		card.setAttribute("data-cakebase-tour-step", String(this.stepIndex));

		const anchor = step.selector ? targetDoc.querySelector(step.selector) : null;
		if (anchor && typeof anchor.getBoundingClientRect === "function") {
			const rect = anchor.getBoundingClientRect();
			card.style.position = "fixed";
			card.style.top = `${Math.max(8, Math.round(rect.bottom + 8))}px`;
			card.style.left = `${Math.max(8, Math.round(rect.left))}px`;
			card.style.zIndex = "2147483647";
		}

		const titleEl = targetDoc.createElement("strong");
		titleEl.textContent = step.title;
		const bodyEl = targetDoc.createElement("p");
		bodyEl.textContent = step.body;

		const actionsEl = targetDoc.createElement("div");
		if (this.stepIndex > 0) {
			const prevBtn = targetDoc.createElement("button");
			prevBtn.type = "button";
			prevBtn.textContent = "Back";
			prevBtn.addEventListener("click", () => {
				void this.prev();
			});
			actionsEl.appendChild(prevBtn);
		}

		const nextBtn = targetDoc.createElement("button");
		nextBtn.type = "button";
		nextBtn.textContent = this.stepIndex < tour.steps.length - 1 ? "Next" : "Done";
		nextBtn.addEventListener("click", () => {
			void this.next();
		});
		actionsEl.appendChild(nextBtn);

		const dismissBtn = targetDoc.createElement("button");
		dismissBtn.type = "button";
		dismissBtn.textContent = "Dismiss";
		dismissBtn.addEventListener("click", () => {
			void this.dismiss();
		});
		actionsEl.appendChild(dismissBtn);

		card.appendChild(titleEl);
		card.appendChild(bodyEl);
		card.appendChild(actionsEl);
		targetDoc.body.appendChild(card);
		this.mountedEl = card;
		return card;
	}

	unmountOverlay(): void {
		if (this.mountedEl) {
			this.mountedEl.remove();
			this.mountedEl = null;
		}
	}
}

export interface CakebaseBrowserClient {
	readonly baseUrl: string;
	collectionQueryOptions<TData = unknown>(
		collection: string,
		opts?: CollectionListOptions,
	): QueryOptionsLike<TData>;
	recordQueryOptions<TData = unknown>(collection: string, id: string): QueryOptionsLike<TData>;
	rpcMutationOptions<TInput = unknown, TOutput = unknown>(
		name: string,
	): MutationOptionsLike<TInput, TOutput>;
	flagQueryOptions<TData = unknown>(
		key: string,
		context?: FlagEvaluationContext,
	): QueryOptionsLike<TData>;
	i18nQueryOptions<TData = Record<string, string>>(
		locale: string,
		namespace: string,
	): QueryOptionsLike<TData>;
	createStream(opts: Omit<JitteredStreamOptions, "EventSourceImpl" | "WebSocketImpl">): JitteredStreamController;
	sendTelemetry(eventOrBatch: Record<string, unknown> | Array<Record<string, unknown>>): boolean;
	tours: TourOverlayController;
}

function buildListQuery(opts?: CollectionListOptions): string {
	if (!opts) return "";
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(opts)) {
		if (value === undefined) continue;
		if (key === "filter" && typeof value === "object" && value !== null) {
			params.set("filter", JSON.stringify(value));
		} else {
			params.set(key, String(value));
		}
	}
	const qs = params.toString();
	return qs ? `?${qs}` : "";
}

export function createBrowserClient(opts: CakebaseBrowserClientOptions): CakebaseBrowserClient {
	const baseUrl = opts.baseUrl.replace(/\/+$/, "");
	const fetchImpl: FetchLike = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);

	const buildHeaders = async (): Promise<Headers> => {
		const headers = new Headers();
		if (opts.tenantId) {
			headers.set("x-cakebase-tenant", opts.tenantId);
		}
		if (opts.branch) {
			headers.set("x-cakebase-branch", opts.branch);
		}
		if (opts.getToken) {
			const token = await opts.getToken();
			if (token) {
				headers.set("authorization", `Bearer ${token}`);
			}
		}
		return headers;
	};

	const fetchJson = async <T>(path: string, init?: RequestInit): Promise<T> => {
		const headers = await buildHeaders();
		if (init?.headers) {
			new Headers(init.headers).forEach((v, k) => headers.set(k, v));
		}
		const res = await fetchImpl(`${baseUrl}${path}`, {
			...init,
			headers,
		});
		const text = await res.text();
		const data = text ? (JSON.parse(text) as unknown) : undefined;
		if (!res.ok) {
			throw new CakebaseClientError(
				`Cakebase browser request failed (${res.status}) for ${path}`,
				res.status,
				data,
			);
		}
		return data as T;
	};

	const tours = new TourOverlayController({
		baseUrl,
		fetchImpl,
		buildHeaders,
	});

	return {
		baseUrl,
		collectionQueryOptions<TData = unknown>(
			collection: string,
			listOpts?: CollectionListOptions,
		): QueryOptionsLike<TData> {
			return {
				queryKey: ["cakebase", "collection", collection, listOpts ?? null],
				queryFn: () =>
					fetchJson<TData>(
						`/v1/collections/${encodeURIComponent(collection)}${buildListQuery(listOpts)}`,
						{ method: "GET" },
					),
			};
		},
		recordQueryOptions<TData = unknown>(
			collection: string,
			id: string,
		): QueryOptionsLike<TData> {
			return {
				queryKey: ["cakebase", "record", collection, id],
				queryFn: () =>
					fetchJson<TData>(
						`/v1/collections/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
						{ method: "GET" },
					),
			};
		},
		rpcMutationOptions<TInput = unknown, TOutput = unknown>(
			name: string,
		): MutationOptionsLike<TInput, TOutput> {
			return {
				mutationKey: ["cakebase", "rpc", name],
				mutationFn: (input: TInput) =>
					fetchJson<TOutput>(`/v1/rpc/${encodeURIComponent(name)}`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(input ?? {}),
					}),
			};
		},
		flagQueryOptions<TData = unknown>(
			key: string,
			context: FlagEvaluationContext = {},
		): QueryOptionsLike<TData> {
			return {
				queryKey: ["cakebase", "flag", key, context],
				queryFn: () =>
					fetchJson<TData>(`/ofrep/v1/evaluate/flags/${encodeURIComponent(key)}`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ context }),
					}),
			};
		},
		i18nQueryOptions<TData = Record<string, string>>(
			locale: string,
			namespace: string,
		): QueryOptionsLike<TData> {
			return {
				queryKey: ["cakebase", "i18n", locale, namespace],
				queryFn: () =>
					fetchJson<TData>(
						`/v1/i18n/${encodeURIComponent(locale)}/${encodeURIComponent(namespace)}`,
						{ method: "GET" },
					),
			};
		},
		createStream(
			streamOpts: Omit<JitteredStreamOptions, "EventSourceImpl" | "WebSocketImpl">,
		): JitteredStreamController {
			return createJitteredStream({
				...streamOpts,
				EventSourceImpl: opts.EventSourceImpl,
				WebSocketImpl: opts.WebSocketImpl,
			});
		},
		sendTelemetry(
			eventOrBatch: Record<string, unknown> | Array<Record<string, unknown>>,
		): boolean {
			const url = `${baseUrl}/v1/telemetry/beacon`;
			const payload = JSON.stringify(eventOrBatch);
			const beaconFn =
				opts.beaconImpl ??
				(typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function"
					? navigator.sendBeacon.bind(navigator)
					: undefined);

			if (beaconFn) {
				const blob = new Blob([payload], { type: "application/json" });
				const ok = beaconFn(url, blob);
				if (ok) return true;
			}

			void fetchImpl(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: payload,
				keepalive: true,
			}).catch(() => undefined);
			return false;
		},
		tours,
	};
}
