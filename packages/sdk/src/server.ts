export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface CakebaseServerClientOptions {
	baseUrl: string;
	proxySecret?: string;
	tenantId?: string;
	branch?: string;
	token?: string;
	apiKey?: string;
	fetchImpl?: FetchLike;
}

export interface CakebaseRequestContextOverride {
	tenantId?: string;
	branch?: string;
	token?: string;
	apiKey?: string;
}

export interface CollectionListOptions {
	limit?: number;
	offset?: number;
	filter?: Record<string, unknown>;
	orderBy?: string;
	orderDir?: "asc" | "desc";
	[key: string]: unknown;
}

export interface FlagEvaluationContext {
	targetingKey?: string;
	[key: string]: unknown;
}

export interface SecretMetadata {
	key: string;
	scope: string;
	version: number;
	createdAt?: string;
	updatedAt?: string;
	[key: string]: unknown;
}

export interface CakebaseHttpErrorBody {
	error?: string;
	code?: string;
	message?: string;
	[key: string]: unknown;
}

export class CakebaseClientError extends Error {
	readonly status: number;
	readonly code?: string;
	readonly body: unknown;

	constructor(message: string, status: number, body: unknown, code?: string) {
		super(message);
		this.name = "CakebaseClientError";
		this.status = status;
		this.body = body;
		this.code = code;
	}
}

export interface CakebaseServerClient {
	readonly baseUrl: string;
	readonly tenantId?: string;
	readonly branch?: string;
	request<T = unknown>(path: string, init?: RequestInit): Promise<T>;
	withContext(override: CakebaseRequestContextOverride): CakebaseServerClient;
	collections: {
		list<T = Record<string, unknown>>(collection: string, opts?: CollectionListOptions): Promise<T>;
		get<T = Record<string, unknown>>(collection: string, id: string): Promise<T>;
		create<T = Record<string, unknown>>(
			collection: string,
			data: Record<string, unknown>,
		): Promise<T>;
		update<T = Record<string, unknown>>(
			collection: string,
			id: string,
			data: Record<string, unknown>,
		): Promise<T>;
		delete<T = unknown>(collection: string, id: string): Promise<T>;
	};
	rpc<TInput = unknown, TOutput = unknown>(name: string, input?: TInput): Promise<TOutput>;
	workflows: {
		trigger<TInput = unknown, TOutput = unknown>(name: string, input?: TInput): Promise<TOutput>;
		sendEvent<TPayload = unknown, TOutput = unknown>(
			event: string,
			payload?: TPayload,
		): Promise<TOutput>;
	};
	flags: {
		evaluate<T = unknown>(key: string, context?: FlagEvaluationContext): Promise<T>;
		evaluateAll<T = unknown>(context?: FlagEvaluationContext): Promise<T>;
	};
	i18n: {
		getBundle<T = Record<string, string>>(locale: string, namespace: string): Promise<T>;
	};
	auth: {
		login<T = unknown>(input: {
			email: string;
			password: string;
			totpCode?: string;
		}): Promise<T>;
		register<T = unknown>(input: {
			email: string;
			password: string;
			role?: string;
			claims?: Record<string, unknown>;
			turnstileToken?: string;
		}): Promise<T>;
		me<T = unknown>(): Promise<T>;
	};
	secrets: {
		list<T = { secrets: SecretMetadata[] }>(opts?: { scope?: string }): Promise<T>;
		set<T = unknown>(input: {
			key: string;
			value: string;
			scope?: string;
		}): Promise<T>;
		delete<T = unknown>(key: string): Promise<T>;
		rotate<T = unknown>(input?: { key?: string; newKeyVersion?: number }): Promise<T>;
	};
}

function normalizeBaseUrl(baseUrl: string): string {
	return baseUrl.replace(/\/+$/, "");
}

function buildUrl(baseUrl: string, path: string): string {
	if (/^https?:\/\//i.test(path)) {
		return path;
	}
	const normalizedPath = path.startsWith("/") ? path : `/${path}`;
	return `${baseUrl}${normalizedPath}`;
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

async function parseResponseBody(res: Response): Promise<unknown> {
	if (res.status === 204 || res.status === 304) {
		return undefined;
	}
	const text = await res.text();
	if (!text) return undefined;
	const contentType = res.headers.get("content-type") ?? "";
	if (contentType.includes("application/json")) {
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return text;
		}
	}
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return text;
	}
}

export function createServerClient(opts: CakebaseServerClientOptions): CakebaseServerClient {
	const baseUrl = normalizeBaseUrl(opts.baseUrl);
	const fetchImpl: FetchLike = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);

	const applyHeaders = (init?: RequestInit): Headers => {
		const headers = new Headers(init?.headers);
		if (opts.tenantId && !headers.has("x-cakebase-tenant")) {
			headers.set("x-cakebase-tenant", opts.tenantId);
		}
		if (opts.branch && !headers.has("x-cakebase-branch")) {
			headers.set("x-cakebase-branch", opts.branch);
		}
		if (opts.proxySecret) {
			headers.set("x-cakebase-proxy-secret", opts.proxySecret);
		}
		if (opts.token && !headers.has("authorization")) {
			headers.set("authorization", `Bearer ${opts.token}`);
		}
		if (opts.apiKey && !headers.has("x-api-key")) {
			headers.set("x-api-key", opts.apiKey);
		}
		return headers;
	};

	const request = async <T = unknown>(path: string, init?: RequestInit): Promise<T> => {
		const headers = applyHeaders(init);
		const url = buildUrl(baseUrl, path);
		const res = await fetchImpl(url, {
			...init,
			headers,
		});
		const body = await parseResponseBody(res);
		if (!res.ok) {
			const errObj =
				body && typeof body === "object" ? (body as CakebaseHttpErrorBody) : undefined;
			const message =
				errObj?.error ??
				errObj?.message ??
				`Cakebase request failed (${res.status}) for ${path}`;
			throw new CakebaseClientError(
				message,
				res.status,
				body,
				typeof errObj?.code === "string" ? errObj.code : undefined,
			);
		}
		return body as T;
	};

	const jsonRequest = <T>(method: string, path: string, body?: unknown): Promise<T> => {
		const headers: Record<string, string> = {};
		let serialized: string | undefined;
		if (body !== undefined) {
			headers["content-type"] = "application/json";
			serialized = JSON.stringify(body);
		}
		return request<T>(path, {
			method,
			headers,
			body: serialized,
		});
	};

	const client: CakebaseServerClient = {
		baseUrl,
		tenantId: opts.tenantId,
		branch: opts.branch,
		request,
		withContext(override: CakebaseRequestContextOverride): CakebaseServerClient {
			return createServerClient({
				...opts,
				tenantId: override.tenantId ?? opts.tenantId,
				branch: override.branch ?? opts.branch,
				token: override.token ?? opts.token,
				apiKey: override.apiKey ?? opts.apiKey,
			});
		},
		collections: {
			list<T = Record<string, unknown>>(
				collection: string,
				listOpts?: CollectionListOptions,
			): Promise<T> {
				return request<T>(
					`/v1/collections/${encodeURIComponent(collection)}${buildListQuery(listOpts)}`,
					{ method: "GET" },
				);
			},
			get<T = Record<string, unknown>>(collection: string, id: string): Promise<T> {
				return request<T>(
					`/v1/collections/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
					{ method: "GET" },
				);
			},
			create<T = Record<string, unknown>>(
				collection: string,
				data: Record<string, unknown>,
			): Promise<T> {
				return jsonRequest<T>(
					"POST",
					`/v1/collections/${encodeURIComponent(collection)}`,
					data,
				);
			},
			update<T = Record<string, unknown>>(
				collection: string,
				id: string,
				data: Record<string, unknown>,
			): Promise<T> {
				return jsonRequest<T>(
					"PATCH",
					`/v1/collections/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
					data,
				);
			},
			delete<T = unknown>(collection: string, id: string): Promise<T> {
				return request<T>(
					`/v1/collections/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
					{ method: "DELETE" },
				);
			},
		},
		rpc<TInput = unknown, TOutput = unknown>(name: string, input?: TInput): Promise<TOutput> {
			return jsonRequest<TOutput>(
				"POST",
				`/v1/rpc/${encodeURIComponent(name)}`,
				input ?? {},
			);
		},
		workflows: {
			trigger<TInput = unknown, TOutput = unknown>(
				name: string,
				input?: TInput,
			): Promise<TOutput> {
				return jsonRequest<TOutput>(
					"POST",
					`/v1/workflows/${encodeURIComponent(name)}/trigger`,
					input ?? {},
				);
			},
			sendEvent<TPayload = unknown, TOutput = unknown>(
				event: string,
				payload?: TPayload,
			): Promise<TOutput> {
				return jsonRequest<TOutput>(
					"POST",
					`/v1/workflows/events/${encodeURIComponent(event)}`,
					payload ?? {},
				);
			},
		},
		flags: {
			evaluate<T = unknown>(key: string, context: FlagEvaluationContext = {}): Promise<T> {
				return jsonRequest<T>(
					"POST",
					`/ofrep/v1/evaluate/flags/${encodeURIComponent(key)}`,
					{ context },
				);
			},
			evaluateAll<T = unknown>(context: FlagEvaluationContext = {}): Promise<T> {
				return jsonRequest<T>("POST", "/ofrep/v1/evaluate/flags", { context });
			},
		},
		i18n: {
			getBundle<T = Record<string, string>>(locale: string, namespace: string): Promise<T> {
				return request<T>(
					`/v1/i18n/${encodeURIComponent(locale)}/${encodeURIComponent(namespace)}`,
					{ method: "GET" },
				);
			},
		},
		auth: {
			login<T = unknown>(input: {
				email: string;
				password: string;
				totpCode?: string;
			}): Promise<T> {
				return jsonRequest<T>("POST", "/v1/auth/login", input);
			},
			register<T = unknown>(input: {
				email: string;
				password: string;
				role?: string;
				claims?: Record<string, unknown>;
				turnstileToken?: string;
			}): Promise<T> {
				return jsonRequest<T>("POST", "/v1/auth/register", input);
			},
			me<T = unknown>(): Promise<T> {
				return request<T>("/v1/auth/me", { method: "GET" });
			},
		},
		secrets: {
			list<T = { secrets: SecretMetadata[] }>(listOpts?: { scope?: string }): Promise<T> {
				const qs = listOpts?.scope
					? `?scope=${encodeURIComponent(listOpts.scope)}`
					: "";
				return request<T>(`/_admin/api/secrets${qs}`, { method: "GET" });
			},
			set<T = unknown>(input: { key: string; value: string; scope?: string }): Promise<T> {
				return jsonRequest<T>("POST", "/_admin/api/secrets", input);
			},
			delete<T = unknown>(key: string): Promise<T> {
				return request<T>(`/_admin/api/secrets/${encodeURIComponent(key)}`, {
					method: "DELETE",
				});
			},
			rotate<T = unknown>(input?: { key?: string; newKeyVersion?: number }): Promise<T> {
				return jsonRequest<T>("POST", "/_admin/api/secrets/rotate", input ?? {});
			},
		},
	};

	return client;
}
