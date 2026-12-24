import type {
	AiGateway,
	DevMcpDeps,
	McpConfig,
	McpHitlManager,
	ProdMcpDeps,
	PromptStore,
} from "@cakebase/ai";
import { type AuthService, evaluateRls, type FetchLike, type RlsContext } from "@cakebase/auth";
import {
	type BranchManager,
	type CollectionSchema,
	type FieldDef,
	type FieldType,
	applyMigrations,
	assertValidIdentifier,
	deleteRecord,
	getRecord,
	getStoredCollections,
	insertRecord,
	listRecords,
	quoteIdent,
	updateRecord,
} from "@cakebase/db";
import type { AlertEngine, LogStreamBus, ObservabilityStore } from "@cakebase/observability";
import type { ProductService } from "@cakebase/product";
import type { CakebaseQueue, WorkflowEngine } from "@cakebase/queue";
import type { RpcRegistry } from "@cakebase/rpc";
import {
	SecretNotFoundError,
	SecretScopeError,
	type SecretScope,
	type SecretsVault,
} from "@cakebase/secrets";
import type { StorageService } from "@cakebase/storage";
import { serveAdminAsset } from "./admin-assets.ts";
import { resolveRequestContext, runWithContext } from "./context.ts";
import { createSecurityMiddleware } from "./middleware/security.ts";
import { RealtimeHub, registerRealtimeRoutes } from "./realtime.ts";
import { registerAiRoutes } from "./routes/ai.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import { registerObservabilityRoutes } from "./routes/observability.ts";
import { registerProductRoutes } from "./routes/product.ts";
import { registerRpcQueueRoutes } from "./routes/rpc-queue.ts";
import { registerStorageRoutes } from "./routes/storage.ts";
import {
	type Middleware,
	type RouteHandler,
	type RouteOptions,
	Router,
	type ServerRole,
	composeMiddlewares,
	isRoleAllowed,
} from "./router.ts";
import {
	type CakebaseWebSocketData,
	type WebSocketRouteHandlers,
	WebSocketRouter,
} from "./websocket.ts";

export interface CakebaseServerDeps {
	branchManager: BranchManager;
	secretsVault: SecretsVault;
	authService?: AuthService;
	storageService?: StorageService;
	rpcRegistry?: RpcRegistry;
	queue?: CakebaseQueue;
	workflowEngine?: WorkflowEngine;
	observabilityStore?: ObservabilityStore;
	logStream?: LogStreamBus;
	alertEngine?: AlertEngine;
	productService?: ProductService;
	aiGateway?: AiGateway;
	promptStore?: PromptStore;
	hitlManager?: McpHitlManager;
	mcpConfig?: McpConfig;
	devMcpDeps?: DevMcpDeps;
	prodMcpDeps?: ProdMcpDeps;
	accessMode?: "proxy_only" | "direct";
	proxySecret?: string;
	allowedOrigins?: string[];
	turnstileSecret?: string;
	turnstileFetch?: FetchLike;
	role?: ServerRole;
	port?: number;
	hostname?: string;
	collections?: CollectionSchema[];
	resolveCohortBranch?: (req: Request) => Promise<string | undefined> | string | undefined;
	extraRoutes?: (router: Router) => void;
	extraWebSockets?: (wsRouter: WebSocketRouter) => void;
	middlewares?: Middleware[];
	onShutdown?: () => Promise<void> | void;
}

export interface ServerAddress {
	url: string;
	port: number;
	hostname: string;
}

function jsonResponse(
	data: unknown,
	status = 200,
	extraHeaders?: Record<string, string>,
): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			...extraHeaders,
		},
	});
}

const VALID_COLLECTION_FIELD_TYPES = new Set<FieldType>([
	"text",
	"integer",
	"real",
	"boolean",
	"json",
	"timestamp",
]);

const RESERVED_COLLECTION_FIELDS = new Set(["id", "tenant_id", "created_at", "updated_at"]);

function parseFieldDefs(rawFields: unknown): { fields?: FieldDef[]; error?: string } {
	if (rawFields === undefined) {
		return { fields: [] };
	}
	if (!Array.isArray(rawFields)) {
		return { error: "Field 'fields' must be an array" };
	}
	const seen = new Set<string>();
	const fields: FieldDef[] = [];
	for (let i = 0; i < rawFields.length; i++) {
		const raw = rawFields[i];
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
			return { error: `fields[${i}] must be an object` };
		}
		const obj = raw as Record<string, unknown>;
		const name = typeof obj.name === "string" ? obj.name.trim() : "";
		if (!name) {
			return { error: `fields[${i}].name is required` };
		}
		try {
			assertValidIdentifier(name, "field");
		} catch (err) {
			return { error: err instanceof Error ? err.message : `Invalid field name "${name}"` };
		}
		if (RESERVED_COLLECTION_FIELDS.has(name)) {
			return { error: `Field "${name}" is reserved by Cakebase` };
		}
		if (seen.has(name)) {
			return { error: `Duplicate field "${name}"` };
		}
		seen.add(name);
		const type = typeof obj.type === "string" ? (obj.type.trim() as FieldType) : ("" as FieldType);
		if (!VALID_COLLECTION_FIELD_TYPES.has(type)) {
			return {
				error: `Field "${name}" has invalid type "${String(obj.type)}". Allowed: text, integer, real, boolean, json, timestamp`,
			};
		}
		const def: FieldDef = { name, type };
		if (typeof obj.required === "boolean") def.required = obj.required;
		if (typeof obj.unique === "boolean") def.unique = obj.unique;
		if (obj.defaultValue !== undefined) {
			def.defaultValue = obj.defaultValue as string | number | boolean | null;
		}
		fields.push(def);
	}
	return { fields };
}

function parseRlsObject(raw: unknown): CollectionSchema["rls"] | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return undefined;
	}
	const obj = raw as Record<string, unknown>;
	const rls: NonNullable<CollectionSchema["rls"]> = {};
	if (typeof obj.read === "string" && obj.read.trim()) rls.read = obj.read.trim();
	if (typeof obj.write === "string" && obj.write.trim()) rls.write = obj.write.trim();
	if (typeof obj.delete === "string" && obj.delete.trim()) rls.delete = obj.delete.trim();
	return Object.keys(rls).length > 0 ? rls : undefined;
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
	private readonly authService?: AuthService;
	private readonly resolveCohortBranch?: (
		req: Request,
	) => Promise<string | undefined> | string | undefined;
	private readonly role: ServerRole;
	private readonly port: number;
	private readonly hostname: string;
	private readonly collections: CollectionSchema[];
	private readonly onShutdown?: () => Promise<void> | void;
	private readonly router = new Router();
	private readonly wsRouter = new WebSocketRouter();
	public readonly realtimeHub = new RealtimeHub();
	private readonly middlewares: Middleware[] = [];
	private readonly daemonWorktrees = new Map<
		string,
		{ branch: string; worktreePath: string; registeredAt: string }
	>();
	private readonly startedAt = Date.now();

	private bunServer: ReturnType<typeof Bun.serve<CakebaseWebSocketData>> | null = null;
	private inFlight = 0;
	private draining = false;
	private drainResolvers: Array<() => void> = [];

	constructor(deps: CakebaseServerDeps) {
		this.branchManager = deps.branchManager;
		this.secretsVault = deps.secretsVault;
		this.authService = deps.authService;
		this.resolveCohortBranch = deps.resolveCohortBranch;
		this.role = deps.role ?? "all";
		this.port = deps.port ?? 8080;
		this.hostname = deps.hostname ?? "127.0.0.1";
		this.collections = deps.collections ?? [];
		this.onShutdown = deps.onShutdown;

		if (
			deps.accessMode === "proxy_only" ||
			(deps.allowedOrigins && deps.allowedOrigins.length > 0) ||
			deps.proxySecret ||
			deps.turnstileSecret
		) {
			this.middlewares.push(
				createSecurityMiddleware({
					accessMode: deps.accessMode,
					proxySecret: deps.proxySecret,
					allowedOrigins: deps.allowedOrigins,
					turnstileSecret: deps.turnstileSecret,
					turnstileFetch: deps.turnstileFetch,
				}),
			);
		}

		if (deps.middlewares) {
			this.middlewares.push(...deps.middlewares);
		}

		this.registerBuiltinRoutes();

		if (deps.authService) {
			registerAuthRoutes(this.router, {
				authService: deps.authService,
				branchManager: deps.branchManager,
				turnstileSecret: deps.turnstileSecret,
				turnstileFetch: deps.turnstileFetch,
			});
		}

		if (deps.storageService) {
			registerStorageRoutes(this.router, {
				storageService: deps.storageService,
				branchManager: deps.branchManager,
			});
		}

		if (deps.rpcRegistry) {
			registerRpcQueueRoutes(this.router, {
				rpcRegistry: deps.rpcRegistry,
				queue: deps.queue,
				workflowEngine: deps.workflowEngine,
				branchManager: deps.branchManager,
			});
		}

		if (deps.observabilityStore && deps.logStream && deps.alertEngine) {
			registerObservabilityRoutes(this.router, {
				store: deps.observabilityStore,
				stream: deps.logStream,
				alertEngine: deps.alertEngine,
				branchManager: deps.branchManager,
			});
		}

		if (deps.productService) {
			registerProductRoutes(this.router, {
				productService: deps.productService,
				branchManager: deps.branchManager,
			});
		}

		if (
			deps.aiGateway &&
			deps.promptStore &&
			deps.hitlManager &&
			deps.mcpConfig &&
			deps.devMcpDeps &&
			deps.prodMcpDeps
		) {
			registerAiRoutes(this.router, {
				gateway: deps.aiGateway,
				prompts: deps.promptStore,
				hitlManager: deps.hitlManager,
				mcpConfig: deps.mcpConfig,
				devMcpDeps: deps.devMcpDeps,
				prodMcpDeps: deps.prodMcpDeps,
				branchManager: deps.branchManager,
				authService: deps.authService,
			});
		}

		registerRealtimeRoutes(this.router, this.wsRouter, this.realtimeHub, () =>
			this.bunServer ? (topic, data) => this.bunServer?.publish(topic, data) : undefined,
		);

		if (deps.extraRoutes) {
			deps.extraRoutes(this.router);
		}

		if (deps.extraWebSockets) {
			deps.extraWebSockets(this.wsRouter);
		}
	}

	registerWebSocket(pattern: string, handlers: WebSocketRouteHandlers): this {
		this.wsRouter.add(pattern, handlers);
		return this;
	}

	publish(topic: string, data: string | Uint8Array): number {
		if (!this.bunServer) return 0;
		return this.bunServer.publish(topic, data);
	}

	private async getEffectiveCollections(branch: string): Promise<CollectionSchema[]> {
		const conn = await this.branchManager.getConnection(branch);
		const stored = await getStoredCollections(conn);
		const merged = new Map<string, CollectionSchema>();
		for (const col of this.collections) {
			merged.set(col.name, col);
		}
		for (const col of stored) {
			merged.set(col.name, col);
		}
		return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
	}

	private async getCollectionSchema(
		branch: string,
		name: string,
	): Promise<CollectionSchema | undefined> {
		const cols = await this.getEffectiveCollections(branch);
		return cols.find((c) => c.name === name);
	}

	private async buildRlsContext(
		req: Request,
		branch: string,
		tenantId: string,
		row?: Record<string, unknown>,
		input?: Record<string, unknown>,
	): Promise<RlsContext> {
		if (!this.authService) {
			return { row, input };
		}
		const conn = await this.branchManager.getConnection(branch);
		const principal = await this.authService.authenticateRequest(conn, req, branch);
		if (!principal) {
			return {
				auth: { userId: "", role: "anon", orgIds: [], tenantId, branch, claims: {} },
				row,
				input,
			};
		}
		return {
			auth: {
				userId: principal.userId,
				role: principal.role,
				orgIds: principal.orgIds,
				tenantId: principal.tenantId,
				branch: principal.branch,
				claims: principal.claims,
			},
			row,
			input,
		};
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

		// Shared local worktree daemon coordination endpoints
		this.router.add(
			"GET",
			"/_daemon/status",
			() =>
				jsonResponse({
					pid: process.pid,
					uptimeMs: Date.now() - this.startedAt,
					worktrees: Array.from(this.daemonWorktrees.values()),
				}),
			{ tag: "daemon" },
		);

		this.router.add(
			"POST",
			"/_daemon/register",
			async (ctx) => {
				const body = await readJsonBody(ctx.req);
				const branch =
					typeof body.branch === "string" && body.branch.trim() ? body.branch.trim() : "main";
				const worktreePath =
					typeof body.worktreePath === "string" && body.worktreePath.trim()
						? body.worktreePath.trim()
						: branch;

				const existing = await this.branchManager.listBranches();
				if (!existing.some((b) => b.name === branch)) {
					await this.branchManager.createBranch(branch, "main");
				}
				const conn = await this.branchManager.getConnection(branch);
				await applyMigrations(conn, this.collections);

				const entry = {
					branch,
					worktreePath,
					registeredAt: new Date().toISOString(),
				};
				this.daemonWorktrees.set(worktreePath, entry);
				return jsonResponse({
					registered: true,
					branch,
					worktreePath,
					worktrees: Array.from(this.daemonWorktrees.values()),
				});
			},
			{ tag: "daemon" },
		);

		this.router.add(
			"POST",
			"/_daemon/unregister",
			async (ctx) => {
				const body = await readJsonBody(ctx.req);
				const worktreePath =
					typeof body.worktreePath === "string" && body.worktreePath.trim()
						? body.worktreePath.trim()
						: undefined;
				const branch =
					typeof body.branch === "string" && body.branch.trim() ? body.branch.trim() : undefined;

				if (worktreePath) {
					this.daemonWorktrees.delete(worktreePath);
				} else if (branch) {
					for (const [key, entry] of this.daemonWorktrees.entries()) {
						if (entry.branch === branch) {
							this.daemonWorktrees.delete(key);
						}
					}
				}
				return jsonResponse({
					unregistered: true,
					remaining: this.daemonWorktrees.size,
				});
			},
			{ tag: "daemon" },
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

		// Admin Collections API (all | admin) — PocketBase-style dynamic schema builder
		this.router.add(
			"GET",
			"/_admin/api/collections",
			async (ctx) => {
				const collections = await this.getEffectiveCollections(ctx.requestContext.branch);
				return jsonResponse({ collections });
			},
			{ roles: adminRoles, tag: "admin-collections" },
		);

		this.router.add(
			"POST",
			"/_admin/api/collections",
			async (ctx) => {
				const body = await readJsonBody(ctx.req);
				const name = typeof body.name === "string" ? body.name.trim() : "";
				if (!name) {
					return jsonResponse({ error: "Field 'name' is required" }, 400);
				}
				try {
					assertValidIdentifier(name, "collection");
				} catch (err) {
					return jsonResponse(
						{ error: err instanceof Error ? err.message : "Invalid collection name" },
						400,
					);
				}
				if (name.startsWith("_cakebase_")) {
					return jsonResponse(
						{ error: "Collection names starting with '_cakebase_' are reserved" },
						400,
					);
				}

				const branch = ctx.requestContext.branch;
				const existing = await this.getEffectiveCollections(branch);
				if (existing.some((c) => c.name === name)) {
					return jsonResponse({ error: `Collection "${name}" already exists` }, 409);
				}

				const parsedFields = parseFieldDefs(body.fields);
				if (parsedFields.error) {
					return jsonResponse({ error: parsedFields.error }, 400);
				}

				const newCollection: CollectionSchema = {
					name,
					fields: parsedFields.fields ?? [],
				};
				const rls = parseRlsObject(body.rls);
				if (rls) newCollection.rls = rls;
				if (typeof body.mcpExpose === "boolean") newCollection.mcpExpose = body.mcpExpose;
				if (Array.isArray(body.indexes)) {
					newCollection.indexes = body.indexes as CollectionSchema["indexes"];
				}

				const conn = await this.branchManager.getConnection(branch);
				let plan: Awaited<ReturnType<typeof applyMigrations>>;
				try {
					plan = await applyMigrations(conn, [newCollection]);
				} catch (err) {
					return jsonResponse(
						{ error: err instanceof Error ? err.message : "Failed to apply collection migration" },
						400,
					);
				}
				return jsonResponse({ collection: newCollection, plan }, 201);
			},
			{ roles: adminRoles, tag: "admin-collections" },
		);

		this.router.add(
			"PATCH",
			"/_admin/api/collections/:name",
			async (ctx) => {
				const name = ctx.params.name;
				try {
					assertValidIdentifier(name, "collection");
				} catch (err) {
					return jsonResponse(
						{ error: err instanceof Error ? err.message : "Invalid collection name" },
						400,
					);
				}
				if (name.startsWith("_cakebase_")) {
					return jsonResponse({ error: "Cannot modify internal Cakebase tables" }, 400);
				}

				const branch = ctx.requestContext.branch;
				const existingList = await this.getEffectiveCollections(branch);
				const current = existingList.find((c) => c.name === name);
				if (!current) {
					return jsonResponse({ error: `Collection "${name}" not found` }, 404);
				}

				const body = await readJsonBody(ctx.req);
				const mergedFields: FieldDef[] = [...current.fields];
				if (body.fields !== undefined) {
					const parsedFields = parseFieldDefs(body.fields);
					if (parsedFields.error) {
						return jsonResponse({ error: parsedFields.error }, 400);
					}
					for (const field of parsedFields.fields ?? []) {
						const existingField = mergedFields.find((f) => f.name === field.name);
						if (!existingField) {
							mergedFields.push(field);
						} else if (existingField.type !== field.type) {
							return jsonResponse(
								{
									error: `Cannot change type of existing field "${field.name}" from "${existingField.type}" to "${field.type}"`,
								},
								400,
							);
						}
					}
				}

				const updated: CollectionSchema = {
					...current,
					fields: mergedFields,
				};
				if ("rls" in body) {
					const rls = parseRlsObject(body.rls);
					if (rls) updated.rls = rls;
					else delete updated.rls;
				}
				if (typeof body.mcpExpose === "boolean") {
					updated.mcpExpose = body.mcpExpose;
				}
				if (Array.isArray(body.indexes)) {
					updated.indexes = body.indexes as CollectionSchema["indexes"];
				}

				const conn = await this.branchManager.getConnection(branch);
				let plan: Awaited<ReturnType<typeof applyMigrations>>;
				try {
					plan = await applyMigrations(conn, [updated]);
					// applyMigrations skips upserting _cakebase_collections when there are no DDL changes,
					// so persist metadata-only updates (RLS, mcpExpose, indexes) explicitly.
					if (plan.track1Pending.length === 0 && plan.actions.length === 0) {
						const now = new Date().toISOString();
						const schemaJson = JSON.stringify(updated);
						const existingRow = await conn.query<{ name: string }>(
							"SELECT name FROM _cakebase_collections WHERE name = ?",
							[updated.name],
						);
						if (existingRow.rows.length > 0) {
							await conn.execute(
								"UPDATE _cakebase_collections SET schema_json = ?, updated_at = ? WHERE name = ?",
								[schemaJson, now, updated.name],
							);
						} else {
							await conn.execute(
								"INSERT INTO _cakebase_collections (name, schema_json, updated_at) VALUES (?, ?, ?)",
								[updated.name, schemaJson, now],
							);
						}
					}
				} catch (err) {
					return jsonResponse(
						{ error: err instanceof Error ? err.message : "Failed to update collection" },
						400,
					);
				}
				return jsonResponse({ collection: updated, plan });
			},
			{ roles: adminRoles, tag: "admin-collections" },
		);

		this.router.add(
			"DELETE",
			"/_admin/api/collections/:name",
			async (ctx) => {
				const name = ctx.params.name;
				try {
					assertValidIdentifier(name, "collection");
				} catch (err) {
					return jsonResponse(
						{ error: err instanceof Error ? err.message : "Invalid collection name" },
						400,
					);
				}
				if (name.startsWith("_cakebase_")) {
					return jsonResponse({ error: "Cannot delete internal Cakebase tables" }, 400);
				}
				if (this.collections.some((c) => c.name === name)) {
					return jsonResponse(
						{ error: `Collection "${name}" is statically configured and cannot be deleted` },
						409,
					);
				}

				const branch = ctx.requestContext.branch;
				const conn = await this.branchManager.getConnection(branch);
				const stored = await getStoredCollections(conn);
				if (!stored.some((c) => c.name === name)) {
					return jsonResponse({ error: `Collection "${name}" not found` }, 404);
				}

				await conn.execute(`DROP TABLE IF EXISTS ${quoteIdent(name, conn.dialect)}`);
				await conn.execute("DELETE FROM _cakebase_collections WHERE name = ?", [name]);
				return jsonResponse({ deleted: true, name });
			},
			{ roles: adminRoles, tag: "admin-collections" },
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
			async (ctx) =>
				jsonResponse({
					collections: await this.getEffectiveCollections(ctx.requestContext.branch),
				}),
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"GET",
			"/v1/collections/:name",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const limit = parseOptionalInt(ctx.url.searchParams.get("limit"));
				const offset = parseOptionalInt(ctx.url.searchParams.get("offset"));
				const schema = await this.getCollectionSchema(ctx.requestContext.branch, ctx.params.name);
				const records = await listRecords(conn, ctx.params.name, ctx.requestContext.tenantId, {
					...(limit !== undefined ? { limit } : {}),
					...(offset !== undefined ? { offset } : {}),
				});
				if (schema?.rls?.read) {
					const baseRls = await this.buildRlsContext(
						ctx.req,
						ctx.requestContext.branch,
						ctx.requestContext.tenantId,
					);
					const filtered = records.filter((row) =>
						evaluateRls(schema.rls!.read!, { ...baseRls, row }),
					);
					return jsonResponse({ data: filtered });
				}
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
				const schema = await this.getCollectionSchema(ctx.requestContext.branch, ctx.params.name);
				if (schema?.rls?.write) {
					const rlsCtx = await this.buildRlsContext(
						ctx.req,
						ctx.requestContext.branch,
						ctx.requestContext.tenantId,
						body,
						body,
					);
					if (!evaluateRls(schema.rls.write, rlsCtx)) {
						return jsonResponse({ error: "Forbidden by RLS policy" }, 403);
					}
				}
				const record = await insertRecord(conn, ctx.params.name, ctx.requestContext.tenantId, body);
				this.realtimeHub.publishCollectionEvent({
					type: "create",
					collection: ctx.params.name,
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					recordId: String(record.id ?? ""),
					record,
				});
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
				const schema = await this.getCollectionSchema(ctx.requestContext.branch, ctx.params.name);
				if (schema?.rls?.read) {
					const rlsCtx = await this.buildRlsContext(
						ctx.req,
						ctx.requestContext.branch,
						ctx.requestContext.tenantId,
						record,
					);
					if (!evaluateRls(schema.rls.read, rlsCtx)) {
						return jsonResponse({ error: "Forbidden by RLS policy" }, 403);
					}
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
				const schema = await this.getCollectionSchema(ctx.requestContext.branch, ctx.params.name);
				if (schema?.rls?.write) {
					const existing = await getRecord(
						conn,
						ctx.params.name,
						ctx.requestContext.tenantId,
						ctx.params.id,
					);
					if (!existing) {
						return jsonResponse({ error: "Not Found" }, 404);
					}
					const rlsCtx = await this.buildRlsContext(
						ctx.req,
						ctx.requestContext.branch,
						ctx.requestContext.tenantId,
						existing,
						body,
					);
					if (!evaluateRls(schema.rls.write, rlsCtx)) {
						return jsonResponse({ error: "Forbidden by RLS policy" }, 403);
					}
				}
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
				this.realtimeHub.publishCollectionEvent({
					type: "update",
					collection: ctx.params.name,
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					recordId: ctx.params.id,
					record,
				});
				return jsonResponse({ data: record });
			},
			{ roles: apiRoles, tag: "collections" },
		);

		this.router.add(
			"DELETE",
			"/v1/collections/:name/:id",
			async (ctx) => {
				const conn = await this.branchManager.getConnection(ctx.requestContext.branch);
				const schema = await this.getCollectionSchema(ctx.requestContext.branch, ctx.params.name);
				if (schema?.rls?.delete) {
					const existing = await getRecord(
						conn,
						ctx.params.name,
						ctx.requestContext.tenantId,
						ctx.params.id,
					);
					if (!existing) {
						return jsonResponse({ error: "Not Found" }, 404);
					}
					const rlsCtx = await this.buildRlsContext(
						ctx.req,
						ctx.requestContext.branch,
						ctx.requestContext.tenantId,
						existing,
					);
					if (!evaluateRls(schema.rls.delete, rlsCtx)) {
						return jsonResponse({ error: "Forbidden by RLS policy" }, 403);
					}
				}
				const deleted = await deleteRecord(
					conn,
					ctx.params.name,
					ctx.requestContext.tenantId,
					ctx.params.id,
				);
				if (!deleted) {
					return jsonResponse({ error: "Not Found" }, 404);
				}
				this.realtimeHub.publishCollectionEvent({
					type: "delete",
					collection: ctx.params.name,
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					recordId: ctx.params.id,
				});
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
			const requestContext = await resolveRequestContext(req, {
				resolveCohortBranch: this.resolveCohortBranch,
			});
			return await runWithContext(requestContext, async () => {
				const url = new URL(req.url);
				const match = this.router.match(req.method, url.pathname);

				if (req.method === "OPTIONS" && this.middlewares.length > 0) {
					const routeCtx = {
						req,
						url,
						params: {},
						requestContext,
						state: {},
					};
					const handler = composeMiddlewares(
						this.middlewares,
						() => new Response(null, { status: 204 }),
					);
					return await handler(routeCtx);
				}

				if (!match || !isRoleAllowed(match.route, this.role)) {
					return jsonResponse({ error: "Not Found", requestId: requestContext.requestId }, 404, {
						"x-request-id": requestContext.requestId ?? "",
					});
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
		this.bunServer = Bun.serve<CakebaseWebSocketData>({
			hostname: this.hostname,
			port: this.port,
			fetch: async (req, server) => {
				if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
					const url = new URL(req.url);
					const wsMatch = this.wsRouter.match(url.pathname);
					if (!wsMatch) {
						return jsonResponse({ error: "WebSocket route not found" }, 404);
					}
					const requestContext = await resolveRequestContext(req, {
						resolveCohortBranch: this.resolveCohortBranch,
					});
					let state: Record<string, unknown> = {};
					if (wsMatch.route.handlers.upgrade) {
						const result = await wsMatch.route.handlers.upgrade({
							req,
							url,
							params: wsMatch.params,
							requestContext,
						});
						if (result instanceof Response) {
							return result;
						}
						if (result && typeof result === "object") {
							state = result;
						}
					}
					const upgraded = server.upgrade(req, {
						data: {
							routePattern: wsMatch.route.pattern,
							params: wsMatch.params,
							requestContext,
							url,
							state,
						},
					});
					if (!upgraded) {
						return jsonResponse({ error: "WebSocket upgrade failed" }, 400);
					}
					return undefined;
				}
				return this.fetch(req);
			},
			websocket: {
				open: (ws) => {
					const route = this.wsRouter.getByPattern(ws.data.routePattern);
					void route?.handlers.open?.(ws);
				},
				message: (ws, message) => {
					const route = this.wsRouter.getByPattern(ws.data.routePattern);
					void route?.handlers.message?.(ws, message);
				},
				close: (ws, code, reason) => {
					const route = this.wsRouter.getByPattern(ws.data.routePattern);
					void route?.handlers.close?.(ws, code, reason);
				},
				drain: (ws) => {
					const route = this.wsRouter.getByPattern(ws.data.routePattern);
					route?.handlers.drain?.(ws);
				},
			},
		});

		this.realtimeHub.setWsPublisher((topic, data) => {
			this.bunServer?.publish(topic, data);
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
