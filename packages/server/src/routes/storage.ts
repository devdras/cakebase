import type { BranchManager } from "@cakebase/db";
import {
	MimeValidationError,
	QuarantineBlockedError,
	type ScanStatus,
	StorageNotFoundError,
	type StorageService,
	StorageValidationError,
} from "@cakebase/storage";
import type { Router } from "../router.ts";

export interface StorageRoutesDeps {
	storageService: StorageService;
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

function handleStorageError(err: unknown): Response {
	if (err instanceof QuarantineBlockedError) {
		return jsonResponse(
			{
				error: err.message,
				scanStatus: err.scanStatus,
				signature: err.signature,
			},
			err.status,
		);
	}
	if (err instanceof MimeValidationError) {
		return jsonResponse(
			{
				error: err.message,
				detectedMime: err.detectedMime,
				declaredMime: err.declaredMime,
			},
			err.status,
		);
	}
	if (err instanceof StorageValidationError) {
		return jsonResponse({ error: err.message }, err.status);
	}
	if (err instanceof StorageNotFoundError) {
		return jsonResponse({ error: err.message }, err.status);
	}
	const message = err instanceof Error ? err.message : String(err);
	return jsonResponse({ error: message }, 500);
}

function parseOptionalInt(raw: string | null): number | undefined {
	if (raw === null || raw.trim() === "") return undefined;
	const n = Number.parseInt(raw, 10);
	return Number.isFinite(n) ? n : undefined;
}

async function readUploadPayload(
	req: Request,
): Promise<{ bytes: Uint8Array; declaredMime: string | null }> {
	const contentType = req.headers.get("content-type") ?? "";
	if (contentType.toLowerCase().includes("multipart/form-data")) {
		const form = await req.formData();
		const file = form.get("file");
		if (file && typeof file === "object" && "arrayBuffer" in file) {
			const ab = await file.arrayBuffer();
			const mime = "type" in file && typeof file.type === "string" && file.type ? file.type : null;
			return { bytes: new Uint8Array(ab), declaredMime: mime };
		}
		throw new StorageValidationError("Multipart upload must include a 'file' field", 400);
	}

	const ab = await req.arrayBuffer();
	const declaredMime = contentType.trim() ? contentType : null;
	return { bytes: new Uint8Array(ab), declaredMime };
}

export function registerStorageRoutes(router: Router, deps: StorageRoutesDeps): void {
	const { storageService, branchManager } = deps;

	// Upload object (raw body or multipart `file`)
	router.add(
		"POST",
		"/v1/storage/upload/:bucket/*path",
		async (ctx) => {
			try {
				const bucket = ctx.params.bucket ?? "";
				const path = ctx.params.path ?? "";
				const conn = await branchManager.getConnection(ctx.requestContext.branch);
				await storageService.init(conn);
				const { bytes, declaredMime } = await readUploadPayload(ctx.req);

				const meta = await storageService.putObject(conn, {
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					bucket,
					path,
					bytes,
					declaredMime,
				});
				return jsonResponse(meta, 201);
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "api"], tag: "storage" },
	);

	// Presign direct upload
	router.add(
		"POST",
		"/v1/storage/presign/:bucket/*path",
		async (ctx) => {
			try {
				const bucket = ctx.params.bucket ?? "";
				const path = ctx.params.path ?? "";
				let expiresIn: number | undefined;
				let contentType: string | undefined;
				const text = await ctx.req.text();
				if (text.trim()) {
					const body = JSON.parse(text) as Record<string, unknown>;
					if (typeof body.expiresIn === "number") expiresIn = body.expiresIn;
					if (typeof body.contentType === "string") contentType = body.contentType;
				}
				const result = storageService.createPresignedUpload({
					branch: ctx.requestContext.branch,
					bucket,
					path,
					expiresIn,
					contentType,
					baseUrl: ctx.url.origin,
				});
				return jsonResponse(result, 200);
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "api"], tag: "storage" },
	);

	// Scan quarantined object with ClamAV
	router.add(
		"POST",
		"/v1/storage/scan/:bucket/*path",
		async (ctx) => {
			try {
				const bucket = ctx.params.bucket ?? "";
				const path = ctx.params.path ?? "";
				const conn = await branchManager.getConnection(ctx.requestContext.branch);
				await storageService.init(conn);
				const result = await storageService.scanObject(conn, {
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					bucket,
					path,
				});
				return jsonResponse(result, 200);
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "api", "worker", "admin"], tag: "storage" },
	);

	// Download object (423 when pending, 403 when infected)
	router.add(
		"GET",
		"/v1/storage/objects/:bucket/*path",
		async (ctx) => {
			try {
				const bucket = ctx.params.bucket ?? "";
				const path = ctx.params.path ?? "";
				const conn = await branchManager.getConnection(ctx.requestContext.branch);
				await storageService.init(conn);
				const { meta, bytes } = await storageService.getObject(conn, {
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					bucket,
					path,
				});
				return new Response(new Uint8Array(bytes), {
					status: 200,
					headers: {
						"Content-Type": meta.mimeType,
						"Content-Length": String(bytes.byteLength),
						ETag: `"${meta.etag}"`,
						"X-Cakebase-Scan-Status": meta.scanStatus,
					},
				});
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "api"], tag: "storage" },
	);

	// Delete object (branch-scoped tombstone)
	router.add(
		"DELETE",
		"/v1/storage/objects/:bucket/*path",
		async (ctx) => {
			try {
				const bucket = ctx.params.bucket ?? "";
				const path = ctx.params.path ?? "";
				const conn = await branchManager.getConnection(ctx.requestContext.branch);
				await storageService.init(conn);
				await storageService.deleteObject(conn, {
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					bucket,
					path,
				});
				return jsonResponse({ deleted: true, bucket, path }, 200);
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "api"], tag: "storage" },
	);

	// Image optimization & format negotiation endpoint
	router.add(
		"GET",
		"/v1/storage/render/:bucket/*path",
		async (ctx) => {
			try {
				const bucket = ctx.params.bucket ?? "";
				const path = ctx.params.path ?? "";
				const width = parseOptionalInt(ctx.url.searchParams.get("w"));
				const height = parseOptionalInt(ctx.url.searchParams.get("h"));
				const quality = parseOptionalInt(ctx.url.searchParams.get("q"));
				const requestedFormat = ctx.url.searchParams.get("fmt");
				const exp = parseOptionalInt(ctx.url.searchParams.get("exp"));
				const signature = ctx.url.searchParams.get("sig");

				const conn = await branchManager.getConnection(ctx.requestContext.branch);
				await storageService.init(conn);
				const rendered = await storageService.renderImage(conn, {
					branch: ctx.requestContext.branch,
					tenantId: ctx.requestContext.tenantId,
					bucket,
					path,
					width,
					height,
					quality,
					accept: ctx.req.headers.get("accept"),
					requestedFormat,
					exp,
					signature,
				});
				return new Response(new Uint8Array(rendered.bytes), {
					status: 200,
					headers: {
						"Content-Type": rendered.contentType,
						"Content-Length": String(rendered.bytes.byteLength),
						ETag: `"${rendered.etag}"`,
						Vary: "Accept",
						"X-Cakebase-Cache": rendered.cacheHit ? "HIT" : "MISS",
					},
				});
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "api"], tag: "storage" },
	);

	// Admin list storage objects
	router.add(
		"GET",
		"/_admin/api/storage/objects",
		async (ctx) => {
			try {
				const bucket = ctx.url.searchParams.get("bucket") ?? undefined;
				const scanStatusParam = ctx.url.searchParams.get("scanStatus");
				const scanStatus = scanStatusParam ? (scanStatusParam as ScanStatus) : undefined;
				const tenantId = ctx.url.searchParams.get("tenantId") ?? undefined;
				const conn = await branchManager.getConnection(ctx.requestContext.branch);
				await storageService.init(conn);
				const objects = await storageService.listObjects(conn, {
					branch: ctx.requestContext.branch,
					tenantId,
					bucket,
					scanStatus,
				});
				return jsonResponse({ objects }, 200);
			} catch (err) {
				return handleStorageError(err);
			}
		},
		{ roles: ["all", "admin"], tag: "admin" },
	);
}
