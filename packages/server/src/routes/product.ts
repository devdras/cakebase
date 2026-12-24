import type { BranchManager } from "@cakebase/db";
import type {
	FlagValueType,
	ProductService,
	TargetingSegment,
	TourProgressStatus,
	TourStep,
} from "@cakebase/product";
import type { Router } from "../router.ts";

export interface ProductRouteDeps {
	productService: ProductService;
	branchManager: BranchManager;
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

function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
	if (!ifNoneMatch) return false;
	const trimmed = ifNoneMatch.trim();
	if (trimmed === "*") return true;
	const candidates = trimmed.split(",").map((c) => c.trim().replace(/^W\//, ""));
	const normalizedEtag = etag.replace(/^W\//, "");
	return candidates.includes(normalizedEtag);
}

async function readJsonObject(req: Request): Promise<Record<string, unknown>> {
	const text = await req.text();
	if (!text.trim()) return {};
	const parsed = JSON.parse(text) as unknown;
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new SyntaxError("Request body must be a JSON object");
	}
	return parsed as Record<string, unknown>;
}

export function registerProductRoutes(router: Router, deps: ProductRouteDeps): void {
	const { productService, branchManager } = deps;

	// ---- OpenFeature OFREP Evaluation ----

	router.add(
		"POST",
		"/ofrep/v1/evaluate/flags",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const context =
				body.context && typeof body.context === "object" && !Array.isArray(body.context)
					? (body.context as Record<string, unknown>)
					: {};
			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const etag = await productService.computeFlagsEtag(conn, tenantId, branch);
			if (etagMatches(ctx.req.headers.get("if-none-match"), etag)) {
				return new Response(null, {
					status: 304,
					headers: { ETag: etag },
				});
			}

			const result = await productService.evaluateAllFlags(conn, {
				tenantId,
				branch,
				context,
			});

			return jsonResponse(result, 200, { ETag: result.etag });
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	router.add(
		"POST",
		"/ofrep/v1/evaluate/flags/:key",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const context =
				body.context && typeof body.context === "object" && !Array.isArray(body.context)
					? (body.context as Record<string, unknown>)
					: {};
			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const evaluation = await productService.evaluateFlag(conn, {
				tenantId,
				branch,
				key: ctx.params.key,
				context,
			});

			if (!evaluation) {
				return jsonResponse(
					{ errorCode: "FLAG_NOT_FOUND", errorDetails: `Flag '${ctx.params.key}' not found` },
					404,
				);
			}

			return jsonResponse(evaluation);
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	// SSE invalidation stream
	router.add(
		"GET",
		"/ofrep/v1/events",
		(ctx) => {
			const tenantFilter = ctx.url.searchParams.get("tenantId") ?? undefined;
			const branchFilter = ctx.url.searchParams.get("branch") ?? undefined;
			return productService.invalidationBus.createSseResponse({
				tenantId: tenantFilter,
				branch: branchFilter,
				signal: ctx.req.signal,
			});
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	// ---- Product Event Tracking ----

	router.add(
		"POST",
		"/v1/events/track",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const eventName =
				typeof body.eventName === "string"
					? body.eventName
					: typeof body.event === "string"
						? body.event
						: "";
			if (!eventName) {
				return jsonResponse({ error: "Missing required field 'eventName'" }, 400);
			}

			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const event = await productService.trackEvent(conn, {
				tenantId,
				branch,
				eventName,
				userId:
					typeof body.userId === "string" ? body.userId : (ctx.requestContext.actorId ?? null),
				sessionId: typeof body.sessionId === "string" ? body.sessionId : null,
				properties:
					body.properties && typeof body.properties === "object" && !Array.isArray(body.properties)
						? (body.properties as Record<string, unknown>)
						: {},
			});

			return jsonResponse({ ok: true, event }, 201);
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	// ---- i18n ----

	router.add(
		"GET",
		"/v1/i18n/:locale/:namespace",
		async (ctx) => {
			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const defaultLocale = ctx.url.searchParams.get("defaultLocale") ?? undefined;
			const conn = await branchManager.getConnection(branch);

			const bundle = await productService.getI18nBundle(conn, {
				tenantId,
				branch,
				locale: ctx.params.locale,
				namespace: ctx.params.namespace,
				defaultLocale,
			});

			if (etagMatches(ctx.req.headers.get("if-none-match"), bundle.etag)) {
				return new Response(null, {
					status: 304,
					headers: { ETag: bundle.etag },
				});
			}

			return jsonResponse(bundle, 200, { ETag: bundle.etag });
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	router.add(
		"POST",
		"/v1/i18n/missing",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const locale = typeof body.locale === "string" ? body.locale : "";
			const namespace = typeof body.namespace === "string" ? body.namespace : "";
			const key = typeof body.key === "string" ? body.key : "";
			if (!locale || !namespace || !key) {
				return jsonResponse({ error: "Fields 'locale', 'namespace', and 'key' are required" }, 400);
			}

			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const record = await productService.recordMissingI18nKey(conn, {
				tenantId,
				branch,
				locale,
				namespace,
				key,
			});

			return jsonResponse({ ok: true, missing: record }, 201);
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	// ---- Onboarding Tours ----

	router.add(
		"GET",
		"/v1/tours/active",
		async (ctx) => {
			const userId = ctx.url.searchParams.get("userId") ?? ctx.requestContext.actorId ?? "";
			if (!userId) {
				return jsonResponse({ error: "Query parameter 'userId' is required" }, 400);
			}

			const locale = ctx.url.searchParams.get("locale") ?? "en";
			const namespace = ctx.url.searchParams.get("namespace") ?? undefined;
			const rawContext = ctx.url.searchParams.get("context");
			let context: Record<string, unknown> = {};
			if (rawContext) {
				try {
					const parsed = JSON.parse(rawContext) as unknown;
					if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
						context = parsed as Record<string, unknown>;
					}
				} catch {
					return jsonResponse({ error: "Invalid JSON in query parameter 'context'" }, 400);
				}
			}

			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const tours = await productService.getActiveTours(conn, {
				tenantId,
				branch,
				userId,
				locale,
				namespace,
				context,
			});

			return jsonResponse({ tours });
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	router.add(
		"POST",
		"/v1/tours/:id/progress",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const userId =
				typeof body.userId === "string" ? body.userId : (ctx.requestContext.actorId ?? "");
			if (!userId) {
				return jsonResponse({ error: "Field 'userId' is required" }, 400);
			}

			const status = body.status as TourProgressStatus;
			if (status !== "active" && status !== "completed" && status !== "dismissed") {
				return jsonResponse(
					{ error: "Field 'status' must be one of 'active', 'completed', or 'dismissed'" },
					400,
				);
			}

			const currentStep =
				typeof body.currentStep === "number" && Number.isFinite(body.currentStep)
					? Math.max(0, Math.floor(body.currentStep))
					: 0;

			const branch = ctx.requestContext.branch;
			const tenantId = ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const progress = await productService.recordTourProgress(conn, {
				tourId: ctx.params.id,
				userId,
				tenantId,
				branch,
				currentStep,
				status,
			});

			return jsonResponse({ ok: true, progress });
		},
		{ roles: ["api", "all"], tag: "product" },
	);

	// ---- Admin API ----

	router.add(
		"GET",
		"/_admin/api/flags",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);
			const flags = await productService.listFlags(conn, tenantId, branch);
			return jsonResponse({ flags });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"POST",
		"/_admin/api/flags",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const key = typeof body.key === "string" ? body.key : "";
			if (!key) {
				return jsonResponse({ error: "Field 'key' is required" }, 400);
			}

			const branch = typeof body.branch === "string" ? body.branch : ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" ? body.tenantId : ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const flag = await productService.setFlag(conn, {
				tenantId,
				key,
				valueType: body.valueType as FlagValueType | undefined,
				defaultValue: body.defaultValue,
				defaultVariant: typeof body.defaultVariant === "string" ? body.defaultVariant : null,
				segments: Array.isArray(body.segments) ? (body.segments as TargetingSegment[]) : undefined,
				targetBranch: typeof body.targetBranch === "string" ? body.targetBranch : null,
				description: typeof body.description === "string" ? body.description : null,
				enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
			});

			return jsonResponse({ ok: true, flag });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"POST",
		"/_admin/api/flags/:key/override",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const branch = typeof body.branch === "string" ? body.branch : ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" ? body.tenantId : ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const override = await productService.setBranchFlagOverride(conn, {
				tenantId,
				branch,
				key: ctx.params.key,
				value: body.value,
				variant: typeof body.variant === "string" ? body.variant : null,
				targetBranch: typeof body.targetBranch === "string" ? body.targetBranch : null,
				enabled: typeof body.enabled === "boolean" ? body.enabled : undefined,
			});

			return jsonResponse({ ok: true, override });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"POST",
		"/_admin/api/flags/:key/rollback",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const branch = typeof body.branch === "string" ? body.branch : ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" ? body.tenantId : ctx.requestContext.tenantId;
			const reason = typeof body.reason === "string" ? body.reason : undefined;
			const conn = await branchManager.getConnection(branch);

			const result = await productService.rollbackFlag(
				conn,
				ctx.params.key,
				branch,
				tenantId,
				reason,
			);

			return jsonResponse({ ok: true, rollback: result });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"DELETE",
		"/_admin/api/flags/:key",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? undefined;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch ?? ctx.requestContext.branch);

			const deleted = await productService.deleteFlag(conn, tenantId, ctx.params.key, branch);
			if (!deleted) {
				return jsonResponse({ error: `Flag '${ctx.params.key}' not found` }, 404);
			}
			return jsonResponse({ ok: true });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"GET",
		"/_admin/api/i18n/namespaces",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);
			const namespaces = await productService.listI18nNamespaces(conn, tenantId, branch);
			return jsonResponse({ namespaces });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"GET",
		"/_admin/api/i18n/missing",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const locale = ctx.url.searchParams.get("locale") ?? undefined;
			const namespace = ctx.url.searchParams.get("namespace") ?? undefined;
			const conn = await branchManager.getConnection(branch);
			const missing = await productService.listMissingI18nKeys(
				conn,
				tenantId,
				branch,
				locale,
				namespace,
			);
			return jsonResponse({ missing });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"POST",
		"/_admin/api/i18n/:locale/:namespace",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const entriesRaw = body.entries;
			if (!entriesRaw || typeof entriesRaw !== "object" || Array.isArray(entriesRaw)) {
				return jsonResponse({ error: "Field 'entries' must be a JSON object" }, 400);
			}

			const branch = typeof body.branch === "string" ? body.branch : ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" ? body.tenantId : ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const bundle = await productService.setI18nBundle(conn, {
				tenantId,
				branch,
				locale: ctx.params.locale,
				namespace: ctx.params.namespace,
				entries: entriesRaw as Record<string, string>,
			});

			return jsonResponse({ ok: true, bundle });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"GET",
		"/_admin/api/tours",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);
			const tours = await productService.listTours(conn, tenantId, branch);
			return jsonResponse({ tours });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"POST",
		"/_admin/api/tours",
		async (ctx) => {
			let body: Record<string, unknown>;
			try {
				body = await readJsonObject(ctx.req);
			} catch (err) {
				return jsonResponse(
					{ error: err instanceof Error ? err.message : "Invalid JSON body" },
					400,
				);
			}

			const name = typeof body.name === "string" ? body.name : "";
			if (!name) {
				return jsonResponse({ error: "Field 'name' is required" }, 400);
			}
			if (!Array.isArray(body.steps)) {
				return jsonResponse({ error: "Field 'steps' must be an array" }, 400);
			}

			const branch = typeof body.branch === "string" ? body.branch : ctx.requestContext.branch;
			const tenantId =
				typeof body.tenantId === "string" ? body.tenantId : ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);

			const tour = await productService.upsertTour(conn, {
				id: typeof body.id === "string" ? body.id : undefined,
				tenantId,
				branch,
				name,
				active: typeof body.active === "boolean" ? body.active : undefined,
				targeting:
					body.targeting && typeof body.targeting === "object" && !Array.isArray(body.targeting)
						? (body.targeting as TargetingSegment)
						: undefined,
				steps: body.steps as TourStep[],
			});

			return jsonResponse({ ok: true, tour });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"DELETE",
		"/_admin/api/tours/:id",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? ctx.requestContext.branch;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const conn = await branchManager.getConnection(branch);
			const deleted = await productService.deleteTour(conn, tenantId, branch, ctx.params.id);
			if (!deleted) {
				return jsonResponse({ error: `Tour '${ctx.params.id}' not found` }, 404);
			}
			return jsonResponse({ ok: true });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);

	router.add(
		"GET",
		"/_admin/api/events",
		async (ctx) => {
			const branch = ctx.url.searchParams.get("branch") ?? undefined;
			const tenantId = ctx.url.searchParams.get("tenantId") ?? ctx.requestContext.tenantId;
			const eventName = ctx.url.searchParams.get("eventName") ?? undefined;
			const userId = ctx.url.searchParams.get("userId") ?? undefined;
			const rawLimit = ctx.url.searchParams.get("limit");
			const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
			const conn = await branchManager.getConnection(branch ?? ctx.requestContext.branch);

			const events = await productService.listEvents(conn, {
				tenantId,
				branch,
				eventName,
				userId,
				limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
			});

			return jsonResponse({ events });
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);
}
