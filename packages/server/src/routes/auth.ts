import { AuthError, type AuthService, type FetchLike } from "@cakebase/auth";
import { listTrappedOutbound, type BranchManager } from "@cakebase/db";
import { verifyTurnstileToken } from "../middleware/security.ts";
import type { RouteContext, Router } from "../router.ts";

export interface AuthRoutesDeps {
  authService: AuthService;
  branchManager: BranchManager;
  turnstileSecret?: string;
  turnstileFetch?: FetchLike;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function handleError(err: unknown): Response {
  if (err instanceof AuthError) {
    return json({ error: err.message, code: err.code }, err.statusCode);
  }
  const msg = err instanceof Error ? err.message : "Internal server error";
  return json({ error: msg, code: "INTERNAL_ERROR" }, 500);
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = (await req.json()) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function checkTurnstile(
  ctx: RouteContext,
  body: Record<string, unknown>,
  deps: AuthRoutesDeps,
): Promise<Response | null> {
  if (!deps.turnstileSecret) return null;
  const token =
    ctx.req.headers.get("cf-turnstile-response") ??
    (typeof body.turnstileToken === "string" ? body.turnstileToken : undefined);
  const ok = await verifyTurnstileToken({
    token,
    secret: deps.turnstileSecret,
    fetchImpl: deps.turnstileFetch,
  });
  if (!ok) {
    return json({ error: "Turnstile verification failed", code: "TURNSTILE_FAILED" }, 403);
  }
  return null;
}

export function registerAuthRoutes(router: Router, deps: AuthRoutesDeps): void {
  const { authService, branchManager } = deps;

  const getConn = (ctx: RouteContext) => branchManager.getConnection(ctx.requestContext.branch);

  const requirePrincipal = async (ctx: RouteContext) => {
    const conn = await getConn(ctx);
    const principal = await authService.authenticateRequest(conn, ctx.req, ctx.requestContext.branch);
    if (!principal) {
      throw new AuthError("Authentication required", 401, "UNAUTHORIZED");
    }
    return { conn, principal };
  };

  router.add(
    "POST",
    "/v1/auth/register",
    async (ctx) => {
      try {
        const body = await readJsonBody(ctx.req);
        const turnstileErr = await checkTurnstile(ctx, body, deps);
        if (turnstileErr) return turnstileErr;

        const conn = await getConn(ctx);
        const result = await authService.register(conn, {
          email: String(body.email ?? ""),
          password: String(body.password ?? ""),
          tenantId: ctx.requestContext.tenantId,
          branch: ctx.requestContext.branch,
          role: typeof body.role === "string" ? body.role : undefined,
          claims:
            body.claims && typeof body.claims === "object" && !Array.isArray(body.claims)
              ? (body.claims as Record<string, unknown>)
              : undefined,
        });
        return json(result, 201);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/login",
    async (ctx) => {
      try {
        const body = await readJsonBody(ctx.req);
        const turnstileErr = await checkTurnstile(ctx, body, deps);
        if (turnstileErr) return turnstileErr;

        const conn = await getConn(ctx);
        const result = await authService.login(conn, {
          email: String(body.email ?? ""),
          password: String(body.password ?? ""),
          tenantId: ctx.requestContext.tenantId,
          branch: ctx.requestContext.branch,
          totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
        });
        return json(result, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/refresh",
    async (ctx) => {
      try {
        const body = await readJsonBody(ctx.req);
        const conn = await getConn(ctx);
        const result = await authService.refresh(conn, {
          refreshToken: String(body.refreshToken ?? ""),
          branch: ctx.requestContext.branch,
          tenantId: ctx.requestContext.tenantId,
        });
        return json(result, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/logout",
    async (ctx) => {
      try {
        const body = await readJsonBody(ctx.req);
        const conn = await getConn(ctx);
        const result = await authService.logout(conn, {
          refreshToken: String(body.refreshToken ?? ""),
        });
        return json(result, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "GET",
    "/v1/auth/me",
    async (ctx) => {
      try {
        const { principal } = await requirePrincipal(ctx);
        return json({ user: principal }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/totp/setup",
    async (ctx) => {
      try {
        const { conn, principal } = await requirePrincipal(ctx);
        const setup = await authService.setupTotp(conn, {
          userId: principal.userId,
          accountName: principal.email ?? principal.userId,
        });
        return json(setup, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/totp/confirm",
    async (ctx) => {
      try {
        const { conn, principal } = await requirePrincipal(ctx);
        const body = await readJsonBody(ctx.req);
        const confirmed = await authService.confirmTotp(
          conn,
          principal.userId,
          String(body.code ?? ""),
        );
        if (!confirmed) {
          return json({ error: "Invalid TOTP code", code: "INVALID_TOTP" }, 400);
        }
        return json({ verified: true }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/orgs",
    async (ctx) => {
      try {
        const { conn, principal } = await requirePrincipal(ctx);
        const body = await readJsonBody(ctx.req);
        const org = await authService.createOrg(conn, {
          name: String(body.name ?? ""),
          tenantId: ctx.requestContext.tenantId,
          ownerUserId: principal.kind === "jwt" ? principal.userId : undefined,
        });
        return json({ org }, 201);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "GET",
    "/v1/auth/orgs",
    async (ctx) => {
      try {
        const { conn, principal } = await requirePrincipal(ctx);
        const orgs = await authService.listOrgs(conn, {
          tenantId: ctx.requestContext.tenantId,
          userId: principal.kind === "jwt" ? principal.userId : undefined,
        });
        return json({ orgs }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/orgs/:orgId/members",
    async (ctx) => {
      try {
        const { conn } = await requirePrincipal(ctx);
        const body = await readJsonBody(ctx.req);
        const member = await authService.addOrgMember(conn, {
          orgId: ctx.params.orgId!,
          userId: String(body.userId ?? ""),
          role: typeof body.role === "string" ? body.role : undefined,
        });
        return json({ member }, 201);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/api-keys",
    async (ctx) => {
      try {
        const { conn, principal } = await requirePrincipal(ctx);
        const body = await readJsonBody(ctx.req);
        const scopes = Array.isArray(body.scopes)
          ? body.scopes.filter((s): s is string => typeof s === "string")
          : [];
        const created = await authService.createApiKey(conn, {
          name: String(body.name ?? "api-key"),
          tenantId: ctx.requestContext.tenantId,
          branch: ctx.requestContext.branch,
          environment: body.environment === "live" || body.environment === "test" ? body.environment : undefined,
          role: typeof body.role === "string" ? body.role : undefined,
          scopes,
          createdBy: principal.userId,
        });
        return json(created, 201);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "GET",
    "/v1/auth/api-keys",
    async (ctx) => {
      try {
        const { conn } = await requirePrincipal(ctx);
        const apiKeys = await authService.listApiKeys(conn, {
          tenantId: ctx.requestContext.tenantId,
          branch: ctx.requestContext.branch,
        });
        return json({ apiKeys }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "DELETE",
    "/v1/auth/api-keys/:id",
    async (ctx) => {
      try {
        const { conn } = await requirePrincipal(ctx);
        const revoked = await authService.revokeApiKey(
          conn,
          ctx.params.id!,
          ctx.requestContext.tenantId,
        );
        if (!revoked) {
          return json({ error: "API key not found", code: "NOT_FOUND" }, 404);
        }
        return json({ revoked: true }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "POST",
    "/v1/auth/webauthn/challenge",
    async (ctx) => {
      try {
        const body = await readJsonBody(ctx.req);
        const rpId = typeof body.rpId === "string" && body.rpId ? body.rpId : ctx.url.hostname;
        const origin =
          typeof body.origin === "string" && body.origin
            ? body.origin
            : ctx.req.headers.get("origin") ?? ctx.url.origin;
        const challenge = authService.createWebAuthnChallenge({
          rpId,
          origin,
          userId: typeof body.userId === "string" ? body.userId : undefined,
        });
        return json({ challenge }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "GET",
    "/v1/auth/oauth/:provider/start",
    async (ctx) => {
      try {
        const conn = await getConn(ctx);
        const redirectUri = ctx.url.searchParams.get("redirect_uri") ?? undefined;
        const res = await authService.createOAuthAuthUrl(conn, {
          provider: ctx.params.provider!,
          redirectUri,
          branch: ctx.requestContext.branch,
          tenantId: ctx.requestContext.tenantId,
        });
        return json(res, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "GET",
    "/v1/auth/oauth/:provider/callback",
    async (ctx) => {
      try {
        const code = ctx.url.searchParams.get("code") ?? "";
        const state = ctx.url.searchParams.get("state") ?? "";
        if (!code || !state) {
          return json({ error: "Missing code or state parameter", code: "BAD_REQUEST" }, 400);
        }
        const conn = await getConn(ctx);
        const tokens = await authService.handleOAuthCallback(conn, {
          provider: ctx.params.provider!,
          code,
          state,
        });
        return json(tokens, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "api"] },
  );

  router.add(
    "GET",
    "/_admin/api/auth/users",
    async (ctx) => {
      try {
        const conn = await getConn(ctx);
        const limitParam = ctx.url.searchParams.get("limit");
        const users = await authService.listUsers(conn, {
          tenantId: ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId,
          branch: ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch,
          limit: limitParam ? Number(limitParam) : undefined,
        });
        return json({ users }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "admin"] },
  );

  router.add(
    "GET",
    "/_admin/api/sink",
    async (ctx) => {
      try {
        const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
        const conn = await branchManager.getConnection(branch);
        const kindParam = ctx.url.searchParams.get("kind");
        const limitParam = ctx.url.searchParams.get("limit");
        const records = await listTrappedOutbound(conn, {
          branch,
          tenantId: ctx.url.searchParams.get("tenantId") ?? undefined,
          kind: kindParam === "email" || kindParam === "webhook" ? kindParam : undefined,
          limit: limitParam ? Number(limitParam) : undefined,
        });
        return json({ records }, 200);
      } catch (err) {
        return handleError(err);
      }
    },
    { roles: ["all", "admin"] },
  );
}
