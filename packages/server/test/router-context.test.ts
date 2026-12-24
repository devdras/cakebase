import { describe, expect, test } from "bun:test";
import {
	ADMIN_ASSETS,
	Router,
	composeMiddlewares,
	getCurrentContext,
	isRoleAllowed,
	resolveRequestContext,
	runWithContext,
	serveAdminAsset,
} from "../src/index.ts";

describe("context", () => {
	test("runWithContext / getCurrentContext isolates async flows", async () => {
		expect(getCurrentContext()).toBeUndefined();

		const [a, b] = await Promise.all([
			runWithContext({ tenantId: "t1", branch: "main", requestId: "r1" }, async () => {
				await Bun.sleep(10);
				return getCurrentContext();
			}),
			runWithContext({ tenantId: "t2", branch: "feat-a", requestId: "r2" }, async () => {
				await Bun.sleep(5);
				return getCurrentContext();
			}),
		]);

		expect(a?.tenantId).toBe("t1");
		expect(a?.branch).toBe("main");
		expect(b?.tenantId).toBe("t2");
		expect(b?.branch).toBe("feat-a");
	});

	test("resolveRequestContext reads headers with fallbacks", async () => {
		const req = new Request("http://localhost:8080/v1/collections/posts", {
			headers: {
				"x-cakebase-tenant": "acme",
				"x-cakebase-branch": "preview-1",
				"x-request-id": "req-123",
				"x-cakebase-actor": "user-42",
			},
		});
		const ctx = await resolveRequestContext(req);
		expect(ctx).toEqual({
			tenantId: "acme",
			branch: "preview-1",
			requestId: "req-123",
			actorId: "user-42",
		});
	});

	test("resolveRequestContext extracts subdomain branch and ignores reserved names", async () => {
		const featReq = new Request("http://staging.localhost:8080/healthz", {
			headers: { host: "staging.localhost:8080" },
		});
		expect((await resolveRequestContext(featReq)).branch).toBe("staging");

		const localReq = new Request("http://beta.cakebase.local/healthz", {
			headers: { host: "beta.cakebase.local" },
		});
		expect((await resolveRequestContext(localReq)).branch).toBe("beta");

		for (const ignored of ["www", "api", "admin", "localhost", "127"]) {
			const req = new Request(`http://${ignored}.localhost:8080/healthz`, {
				headers: { host: `${ignored}.localhost:8080` },
			});
			expect((await resolveRequestContext(req)).branch).toBe("main");
		}
	});

	test("resolveRequestContext calls resolveCohortBranch when no header or subdomain", async () => {
		const req = new Request("http://localhost:8080/healthz");
		const ctx = await resolveRequestContext(req, {
			resolveCohortBranch: () => "cohort-b",
		});
		expect(ctx.branch).toBe("cohort-b");
	});
});

describe("Router", () => {
	test("matches static, :param, and *wildcard routes", () => {
		const router = new Router();
		const noop = () => new Response("ok");
		router.add("GET", "/healthz", noop);
		router.add("GET", "/v1/collections/:name/:id", noop);
		router.add("GET", "/_admin/*path", noop);

		expect(router.match("GET", "/healthz")?.params).toEqual({});
		expect(router.match("POST", "/healthz")).toBeNull();
		expect(router.match("GET", "/v1/collections/posts/abc%20123")?.params).toEqual({
			name: "posts",
			id: "abc 123",
		});
		expect(router.match("GET", "/_admin/assets/app.js")?.params).toEqual({
			path: "assets/app.js",
		});
	});

	test("isRoleAllowed enforces server role gating", () => {
		const router = new Router();
		const noop = () => new Response("ok");
		router.add("GET", "/public", noop);
		router.add("GET", "/admin", noop, { roles: ["all", "admin"] });
		router.add("GET", "/api", noop, { roles: ["all", "api"] });

		const [, adminRoute, apiRoute] = router.routes;
		expect(isRoleAllowed(router.routes[0], "worker")).toBe(true);
		expect(isRoleAllowed(adminRoute, "all")).toBe(true);
		expect(isRoleAllowed(adminRoute, "admin")).toBe(true);
		expect(isRoleAllowed(adminRoute, "api")).toBe(false);
		expect(isRoleAllowed(apiRoute, "api")).toBe(true);
		expect(isRoleAllowed(apiRoute, "admin")).toBe(false);
	});

	test("composeMiddlewares executes in onion order and prevents double next()", async () => {
		const order: string[] = [];
		const handler = composeMiddlewares(
			[
				async (_ctx, next) => {
					order.push("mw1-before");
					const res = await next();
					order.push("mw1-after");
					return res;
				},
				async (_ctx, next) => {
					order.push("mw2-before");
					const res = await next();
					order.push("mw2-after");
					return res;
				},
			],
			() => {
				order.push("handler");
				return new Response("done");
			},
		);

		const res = await handler({
			req: new Request("http://localhost/test"),
			url: new URL("http://localhost/test"),
			params: {},
			requestContext: { tenantId: "default", branch: "main" },
			state: {},
		});
		expect(await res.text()).toBe("done");
		expect(order).toEqual(["mw1-before", "mw2-before", "handler", "mw2-after", "mw1-after"]);

		const badHandler = composeMiddlewares(
			[
				async (_ctx, next) => {
					await next();
					return next();
				},
			],
			() => new Response("ok"),
		);
		await expect(
			badHandler({
				req: new Request("http://localhost/test"),
				url: new URL("http://localhost/test"),
				params: {},
				requestContext: { tenantId: "default", branch: "main" },
				state: {},
			}),
		).rejects.toThrow("next() called multiple times");
	});
});

describe("serveAdminAsset", () => {
	test("serves index.html for /_admin, /_admin/, and SPA fallback routes", async () => {
		for (const path of ["/_admin", "/_admin/", "/_admin/branches/main"]) {
			const res = serveAdminAsset(path, new Request(`http://localhost${path}`));
			expect(res).not.toBeNull();
			expect(res?.status).toBe(200);
			expect(res?.headers.get("content-type")).toContain("text/html");
			expect(res?.headers.get("etag")).toBe(ADMIN_ASSETS["index.html"].etag);
			const body = await res?.text();
			expect(body).toContain("Cakebase Admin");
		}
	});

	test("returns 304 on matching If-None-Match ETag", () => {
		const etag = ADMIN_ASSETS["index.html"].etag;
		const res = serveAdminAsset(
			"/_admin",
			new Request("http://localhost/_admin", {
				headers: { "if-none-match": etag },
			}),
		);
		expect(res?.status).toBe(304);
		expect(res?.headers.get("etag")).toBe(etag);
	});

	test("returns null for non-admin paths", () => {
		expect(serveAdminAsset("/healthz", new Request("http://localhost/healthz"))).toBeNull();
	});
});
