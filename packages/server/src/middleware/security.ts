import type { FetchLike } from "@cakebase/auth";
import type { Middleware, RouteContext } from "../router.ts";

export interface IdempotencyEntry {
  status: "in_flight" | "completed";
  responseStatus?: number;
  responseHeaders?: Array<[string, string]>;
  responseBody?: ArrayBuffer;
  createdAt: number;
}

export interface SecurityMiddlewareOptions {
  accessMode?: "proxy_only" | "direct";
  proxySecret?: string;
  allowedOrigins?: string[];
  turnstileSecret?: string;
  turnstileFetch?: FetchLike;
  idempotencyStore?: Map<string, IdempotencyEntry>;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH"]);

function isProxyExemptPath(pathname: string): boolean {
  return (
    pathname === "/healthz" ||
    pathname === "/readyz" ||
    pathname === "/_admin" ||
    pathname.startsWith("/_admin/")
  );
}

function timingSafeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyTurnstileToken(params: {
  token?: string | null;
  secret: string;
  remoteIp?: string;
  fetchImpl?: FetchLike;
}): Promise<boolean> {
  if (!params.token) {
    return false;
  }
  const fetchFn: FetchLike = params.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    secret: params.secret,
    response: params.token,
  });
  if (params.remoteIp) {
    body.set("remoteip", params.remoteIp);
  }
  const res = await fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    return false;
  }
  const data = (await res.json()) as { success?: boolean };
  return data.success === true;
}

function withCorsHeaders(response: Response, origin: string | null): Response {
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-credentials", "true");
  headers.set("vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(status: number, error: string, code: string): Response {
  return new Response(JSON.stringify({ error, code }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function createSecurityMiddleware(opts: SecurityMiddlewareOptions): Middleware {
  const accessMode = opts.accessMode ?? "direct";
  const allowedOrigins = opts.allowedOrigins ? new Set(opts.allowedOrigins) : null;
  const idempotencyStore = opts.idempotencyStore ?? new Map<string, IdempotencyEntry>();

  return async (ctx: RouteContext, next: () => Promise<Response>): Promise<Response> => {
    const { req, url, requestContext } = ctx;
    const method = req.method.toUpperCase();
    const origin = req.headers.get("origin");

    // 1. Strict ALLOWED_ORIGINS check
    if (allowedOrigins && allowedOrigins.size > 0 && origin) {
      const originAllowed = allowedOrigins.has("*") || allowedOrigins.has(origin);
      if (!originAllowed) {
        return jsonError(403, `Origin "${origin}" is not allowed`, "ORIGIN_NOT_ALLOWED");
      }
    }

    // 2. CORS preflight handling
    if (method === "OPTIONS" && origin) {
      const allowOrigin =
        !allowedOrigins || allowedOrigins.size === 0 || allowedOrigins.has("*") || allowedOrigins.has(origin)
          ? origin
          : null;
      if (!allowOrigin) {
        return jsonError(403, `Origin "${origin}" is not allowed`, "ORIGIN_NOT_ALLOWED");
      }
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": allowOrigin,
          "access-control-allow-credentials": "true",
          "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          "access-control-allow-headers":
            "content-type, authorization, x-api-key, x-cakebase-branch, x-cakebase-tenant, x-cakebase-proxy-secret, idempotency-key, cf-turnstile-response",
          "access-control-max-age": "86400",
          vary: "Origin",
        },
      });
    }

    // 3. ACCESS_MODE=proxy_only enforcement
    if (accessMode === "proxy_only" && !isProxyExemptPath(url.pathname)) {
      const provided = req.headers.get("x-cakebase-proxy-secret") ?? "";
      if (!opts.proxySecret || !provided || !timingSafeCompare(provided, opts.proxySecret)) {
        return withCorsHeaders(
          jsonError(403, "Direct access denied: valid proxy secret required", "PROXY_REQUIRED"),
          origin,
        );
      }
    }

    // 4. Idempotency-Key handling for mutating requests
    const idempotencyKey = MUTATING_METHODS.has(method)
      ? req.headers.get("idempotency-key")?.trim()
      : undefined;

    if (!idempotencyKey) {
      const res = await next();
      return withCorsHeaders(res, origin);
    }

    const scopedKey = `${requestContext.tenantId}:${requestContext.branch}:${method}:${url.pathname}:${idempotencyKey}`;
    const existing = idempotencyStore.get(scopedKey);

    if (existing) {
      if (existing.status === "in_flight") {
        return withCorsHeaders(
          jsonError(409, "A request with this Idempotency-Key is already in progress", "IDEMPOTENCY_CONFLICT"),
          origin,
        );
      }
      const replayHeaders = new Headers(existing.responseHeaders ?? []);
      replayHeaders.set("x-idempotent-replay", "true");
      const replayRes = new Response(existing.responseBody ? existing.responseBody.slice(0) : null, {
        status: existing.responseStatus ?? 200,
        headers: replayHeaders,
      });
      return withCorsHeaders(replayRes, origin);
    }

    idempotencyStore.set(scopedKey, { status: "in_flight", createdAt: Date.now() });

    try {
      const res = await next();
      const bodyBuf = await res.clone().arrayBuffer();
      const headerEntries: Array<[string, string]> = [];
      res.headers.forEach((v, k) => {
        headerEntries.push([k, v]);
      });

      idempotencyStore.set(scopedKey, {
        status: "completed",
        responseStatus: res.status,
        responseHeaders: headerEntries,
        responseBody: bodyBuf,
        createdAt: Date.now(),
      });

      return withCorsHeaders(res, origin);
    } catch (err) {
      idempotencyStore.delete(scopedKey);
      throw err;
    }
  };
}
