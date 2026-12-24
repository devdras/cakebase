import { describe, expect, it } from "bun:test";
import {
  createSecurityMiddleware,
  verifyTurnstileToken,
  type IdempotencyEntry,
} from "../../server/src/middleware/security.ts";
import type { RouteContext } from "../../server/src/router.ts";

function makeCtx(req: Request, tenantId = "t1", branch = "main"): RouteContext {
  return {
    req,
    url: new URL(req.url),
    params: {},
    requestContext: { tenantId, branch, requestId: "req_1" },
    state: {},
  };
}

describe("security middleware", () => {
  it("enforces ACCESS_MODE=proxy_only while exempting /healthz, /readyz, and /_admin*", async () => {
    const mw = createSecurityMiddleware({
      accessMode: "proxy_only",
      proxySecret: "edge-secret",
    });

    const blocked = await mw(
      makeCtx(new Request("http://localhost/v1/items")),
      async () => new Response("ok", { status: 200 }),
    );
    expect(blocked.status).toBe(403);

    const allowed = await mw(
      makeCtx(
        new Request("http://localhost/v1/items", {
          headers: { "x-cakebase-proxy-secret": "edge-secret" },
        }),
      ),
      async () => new Response("ok", { status: 200 }),
    );
    expect(allowed.status).toBe(200);

    const health = await mw(
      makeCtx(new Request("http://localhost/healthz")),
      async () => new Response("ok", { status: 200 }),
    );
    expect(health.status).toBe(200);

    const admin = await mw(
      makeCtx(new Request("http://localhost/_admin/api/sink")),
      async () => new Response("ok", { status: 200 }),
    );
    expect(admin.status).toBe(200);
  });

  it("enforces ALLOWED_ORIGINS and handles CORS preflight OPTIONS", async () => {
    const mw = createSecurityMiddleware({
      allowedOrigins: ["https://app.example.com"],
    });

    const bad = await mw(
      makeCtx(
        new Request("http://localhost/v1/items", {
          headers: { origin: "https://evil.example.com" },
        }),
      ),
      async () => new Response("ok", { status: 200 }),
    );
    expect(bad.status).toBe(403);

    const preflight = await mw(
      makeCtx(
        new Request("http://localhost/v1/items", {
          method: "OPTIONS",
          headers: { origin: "https://app.example.com" },
        }),
      ),
      async () => new Response("should not run", { status: 500 }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://app.example.com");
  });

  it("caches Idempotency-Key replays and returns 409 for in-flight conflicts", async () => {
    const store = new Map<string, IdempotencyEntry>();
    const mw = createSecurityMiddleware({ idempotencyStore: store });
    let calls = 0;

    const first = await mw(
      makeCtx(
        new Request("http://localhost/v1/orders", {
          method: "POST",
          headers: { "idempotency-key": "idem-1" },
        }),
      ),
      async () => {
        calls++;
        return new Response(JSON.stringify({ id: "ord_1" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      },
    );
    expect(first.status).toBe(201);
    expect(calls).toBe(1);

    const replay = await mw(
      makeCtx(
        new Request("http://localhost/v1/orders", {
          method: "POST",
          headers: { "idempotency-key": "idem-1" },
        }),
      ),
      async () => {
        calls++;
        return new Response(JSON.stringify({ id: "ord_2" }), { status: 201 });
      },
    );
    expect(replay.status).toBe(201);
    expect(replay.headers.get("x-idempotent-replay")).toBe("true");
    expect(await replay.json()).toEqual({ id: "ord_1" });
    expect(calls).toBe(1);

    // Simulate in-flight entry
    store.set("t1:main:POST:/v1/orders:idem-busy", {
      status: "in_flight",
      createdAt: Date.now(),
    });
    const conflict = await mw(
      makeCtx(
        new Request("http://localhost/v1/orders", {
          method: "POST",
          headers: { "idempotency-key": "idem-busy" },
        }),
      ),
      async () => new Response("nope", { status: 200 }),
    );
    expect(conflict.status).toBe(409);
  });

  it("verifies Cloudflare Turnstile tokens via injected fetch", async () => {
    const ok = await verifyTurnstileToken({
      token: "valid-token",
      secret: "cf-secret",
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    expect(ok).toBe(true);

    const bad = await verifyTurnstileToken({
      token: "bad-token",
      secret: "cf-secret",
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    });
    expect(bad).toBe(false);
  });
});
