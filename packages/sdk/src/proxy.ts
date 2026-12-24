import type { FetchLike } from "./server.ts";

export interface CakebaseProxyOptions {
	targetUrl: string;
	pathPrefix?: string;
	proxySecret?: string;
	resolveTenant?: (req: Request) => string | undefined | Promise<string | undefined>;
	resolveBranch?: (req: Request) => string | undefined | Promise<string | undefined>;
	resolveToken?: (req: Request) => string | undefined | Promise<string | undefined>;
	allowedPathPrefixes?: string[];
	fetchImpl?: FetchLike;
}

const HOP_BY_HOP_HEADERS = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

const SENSITIVE_HEADERS = new Set(["x-cakebase-proxy-secret"]);

function normalizePrefix(prefix: string | undefined): string {
	const raw = (prefix ?? "/api/cakebase").trim();
	if (!raw || raw === "/") return "";
	const withLeading = raw.startsWith("/") ? raw : `/${raw}`;
	return withLeading.replace(/\/+$/, "");
}

function matchesPrefix(pathname: string, prefix: string): boolean {
	if (!prefix) return true;
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function stripPrefix(pathname: string, prefix: string): string {
	if (!prefix) return pathname || "/";
	const stripped = pathname.slice(prefix.length);
	if (!stripped) return "/";
	return stripped.startsWith("/") ? stripped : `/${stripped}`;
}

function copySafeHeaders(source: Headers, isResponse = false): Headers {
	const out = new Headers();
	const connectionTokens = new Set(
		(source.get("connection") ?? "")
			.split(",")
			.map((s) => s.trim().toLowerCase())
			.filter(Boolean),
	);

	source.forEach((value, key) => {
		const lower = key.toLowerCase();
		if (HOP_BY_HOP_HEADERS.has(lower) || connectionTokens.has(lower)) {
			return;
		}
		if (SENSITIVE_HEADERS.has(lower)) {
			return;
		}
		if (!isResponse && lower === "host") {
			return;
		}
		out.append(key, value);
	});

	return out;
}

function isAllowedUpstreamPath(
	upstreamPath: string,
	allowedPathPrefixes?: string[],
): boolean {
	if (!allowedPathPrefixes || allowedPathPrefixes.length === 0) {
		return true;
	}
	return allowedPathPrefixes.some((prefix) => {
		const normalized = prefix.startsWith("/") ? prefix : `/${prefix}`;
		return upstreamPath === normalized || upstreamPath.startsWith(normalized);
	});
}

export async function forwardToCakebase(
	req: Request,
	opts: CakebaseProxyOptions,
): Promise<Response> {
	const prefix = normalizePrefix(opts.pathPrefix);
	const incomingUrl = new URL(req.url);
	const upstreamPath = matchesPrefix(incomingUrl.pathname, prefix)
		? stripPrefix(incomingUrl.pathname, prefix)
		: incomingUrl.pathname;

	if (!isAllowedUpstreamPath(upstreamPath, opts.allowedPathPrefixes)) {
		return new Response(
			JSON.stringify({ error: "Proxied path is not allowed" }),
			{
				status: 403,
				headers: { "content-type": "application/json; charset=utf-8" },
			},
		);
	}

	const targetBase = opts.targetUrl.replace(/\/+$/, "");
	const upstreamUrl = `${targetBase}${upstreamPath}${incomingUrl.search}`;

	const headers = copySafeHeaders(req.headers, false);
	// Always strip any client-supplied proxy secret before injecting our trusted value.
	headers.delete("x-cakebase-proxy-secret");

	if (opts.proxySecret) {
		headers.set("x-cakebase-proxy-secret", opts.proxySecret);
	}

	if (opts.resolveTenant) {
		const tenant = await opts.resolveTenant(req);
		if (tenant) {
			headers.set("x-cakebase-tenant", tenant);
		}
	}

	if (opts.resolveBranch) {
		const branch = await opts.resolveBranch(req);
		if (branch) {
			headers.set("x-cakebase-branch", branch);
		}
	}

	if (opts.resolveToken) {
		const token = await opts.resolveToken(req);
		if (token) {
			headers.set(
				"authorization",
				token.startsWith("Bearer ") ? token : `Bearer ${token}`,
			);
		}
	}

	const method = req.method.toUpperCase();
	const hasBody = method !== "GET" && method !== "HEAD" && req.body !== null;
	const fetchImpl: FetchLike = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);

	const upstreamRes = await fetchImpl(upstreamUrl, {
		method,
		headers,
		body: hasBody ? req.body : undefined,
		redirect: "manual",
	});

	const responseHeaders = copySafeHeaders(upstreamRes.headers, true);
	return new Response(upstreamRes.body, {
		status: upstreamRes.status,
		statusText: upstreamRes.statusText,
		headers: responseHeaders,
	});
}

/**
 * Next.js 16 `proxy.ts` adapter.
 * Returns `undefined` for non-matching paths so Next.js continues routing normally.
 */
export function createNextProxy(
	opts: CakebaseProxyOptions,
): (req: Request) => Promise<Response | undefined> {
	const prefix = normalizePrefix(opts.pathPrefix);
	return async (req: Request): Promise<Response | undefined> => {
		const pathname = new URL(req.url).pathname;
		if (!matchesPrefix(pathname, prefix)) {
			return undefined;
		}
		return forwardToCakebase(req, opts);
	};
}

/**
 * TanStack Start server handler adapter.
 * Returns `null` for non-matching paths.
 */
export function createTanStackProxy(
	opts: CakebaseProxyOptions,
): (req: Request) => Promise<Response | null> {
	const prefix = normalizePrefix(opts.pathPrefix);
	return async (req: Request): Promise<Response | null> => {
		const pathname = new URL(req.url).pathname;
		if (!matchesPrefix(pathname, prefix)) {
			return null;
		}
		return forwardToCakebase(req, opts);
	};
}

export interface SvelteKitRequestEvent {
	request: Request;
	url?: URL;
}

export interface SvelteKitHandleInput {
	event: SvelteKitRequestEvent;
	resolve: (event: SvelteKitRequestEvent) => Promise<Response> | Response;
}

/**
 * SvelteKit `hooks.server.ts` `handle` adapter.
 */
export function createSvelteKitHandle(
	opts: CakebaseProxyOptions,
): (input: SvelteKitHandleInput) => Promise<Response> {
	const prefix = normalizePrefix(opts.pathPrefix);
	return async ({ event, resolve }: SvelteKitHandleInput): Promise<Response> => {
		const pathname = (event.url ?? new URL(event.request.url)).pathname;
		if (matchesPrefix(pathname, prefix)) {
			return forwardToCakebase(event.request, opts);
		}
		return resolve(event);
	};
}

export interface NuxtH3EventLike {
	web?: { request: Request };
	node?: {
		req?: {
			url?: string;
			method?: string;
			headers?: Record<string, string | string[] | undefined>;
		};
	};
}

function toWebRequest(eventOrRequest: NuxtH3EventLike | Request): Request | undefined {
	if (eventOrRequest instanceof Request) {
		return eventOrRequest;
	}
	if (eventOrRequest.web?.request instanceof Request) {
		return eventOrRequest.web.request;
	}
	const nodeReq = eventOrRequest.node?.req;
	if (!nodeReq?.url) {
		return undefined;
	}
	const headers = new Headers();
	if (nodeReq.headers) {
		for (const [k, v] of Object.entries(nodeReq.headers)) {
			if (Array.isArray(v)) {
				for (const item of v) headers.append(k, item);
			} else if (typeof v === "string") {
				headers.set(k, v);
			}
		}
	}
	const host = headers.get("host") ?? "localhost";
	const fullUrl = /^https?:\/\//i.test(nodeReq.url)
		? nodeReq.url
		: `http://${host}${nodeReq.url.startsWith("/") ? nodeReq.url : `/${nodeReq.url}`}`;
	return new Request(fullUrl, {
		method: nodeReq.method ?? "GET",
		headers,
	});
}

/**
 * Nuxt / h3 compatible event handler adapter.
 */
export function createNuxtHandler(
	opts: CakebaseProxyOptions,
): (event: NuxtH3EventLike | Request) => Promise<Response | undefined> {
	const prefix = normalizePrefix(opts.pathPrefix);
	return async (event: NuxtH3EventLike | Request): Promise<Response | undefined> => {
		const req = toWebRequest(event);
		if (!req) {
			return undefined;
		}
		const pathname = new URL(req.url).pathname;
		if (!matchesPrefix(pathname, prefix)) {
			return undefined;
		}
		return forwardToCakebase(req, opts);
	};
}

export interface SolidStartEventLike {
	request: Request;
}

/**
 * SolidStart server middleware adapter.
 */
export function createSolidStartMiddleware(
	opts: CakebaseProxyOptions,
): (event: SolidStartEventLike) => Promise<Response | undefined> {
	const prefix = normalizePrefix(opts.pathPrefix);
	return async (event: SolidStartEventLike): Promise<Response | undefined> => {
		const pathname = new URL(event.request.url).pathname;
		if (!matchesPrefix(pathname, prefix)) {
			return undefined;
		}
		return forwardToCakebase(event.request, opts);
	};
}
