import {
	type BranchManager,
	type CollectionSchema,
	deleteRecord,
	getRecord,
	insertRecord,
	listRecords,
	updateRecord,
} from "@cakebase/db";
import {
	SecretNotFoundError,
	SecretScopeError,
	type SecretScope,
	type SecretsVault,
} from "@cakebase/secrets";
import { serveAdminAsset } from "./admin-assets.ts";
import { resolveRequestContext, runWithContext } from "./context.ts";
import {
	type Middleware,
	type RouteHandler,
	type RouteOptions,
	Router,
	type ServerRole,
	composeMiddlewares,
	isRoleAllowed,
} from "./router.ts";

export interface CakebaseServerDeps {
	branchManager: BranchManager;
	secretsVault: SecretsVault;
	role?: ServerRole;
	port?: number;
	hostname?: string;
	collections?: CollectionSchema[];
	extraRoutes?: (router: Router) => void;
	middlewares?: Middleware[];
	onShutdown?: () => Promise<void> | void;
}

export interface ServerAddress {
	url: string;
	port: number;
	hostname: string;
}

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			...extraHeaders,
		},
	});
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
	const text = await req.text();
	if (!text.trim()) {
		return {};
	}
	const parsed = JSON.parse(text);
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new SyntaxError("Request body must be a JSON object");
	}
	return parsed as Record<string, unknown>;
}

function parseOptionalInt(raw: string | null): number | undefined {
	if (raw === null || raw.trim() === "") return undefined;
	const n = Number.parseInt(raw, 10);
	return Number.isFinite(n) ? n : undefined;
}

function isNotFoundError(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const msg = "message" in err && typeof err.message === "string" ? err.message : "";
	return /not found|does not exist|no such table/i.test(msg);
}

export class CakebaseServer {
	private readonly branchManager: BranchManager;
	private readonly secretsVault: SecretsVault;
	private readonly role: ServerRole;
	private readonly port: number;
	private readonly hostname: string;
	private readonly collections: CollectionSchema[];
	private readonly onShutdown?: () => Promise<void> | void;
	private readonly router = new Router();
	private readonly middlewares: Middleware[] = [];
	private readonly startedAt = Date.now();

	private bunServer: ReturnType<typeof Bun.serve> | null = null;
	private inFlight = 0;
	private draining = false;
	private drainResolvers: Array<() => void> = [];

	constructor(deps: CakebaseServerDeps) {
		this.branchManager = deps.branchManager;
		this.secretsVault = deps.secretsVault;
		this.role = deps.role ?? "all";
		this.port = deps.port ?? 8080;
		this.hostname = deps.hostname ?? "127.0.0.1";
		this.collections = deps.collections ?? [];
		this.onShutdown = deps.onShutdown;

		if (deps.middlewares) {
			this.middlewares.push(...deps.middlewares);
		}

		this.registerBuiltinRoutes();

		if (deps.extraRoutes) {
			deps.extraRoutes(this.router);
		}
	}

	registerRoute(method: string, pattern: string, handler: RouteHandler, opts?: RouteOptions): this {
		this.router.add(method, pattern, handler, opts);
		return this;
	}

	use(middleware: Middleware): this {
		this.middlewares.push(middleware);
		return this;
	}

	private registerBuiltinRoutes(): void {
		// Health & readiness (always available regardless of role)
		this.router.add(
			"GET",
			"/healthz",
			() =>
				jsonResponse({
					status: "ok",
					role: this.role,
					uptimeMs: Date.now() - this.startedAt,
				}),
			{ tag: "health" },
		);

		this.router.add(
			"GET",
			"/readyz",
			async () => {
				try {
					const conn = await this.branchManager.getConnection("main");
					await conn.query("SELECT 1 AS ok");
					return jsonResponse({
						status: "ready",
						branch: "main",
						dialect: conn.dialect,
					});
				} catch {
					return jsonResponse({ status: "not_ready", error: "Database unavailable" }, 503);
				}
			},
			{ tag: "health" },
		);

		// Admin Branch API (all | admin) — register before /_admin/* wildcard
		const adminRoles: ServerRole[] = ["all", "admin"];

		this.router.add(
			"GET",
			"/_admin/api/branches/diff",
			async (ctx) => {
				const a = ctx.url.searchParams.get("a")?.trim();
				const b = ctx.url.searchParams.get("b")?.trim();
				if (!a || !b) {
					return jsonResponse({ error: "Query parameters 'a' and 'b' are required" }, 400);
				}
				const diff = await this.branchManager.diffBranches(a, b);
				return jsonResponse(diff);
			},
			{ roles: adminRoles, tag: "admin-branches" },
		);

		this.router.add(
			"GET",
			"/_admin/api/branches",
			async () => {
				const branches = await this.branchManager.listBranches();
				return jsonResponse({ branches });
			},
			{ roles: adminRoles, tag: "admin-branches" },
		);

		this.router.add(
			"POST",
			"/_admin/api/branches",
			async (ctx) => {
				const body = await readJsonBody(ctx.req);
				const name = typeof body.name === "string" ? body.name.trim() : "";
				const parentBranch =
					typeof body.parentBranch === "string" ? body.parentBranch.trim() : undefined;
				if (!name) {
					return jsonResponse({ error: "Field 'name' is required" }, 400);
				}
				const branch = await this.branchManager.createBranch(name, parentBranch);
				return jsonResponse({ branch }, 201);
			},
			{ roles: adminRoles, tag: "admin-branches" },
		);

		this.router.add(
			"DELETE",
			"/_admin/api/branches/:name",
			async (ctx) => {
				const name = ctx.params.name;
				await this.branchManager.deleteBranch(name);
				return jsonResponse({ deleted: true, name });
			},
			{ roles: adminRoles, tag: "admin-branches" },
		);

		// Admin Secrets API (all | admin) — metadata only, never return plaintext values
		this.router.add(
			"GET",
			"/_admin/api/secrets/audit",
			async (ctx) => {
				const projectId =
					ctx.url.searchParams.get("projectId") ?? ctx.url.searchParams.get("project") ?? undefined;
				const branch = ctx.url.searchParams.get("branch") ?? undefined;
				const limit = parseOptionalInt(ctx.url.searchParams.get("limit"));
				const logs = await this.secretsVault.listAuditLogs({
					...(projectId ? { projectId } : {}),
					...(branch ? { branch } : {}),
					...(limit !== undefined ? { limit } : {}),
				});
				return jsonResponse({ entries: logs });
			},
			{ roles: adminRoles, tag: "admin-secrets" },
		);

		this.router.add(
			"POST",
			"/_admin/api/secrets/rotate",
			async (ctx) => {
				const body = await readJsonBody(ctx.req);
				const projectId =
					typeof body.projectId === "string" && body.projectId.trim()
						? body.projectId.trim()
						: "default";
				const result = await this.secretsVault.rotateProjectDek(
					projectId,
					ctx.requestContext.actorId,
				);
				return jsonResponse({ rotated: true, projectId, result });
			},
			{ roles: adminRoles, tag: "admin-secrets" },
		);

		this.router.add(
			"GET",
			"/_admin/api/secrets",
			async (ctx) => {
				const projectId =
					ctx.url.searchParams.get("projectId") ?? ctx.url.searchParams.get("project") ?? "default";
				const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
				const scopeParam = ctx.url.searchParams.get("scope");
				const scope =
					scopeParam === "build_public" || scopeParam === "runtime_secret"
						? (scopeParam as SecretScope)
						: undefined;
				const secrets = await this.secretsVault.listSecrets({
					projectId,
					branch,
					...(scope ? { scope } : {}),
				});
				return jsonResponse({ secrets });
			},
			{ roles: adminRoles, tag: "admin-secrets" },
		);

		this.router.add(
			"POST",
			"/_admin/api/secrets",
			async (ctx) => {
				const body = await readJsonBody(ctx.req);
				const key = typeof body.key === "string" ? body.key.trim() : "";
				const value = typeof body.value === "string" ? body.value : undefined;
				const projectId =
					typeof body.projectId === "string" && body.projectId.trim()
						? body.projectId.trim()
						: "default";
				const branch =
					typeof body.branch === "string" && body.branch.trim()
						? body.branch.trim()
						: ctx.requestContext.branch;
				const scope: SecretScope =
					body.scope === "build_public" ? "build_public" : "runtime_secret";

				if (!key || value === undefined) {
					return jsonResponse({ error: "Fields 'key' and 'value' are required" }, 400);
				}

				const metadata = await this.secretsVault.setSecret({
					key,
					value,
					projectId,
					branch,
					scope,
					actorId: ctx.requestContext.actorId,
				});
				return jsonResponse({ secret: metadata }, 201);
			},
			{ roles: adminRoles, tag: "admin-secrets" },
		);

		this.router.add(
			"DELETE",
			"/_admin/api/secrets/:key",
			async (ctx) => {
				const key = ctx.params.key;
				const projectId =
					ctx.url.searchParams.get("projectId") ?? ctx.url.searchParams.get("project") ?? "default";
				const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
				const deleted = await this.secretsVault.deleteSecret({
					key,
					projectId,
					branch,
					actorId: ctx.requestContext.actorId,
				});
				if (!deleted) {
					return jsonResponse({ error: "Secret not found" }, 404);
				}
				return jsonResponse({ deleted: true, key, projectId, branch });
			},
			{ roles: adminRoles, tag: "admin-secrets" },
		);

		// Embedded Admin UI assets (all | admin)
		const handleAdminAsset: RouteHandler = (ctx) => {
			const res = serveAdminAsset(ctx.url.pathname, ctx.req);
			return res ?? jsonResponse({ error: "Not Found" }, 404);
		};
		this.router.add("GET", "/_admin", handleAdminAsset, { roles: adminRoles, tag: "admin-ui" });
		this.router.add("GET", "/_admin/*", handleAdminAsset, { roles: adminRoles, tag: "admin-ui" });

		// Collection CRUD API (all | api)
		const apiRoles: ServerRole[] = ["all", "api"];

		this.router.add(
			"GET",
			"/v1/collections",
			() => jsonResponse({ collections: this.collections }),
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"GET",
			"/v1/collections/:name",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const limit = parseOptionalInt(ctx.url.searchParams.get("limit"));
				const offset = parseOptionalInt(ctx.url.searchParams.get("offset"));
				const records = await listRecords(conn, ctx.params.name, ctx.requestContext.tenantId, {
					...(limit !== undefined ? { limit } : {}),
					...(offset !== undefined ? { offset } : {}),
				});
				return jsonResponse({ data: records });
			},
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"POST",
			"/v1/collections/:name",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const body = await readJsonBody(ctx.req);
				const record = await insertRecord(conn, ctx.params.name, ctx.requestContext.tenantId, body);
				return jsonResponse({ data: record }, 201);
			},
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"GET",
			"/v1/collections/:name/:id",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const record = await getRecord(
					conn,
					ctx.params.name,
					ctx.requestContext.tenantId,
					ctx.params.id,
				);
				if (!record) {
					return jsonResponse({ error: "Not Found" }, 404);
				}
				return jsonResponse({ data: record });
			},
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"PATCH",
			"/v1/collections/:name/:id",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const body = await readJsonBody(ctx.req);
				const record = await updateRecord(
					conn,
					ctx.params.name,
					ctx.requestContext.tenantId,
					ctx.params.id,
					body,
				);
				if (!record) {
					return jsonResponse({ error: "Not Found" }, 404);
				}
				return jsonResponse({ data: record });
			},
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"DELETE",
			"/v1/collections/:name/:id",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const deleted = await deleteRecord(
					conn,
					ctx.params.name,
					ctx.requestContext.tenantId,
					ctx.params.id,
				);
				if (!deleted) {
					return jsonResponse({ error: "Not Found" }, 404);
				}
				return jsonResponse({ deleted: true, id: ctx.params.id });
			},
			{ roles: apiRoles, tag: "collections" },
		);
	}

	async fetch(req: Request): Promise<Response> {
		if (this.draining) {
			return jsonResponse({ error: "Server is shutting down" }, 503);
		}

		this.inFlight++;
		try {
			const requestContext = await resolveRequestContext(req);
			return await runWithContext(requestContext, async () => {
				const url = new URL(req.url);
				const match = this.router.match(req.method, url.pathname);

				if (!match || !isRoleAllowed(match.route, this.role)) {
					return jsonResponse(
						{ error: "Not Found", requestId: requestContext.requestId },
						404,
						{ "x-request-id": requestContext.requestId ?? "" },
					);
				}

				const routeCtx = {
					req,
					url,
					params: match.params,
					requestContext,
					state: {},
				};

				try {
					const handler = composeMiddlewares(this.middlewares, match.route.handler);
					const res = await handler(routeCtx);
					if (requestContext.requestId && !res.headers.has("x-request-id")) {
						const headers = new Headers(res.headers);
						headers.set("x-request-id", requestContext.requestId);
						return new Response(res.body, {
							status: res.status,
							statusText: res.statusText,
							headers,
						});
					}
					return res;
				} catch (err) {
					if (err instanceof SecretScopeError) {
						return jsonResponse({ error: err.message, requestId: requestContext.requestId }, 403);
					}
					if (err instanceof SecretNotFoundError) {
						return jsonResponse({ error: err.message, requestId: requestContext.requestId }, 404);
					}
					if (err instanceof SyntaxError) {
						return jsonResponse({ error: err.message, requestId: requestContext.requestId }, 400);
					}
					if (isNotFoundError(err)) {
						return jsonResponse(
							{ error: "Resource not found", requestId: requestContext.requestId },
							404,
						);
					}
					return jsonResponse(
						{ error: "Internal Server Error", requestId: requestContext.requestId },
						500,
					);
				}
			});
		} finally {
			this.inFlight--;
			if (this.inFlight === 0 && this.drainResolvers.length > 0) {
				const resolvers = this.drainResolvers.splice(0);
				for (const resolve of resolvers) {
					resolve();
				}
			}
		}
	}

	async start(): Promise<ServerAddress> {
		if (this.bunServer) {
			const port = this.bunServer.port ?? this.port;
			const hostname = this.bunServer.hostname ?? this.hostname;
			return { url: `http://${hostname}:${port}`, port, hostname };
		}

		this.draining = false;
		this.bunServer = Bun.serve({
			hostname: this.hostname,
			port: this.port,
			fetch: (req) => this.fetch(req),
		});

		const port = this.bunServer.port ?? this.port;
		const hostname = this.bunServer.hostname ?? this.hostname;
		return {
			url: `http://${hostname}:${port}`,
			port,
			hostname,
		};
	}

	async stop(timeoutMs = 5000): Promise<void> {
		this.draining = true;

		if (this.bunServer) {
			this.bunServer.stop(false);
			this.bunServer = null;
		}

		if (this.inFlight > 0) {
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, timeoutMs);
				this.drainResolvers.push(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		}

		if (this.onShutdown) {
			await this.onShutdown();
		}
	}
}
