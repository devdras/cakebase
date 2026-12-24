import { describe, expect, test } from "bun:test";
import {
	CakebaseClientError,
	TourOverlayController,
	computeJitteredBackoffMs,
	createBrowserClient,
	createJitteredStream,
	createNextProxy,
	createNuxtHandler,
	createServerClient,
	createSolidStartMiddleware,
	createSvelteKitHandle,
	createTanStackProxy,
	forwardToCakebase,
	type EventSourceLike,
	type FetchLike,
	type WebSocketLike,
} from "../src/index.ts";

interface CapturedCall {
	url: string;
	method: string;
	headers: Headers;
	bodyText?: string;
}

function createMockFetch(
	handler: (call: CapturedCall) => Response | Promise<Response> = () =>
		new Response(JSON.stringify({ ok: true }), {
			status: 200,
			headers: { "content-type": "application/json" },
		}),
): { fetchImpl: FetchLike; calls: CapturedCall[] } {
	const calls: CapturedCall[] = [];
	const fetchImpl: FetchLike = async (input, init) => {
		const url =
			typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const method = (
			init?.method ?? (input instanceof Request ? input.method : "GET")
		).toUpperCase();
		const headers = new Headers(
			init?.headers ?? (input instanceof Request ? input.headers : undefined),
		);
		let bodyText: string | undefined;
		if (init?.body !== undefined && init.body !== null) {
			if (typeof init.body === "string") {
				bodyText = init.body;
			} else if (init.body instanceof ReadableStream) {
				bodyText = await new Response(init.body).text();
			} else {
				bodyText = String(init.body);
			}
		}
		const call: CapturedCall = { url, method, headers, bodyText };
		calls.push(call);
		return handler(call);
	};
	return { fetchImpl, calls };
}

describe("@cakebase/sdk/server", () => {
	test("propagates context headers and scopes withContext without mutating base client", async () => {
		const { fetchImpl, calls } = createMockFetch();
		const base = createServerClient({
			baseUrl: "http://cakebase.internal:8080/",
			proxySecret: "sec_123",
			tenantId: "tenant_a",
			branch: "main",
			token: "tok_base",
			apiKey: "key_base",
			fetchImpl,
		});

		const scoped = base.withContext({
			tenantId: "tenant_b",
			branch: "feat-x",
			token: "tok_scoped",
		});

		await base.collections.list("todos", { limit: 10, filter: { done: false } });
		await scoped.collections.get("todos", "todo_1");

		expect(base.tenantId).toBe("tenant_a");
		expect(base.branch).toBe("main");
		expect(scoped.tenantId).toBe("tenant_b");
		expect(scoped.branch).toBe("feat-x");

		expect(calls[0]?.url).toBe(
			"http://cakebase.internal:8080/v1/collections/todos?limit=10&filter=%7B%22done%22%3Afalse%7D",
		);
		expect(calls[0]?.headers.get("x-cakebase-tenant")).toBe("tenant_a");
		expect(calls[0]?.headers.get("x-cakebase-branch")).toBe("main");
		expect(calls[0]?.headers.get("x-cakebase-proxy-secret")).toBe("sec_123");
		expect(calls[0]?.headers.get("authorization")).toBe("Bearer tok_base");
		expect(calls[0]?.headers.get("x-api-key")).toBe("key_base");

		expect(calls[1]?.url).toBe("http://cakebase.internal:8080/v1/collections/todos/todo_1");
		expect(calls[1]?.headers.get("x-cakebase-tenant")).toBe("tenant_b");
		expect(calls[1]?.headers.get("x-cakebase-branch")).toBe("feat-x");
		expect(calls[1]?.headers.get("authorization")).toBe("Bearer tok_scoped");
	});

	test("covers collections, rpc, workflows, flags, i18n, auth, secrets, and throws CakebaseClientError", async () => {
		const { fetchImpl, calls } = createMockFetch((call) => {
			if (call.url.endsWith("/v1/auth/me")) {
				return new Response(JSON.stringify({ error: "Unauthorized", code: "UNAUTHORIZED" }), {
					status: 401,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});

		const client = createServerClient({ baseUrl: "http://localhost:9000", fetchImpl });

		await client.collections.create("posts", { title: "Hi" });
		await client.collections.update("posts", "p1", { title: "Hello" });
		await client.collections.delete("posts", "p1");
		await client.rpc("sum", { a: 1, b: 2 });
		await client.workflows.trigger("onboard", { userId: "u1" });
		await client.workflows.sendEvent("user.verified", { userId: "u1" });
		await client.flags.evaluate("dark_mode", { targetingKey: "u1" });
		await client.flags.evaluateAll({ targetingKey: "u1" });
		await client.i18n.getBundle("en", "common");
		await client.auth.login({ email: "a@b.com", password: "pw" });
		await client.auth.register({ email: "a@b.com", password: "pw" });
		await client.secrets.list({ scope: "build_public" });
		await client.secrets.set({
			key: "API_URL",
			value: "https://example.com",
			scope: "build_public",
		});
		await client.secrets.delete("API_URL");
		await client.secrets.rotate({ newKeyVersion: 2 });

		expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
			"POST /v1/collections/posts",
			"PATCH /v1/collections/posts/p1",
			"DELETE /v1/collections/posts/p1",
			"POST /v1/rpc/sum",
			"POST /v1/workflows/onboard/trigger",
			"POST /v1/workflows/events/user.verified",
			"POST /ofrep/v1/evaluate/flags/dark_mode",
			"POST /ofrep/v1/evaluate/flags",
			"GET /v1/i18n/en/common",
			"POST /v1/auth/login",
			"POST /v1/auth/register",
			"GET /_admin/api/secrets",
			"POST /_admin/api/secrets",
			"DELETE /_admin/api/secrets/API_URL",
			"POST /_admin/api/secrets/rotate",
		]);

		let thrown: unknown;
		try {
			await client.auth.me();
		} catch (err) {
			thrown = err;
		}
		expect(thrown).toBeInstanceOf(CakebaseClientError);
		expect((thrown as CakebaseClientError).status).toBe(401);
		expect((thrown as CakebaseClientError).code).toBe("UNAUTHORIZED");
	});
});

describe("@cakebase/sdk/proxy", () => {
	test("strips spoofed proxy secret, injects trusted headers, removes hop-by-hop headers, and enforces allowlist", async () => {
		const { fetchImpl, calls } = createMockFetch(() => {
			return new Response(JSON.stringify({ data: 42 }), {
				status: 200,
				headers: {
					"content-type": "application/json",
					"x-cakebase-proxy-secret": "should-never-leak",
					connection: "keep-alive, x-internal-hop",
					"x-internal-hop": "secret",
				},
			});
		});

		const req = new Request("https://app.example.com/api/cakebase/v1/collections/items?limit=5", {
			method: "GET",
			headers: {
				"x-cakebase-proxy-secret": "spoofed",
				connection: "upgrade",
				upgrade: "h2c",
				"x-custom": "ok",
			},
		});

		const res = await forwardToCakebase(req, {
			targetUrl: "http://127.0.0.1:8080",
			proxySecret: "real_secret",
			resolveTenant: () => "acme",
			resolveBranch: () => "staging",
			resolveToken: () => "jwt_token",
			allowedPathPrefixes: ["/v1/collections"],
			fetchImpl,
		});

		expect(res.status).toBe(200);
		expect(res.headers.get("x-cakebase-proxy-secret")).toBeNull();
		expect(res.headers.get("connection")).toBeNull();
		expect(res.headers.get("x-internal-hop")).toBeNull();

		expect(calls[0]?.url).toBe("http://127.0.0.1:8080/v1/collections/items?limit=5");
		expect(calls[0]?.headers.get("x-cakebase-proxy-secret")).toBe("real_secret");
		expect(calls[0]?.headers.get("x-cakebase-tenant")).toBe("acme");
		expect(calls[0]?.headers.get("x-cakebase-branch")).toBe("staging");
		expect(calls[0]?.headers.get("authorization")).toBe("Bearer jwt_token");
		expect(calls[0]?.headers.get("upgrade")).toBeNull();
		expect(calls[0]?.headers.get("x-custom")).toBe("ok");

		const blocked = await forwardToCakebase(
			new Request("https://app.example.com/api/cakebase/_admin/api/secrets"),
			{
				targetUrl: "http://127.0.0.1:8080",
				allowedPathPrefixes: ["/v1/collections"],
				fetchImpl,
			},
		);
		expect(blocked.status).toBe(403);
	});

	test("all 5 framework proxy adapters match prefix and pass through non-matching routes", async () => {
		const { fetchImpl } = createMockFetch();
		const opts = { targetUrl: "http://127.0.0.1:8080", fetchImpl };

		const apiReq = new Request("https://app.example.com/api/cakebase/v1/rpc/ping");
		const pageReq = new Request("https://app.example.com/dashboard");

		const nextProxy = createNextProxy(opts);
		expect(await nextProxy(pageReq)).toBeUndefined();
		expect((await nextProxy(apiReq))?.status).toBe(200);

		const tanstackProxy = createTanStackProxy(opts);
		expect(await tanstackProxy(pageReq)).toBeNull();
		expect((await tanstackProxy(apiReq))?.status).toBe(200);

		const svelteHandle = createSvelteKitHandle(opts);
		let resolvedPage = false;
		const sveltePageRes = await svelteHandle({
			event: { request: pageReq, url: new URL(pageReq.url) },
			resolve: () => {
				resolvedPage = true;
				return new Response("svelte-page");
			},
		});
		expect(resolvedPage).toBe(true);
		expect(await sveltePageRes.text()).toBe("svelte-page");
		expect(
			(
				await svelteHandle({
					event: { request: apiReq, url: new URL(apiReq.url) },
					resolve: () => new Response("unexpected"),
				})
			).status,
		).toBe(200);

		const nuxtHandler = createNuxtHandler(opts);
		expect(await nuxtHandler({ web: { request: pageReq } })).toBeUndefined();
		expect((await nuxtHandler({ web: { request: apiReq } }))?.status).toBe(200);
		expect(
			(
				await nuxtHandler({
					node: {
						req: {
							url: "/api/cakebase/v1/rpc/ping",
							method: "GET",
							headers: { host: "app.example.com" },
						},
					},
				})
			)?.status,
		).toBe(200);

		const solidMiddleware = createSolidStartMiddleware(opts);
		expect(await solidMiddleware({ request: pageReq })).toBeUndefined();
		expect((await solidMiddleware({ request: apiReq }))?.status).toBe(200);
	});
});

describe("@cakebase/sdk/client", () => {
	test("builds TanStack Query options and executes queryFn/mutationFn", async () => {
		const { fetchImpl, calls } = createMockFetch();
		const browser = createBrowserClient({
			baseUrl: "https://api.example.com",
			tenantId: "t1",
			branch: "main",
			getToken: () => "tok_ui",
			fetchImpl,
		});

		const listOpts = browser.collectionQueryOptions("notes", { limit: 20 });
		const recOpts = browser.recordQueryOptions("notes", "n1");
		const rpcOpts = browser.rpcMutationOptions<{ msg: string }, { ok: boolean }>("echo");
		const flagOpts = browser.flagQueryOptions("beta", { targetingKey: "u1" });
		const i18nOpts = browser.i18nQueryOptions("fr", "app");

		await listOpts.queryFn();
		await recOpts.queryFn();
		await rpcOpts.mutationFn({ msg: "hi" });
		await flagOpts.queryFn();
		await i18nOpts.queryFn();

		expect(calls.length).toBe(5);
		expect(calls[0]?.headers.get("authorization")).toBe("Bearer tok_ui");
		expect(calls[0]?.headers.get("x-cakebase-tenant")).toBe("t1");
		expect(calls[2]?.url).toBe("https://api.example.com/v1/rpc/echo");
		expect(calls[3]?.url).toBe("https://api.example.com/ofrep/v1/evaluate/flags/beta");
		expect(calls[4]?.url).toBe("https://api.example.com/v1/i18n/fr/app");
	});

	test("computes bounded full-jitter exponential backoff and reconnects SSE/WS", async () => {
		expect(computeJitteredBackoffMs(0, 250, 30_000, () => 0)).toBe(0);
		expect(computeJitteredBackoffMs(0, 250, 30_000, () => 0.5)).toBe(125);
		expect(computeJitteredBackoffMs(1, 250, 30_000, () => 1)).toBe(500);
		expect(computeJitteredBackoffMs(20, 250, 30_000, () => 1)).toBe(30_000);

		const createdEs: FakeEs[] = [];
		class FakeEs implements EventSourceLike {
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onopen: ((ev: unknown) => void) | null = null;
			closed = false;
			constructor(public url: string) {
				createdEs.push(this);
			}
			close(): void {
				this.closed = true;
			}
		}

		const reconnectEvents: Array<{ attempt: number; delayMs: number }> = [];
		const messages: string[] = [];
		const sseStream = createJitteredStream({
			url: "https://api.example.com/v1/observability/logs/stream",
			transport: "sse",
			baseDelayMs: 5,
			maxDelayMs: 20,
			randomFn: () => 0.2,
			EventSourceImpl: FakeEs,
			onMessage: (data) => messages.push(data),
			onReconnect: (attempt, delayMs) => reconnectEvents.push({ attempt, delayMs }),
		});

		sseStream.start();
		createdEs[0]?.onmessage?.({ data: "hello" });
		createdEs[0]?.onerror?.(new Error("drop"));
		await new Promise((r) => setTimeout(r, 25));
		sseStream.stop();

		expect(messages).toEqual(["hello"]);
		expect(reconnectEvents.length).toBeGreaterThanOrEqual(1);
		expect(createdEs.length).toBeGreaterThanOrEqual(2);

		const createdWs: FakeWs[] = [];
		class FakeWs implements WebSocketLike {
			onmessage: ((ev: { data: string }) => void) | null = null;
			onerror: ((ev: unknown) => void) | null = null;
			onopen: ((ev: unknown) => void) | null = null;
			onclose: ((ev: unknown) => void) | null = null;
			closed = false;
			constructor(public url: string) {
				createdWs.push(this);
			}
			close(): void {
				this.closed = true;
			}
		}

		const wsStream = createJitteredStream({
			url: "wss://api.example.com/ws",
			transport: "ws",
			baseDelayMs: 5,
			maxDelayMs: 20,
			randomFn: () => 0.1,
			WebSocketImpl: FakeWs,
		});
		wsStream.start();
		createdWs[0]?.onclose?.({});
		await new Promise((r) => setTimeout(r, 25));
		wsStream.stop();
		expect(createdWs.length).toBeGreaterThanOrEqual(2);
	});

	test("sendTelemetry uses beaconImpl and falls back to fetch keepalive", async () => {
		const { fetchImpl, calls } = createMockFetch();
		let beaconUrl = "";
		let beaconCalled = 0;

		const withBeacon = createBrowserClient({
			baseUrl: "https://api.example.com",
			fetchImpl,
			beaconImpl: (url) => {
				beaconCalled += 1;
				beaconUrl = url;
				return true;
			},
		});
		expect(withBeacon.sendTelemetry({ event: "click" })).toBe(true);
		expect(beaconCalled).toBe(1);
		expect(beaconUrl).toBe("https://api.example.com/v1/telemetry/beacon");
		expect(calls.length).toBe(0);

		const withFallback = createBrowserClient({
			baseUrl: "https://api.example.com",
			fetchImpl,
			beaconImpl: () => false,
		});
		expect(withFallback.sendTelemetry([{ event: "view" }])).toBe(false);
		await new Promise((r) => setTimeout(r, 5));
		expect(calls.length).toBe(1);
		expect(calls[0]?.method).toBe("POST");
		expect(calls[0]?.url).toBe("https://api.example.com/v1/telemetry/beacon");
	});

	test("TourOverlayController runs full headless tour progression", async () => {
		const { fetchImpl, calls } = createMockFetch((call) => {
			if (call.url.includes("/v1/tours/active")) {
				return new Response(
					JSON.stringify({
						tours: [
							{
								id: "tour_1",
								name: "Welcome",
								steps: [
									{ title: "Step 1", body: "Start here", selector: "#start" },
									{ title: "Step 2", body: "Finish here", selector: "#done" },
								],
							},
							{
								id: "tour_2",
								name: "Tips",
								steps: [{ title: "Tip 1", body: "Shortcut" }],
							},
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});

		const controller = new TourOverlayController({
			baseUrl: "https://api.example.com",
			fetchImpl,
			buildHeaders: async () => new Headers({ "x-cakebase-tenant": "t1" }),
		});

		await controller.loadActiveTours({ userId: "u1", locale: "en", context: { plan: "pro" } });
		expect(controller.currentTour?.id).toBe("tour_1");
		expect(controller.currentStep?.title).toBe("Step 1");

		await controller.next();
		expect(controller.currentStep?.title).toBe("Step 2");

		await controller.prev();
		expect(controller.currentStep?.title).toBe("Step 1");

		await controller.next();
		await controller.complete();
		expect(controller.currentTour?.id).toBe("tour_2");

		await controller.dismiss();
		expect(controller.currentTour).toBeNull();
		expect(calls.some((c) => c.url.includes("/v1/tours/tour_1/progress"))).toBe(true);
		expect(calls.some((c) => c.url.includes("/v1/tours/tour_2/progress"))).toBe(true);
	});
});
