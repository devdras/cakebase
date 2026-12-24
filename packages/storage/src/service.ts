import { createHash, createHmac, randomUUID } from "node:crypto";
import type { DbConnection } from "@cakebase/db";
import { buildBranchStorageKey, normalizeObjectPath, validateStorageSegment } from "./adapters.ts";
import { scanWithClamAv } from "./clamav.ts";
import {
	type RenderUrlParams,
	negotiateImageFormat,
	renderOptimizedImage,
	signRenderUrl as signRenderUrlFn,
	verifyRenderSignature,
} from "./image-pipeline.ts";
import { validateAllowedMime } from "./magic.ts";
import {
	type ClamAvScanOptions,
	type ClamAvScanResult,
	type PresignedUploadResult,
	QuarantineBlockedError,
	type RenderedImageResult,
	type ScanStatus,
	type StorageAdapter,
	StorageNotFoundError,
	type StorageObjectMeta,
	StorageValidationError,
} from "./types.ts";

interface StorageObjectRow {
	id: string;
	branch: string;
	tenant_id: string;
	bucket: string;
	path: string;
	size: number;
	mime_type: string;
	scan_status: string;
	scan_signature: string | null;
	etag: string;
	storage_key: string;
	created_at: string;
	updated_at: string;
}

function rowToMeta(row: StorageObjectRow): StorageObjectMeta {
	return {
		id: row.id,
		branch: row.branch,
		tenantId: row.tenant_id,
		bucket: row.bucket,
		path: row.path,
		size: Number(row.size),
		mimeType: row.mime_type,
		scanStatus: row.scan_status as ScanStatus,
		scanSignature: row.scan_signature ?? null,
		etag: row.etag,
		storageKey: row.storage_key,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

function sha256Hex(bytes: Uint8Array | string): string {
	return createHash("sha256").update(bytes).digest("hex");
}

function formatToContentType(format: "webp" | "jpeg" | "png"): string {
	switch (format) {
		case "webp":
			return "image/webp";
		case "jpeg":
			return "image/jpeg";
		case "png":
			return "image/png";
	}
}

export interface StorageServiceOptions {
	adapter: StorageAdapter;
	clamAv?: ClamAvScanOptions;
	renderSigningSecret?: string;
	presignSecret?: string;
	defaultAllowlist?: string[];
	maxPixels?: number;
	widthAllowlist?: number[];
	quarantineByDefault?: boolean;
	cacheBucket?: string;
}

export interface PutObjectInput {
	branch: string;
	tenantId: string;
	bucket: string;
	path: string;
	bytes: Uint8Array;
	declaredMime?: string | null;
	allowlist?: string[];
	quarantine?: boolean;
}

export interface ObjectLocator {
	branch: string;
	tenantId: string;
	bucket: string;
	path: string;
}

export interface GetObjectInput extends ObjectLocator {
	allowUnscanned?: boolean;
}

export interface GetObjectResult {
	meta: StorageObjectMeta;
	bytes: Uint8Array;
}

export interface ScanObjectResult {
	meta: StorageObjectMeta;
	scan: ClamAvScanResult;
}

export interface ListObjectsInput {
	branch: string;
	tenantId?: string;
	bucket?: string;
	scanStatus?: ScanStatus;
}

export interface PresignUploadInput {
	branch: string;
	bucket: string;
	path: string;
	expiresIn?: number;
	contentType?: string;
	baseUrl?: string;
}

export interface RenderImageInput extends ObjectLocator {
	width?: number;
	height?: number;
	quality?: number;
	accept?: string | null;
	requestedFormat?: string | null;
	signature?: string | null;
	exp?: number;
}

export class StorageService {
	private readonly adapter: StorageAdapter;
	private readonly clamAv?: ClamAvScanOptions;
	private readonly renderSigningSecret?: string;
	private readonly presignSecret: string;
	private readonly defaultAllowlist?: string[];
	private readonly maxPixels?: number;
	private readonly widthAllowlist?: number[];
	private readonly quarantineByDefault: boolean;
	private readonly cacheBucket: string;

	constructor(opts: StorageServiceOptions) {
		this.adapter = opts.adapter;
		this.clamAv = opts.clamAv;
		this.renderSigningSecret = opts.renderSigningSecret;
		this.presignSecret = opts.presignSecret ?? opts.renderSigningSecret ?? "cakebase-local-presign";
		this.defaultAllowlist = opts.defaultAllowlist;
		this.maxPixels = opts.maxPixels;
		this.widthAllowlist = opts.widthAllowlist;
		this.quarantineByDefault = opts.quarantineByDefault ?? true;
		this.cacheBucket = opts.cacheBucket ?? "_cache";
	}

	async init(conn: DbConnection): Promise<void> {
		await conn.execute(`
			CREATE TABLE IF NOT EXISTS _cakebase_storage_objects (
				id TEXT PRIMARY KEY,
				branch TEXT NOT NULL,
				tenant_id TEXT NOT NULL,
				bucket TEXT NOT NULL,
				path TEXT NOT NULL,
				size INTEGER NOT NULL,
				mime_type TEXT NOT NULL,
				scan_status TEXT NOT NULL,
				scan_signature TEXT,
				etag TEXT NOT NULL,
				storage_key TEXT NOT NULL,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL,
				UNIQUE (branch, tenant_id, bucket, path)
			)
		`);
		await conn.execute(`
			CREATE INDEX IF NOT EXISTS idx_storage_objects_lookup
			ON _cakebase_storage_objects (branch, tenant_id, bucket, scan_status)
		`);
	}

	signRenderUrl(params: RenderUrlParams): string {
		if (!this.renderSigningSecret) {
			throw new StorageValidationError("renderSigningSecret is not configured", 500);
		}
		return signRenderUrlFn(params, this.renderSigningSecret);
	}

	async putObject(conn: DbConnection, input: PutObjectInput): Promise<StorageObjectMeta> {
		const branch = validateStorageSegment(input.branch, "branch");
		const bucket = validateStorageSegment(input.bucket, "bucket");
		const path = normalizeObjectPath(input.path);
		const tenantId = input.tenantId.trim();
		if (!tenantId) {
			throw new StorageValidationError("tenantId is required");
		}

		const allowlist = input.allowlist ?? this.defaultAllowlist;
		const mimeType = validateAllowedMime(input.bytes, input.declaredMime, allowlist);
		const storageKey = await this.adapter.put(branch, bucket, path, input.bytes, mimeType);
		const etag = sha256Hex(input.bytes);
		const quarantine = input.quarantine ?? this.quarantineByDefault;
		const scanStatus: ScanStatus = quarantine ? "pending" : "clean";
		const now = new Date().toISOString();

		const existing = await conn.query<StorageObjectRow>(
			`SELECT * FROM _cakebase_storage_objects WHERE branch = ? AND tenant_id = ? AND bucket = ? AND path = ? LIMIT 1`,
			[branch, tenantId, bucket, path],
		);

		if (existing.rows.length > 0) {
			const id = existing.rows[0].id;
			await conn.execute(
				`UPDATE _cakebase_storage_objects
				 SET size = ?, mime_type = ?, scan_status = ?, scan_signature = NULL, etag = ?, storage_key = ?, updated_at = ?
				 WHERE id = ?`,
				[input.bytes.byteLength, mimeType, scanStatus, etag, storageKey, now, id],
			);
			return {
				id,
				branch,
				tenantId,
				bucket,
				path,
				size: input.bytes.byteLength,
				mimeType,
				scanStatus,
				scanSignature: null,
				etag,
				storageKey,
				createdAt: existing.rows[0].created_at,
				updatedAt: now,
			};
		}

		const id = randomUUID();
		await conn.execute(
			`INSERT INTO _cakebase_storage_objects
			 (id, branch, tenant_id, bucket, path, size, mime_type, scan_status, scan_signature, etag, storage_key, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
			[
				id,
				branch,
				tenantId,
				bucket,
				path,
				input.bytes.byteLength,
				mimeType,
				scanStatus,
				etag,
				storageKey,
				now,
				now,
			],
		);

		return {
			id,
			branch,
			tenantId,
			bucket,
			path,
			size: input.bytes.byteLength,
			mimeType,
			scanStatus,
			scanSignature: null,
			etag,
			storageKey,
			createdAt: now,
			updatedAt: now,
		};
	}

	private async findMeta(
		conn: DbConnection,
		branch: string,
		tenantId: string,
		bucket: string,
		path: string,
	): Promise<StorageObjectMeta | null> {
		const res = await conn.query<StorageObjectRow>(
			`SELECT * FROM _cakebase_storage_objects WHERE branch = ? AND tenant_id = ? AND bucket = ? AND path = ? LIMIT 1`,
			[branch, tenantId, bucket, path],
		);
		if (res.rows.length > 0) {
			return rowToMeta(res.rows[0]);
		}
		// Fallback to main metadata if this branch inherited the object via CoW clone
		if (branch !== "main") {
			const mainRes = await conn.query<StorageObjectRow>(
				`SELECT * FROM _cakebase_storage_objects WHERE branch = ? AND tenant_id = ? AND bucket = ? AND path = ? LIMIT 1`,
				["main", tenantId, bucket, path],
			);
			if (mainRes.rows.length > 0) {
				return rowToMeta(mainRes.rows[0]);
			}
		}
		return null;
	}

	async scanObject(conn: DbConnection, input: ObjectLocator): Promise<ScanObjectResult> {
		const branch = validateStorageSegment(input.branch, "branch");
		const bucket = validateStorageSegment(input.bucket, "bucket");
		const path = normalizeObjectPath(input.path);

		const meta = await this.findMeta(conn, branch, input.tenantId, bucket, path);
		if (!meta) {
			throw new StorageNotFoundError(`Storage object "${bucket}/${path}" not found`);
		}

		const bytes = await this.adapter.get(branch, bucket, path);
		if (!bytes) {
			throw new StorageNotFoundError(`Storage object bytes for "${bucket}/${path}" not found`);
		}

		const scan = this.clamAv
			? await scanWithClamAv(bytes, this.clamAv)
			: ({
					status: "error",
					message: "ClamAV scanner is not configured",
				} satisfies ClamAvScanResult);

		const now = new Date().toISOString();
		const signature = scan.status === "infected" ? (scan.signature ?? "UNKNOWN") : null;

		if (meta.branch === branch) {
			await conn.execute(
				`UPDATE _cakebase_storage_objects SET scan_status = ?, scan_signature = ?, updated_at = ? WHERE id = ?`,
				[scan.status, signature, now, meta.id],
			);
			return {
				meta: {
					...meta,
					scanStatus: scan.status,
					scanSignature: signature,
					updatedAt: now,
				},
				scan,
			};
		}

		// Branch inherited object from main: insert a branch-local metadata override row
		const newId = randomUUID();
		await conn.execute(
			`INSERT INTO _cakebase_storage_objects
			 (id, branch, tenant_id, bucket, path, size, mime_type, scan_status, scan_signature, etag, storage_key, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			[
				newId,
				branch,
				meta.tenantId,
				meta.bucket,
				meta.path,
				meta.size,
				meta.mimeType,
				scan.status,
				signature,
				meta.etag,
				meta.storageKey,
				meta.createdAt,
				now,
			],
		);
		return {
			meta: {
				...meta,
				id: newId,
				branch,
				scanStatus: scan.status,
				scanSignature: signature,
				updatedAt: now,
			},
			scan,
		};
	}

	async getObject(conn: DbConnection, input: GetObjectInput): Promise<GetObjectResult> {
		const branch = validateStorageSegment(input.branch, "branch");
		const bucket = validateStorageSegment(input.bucket, "bucket");
		const path = normalizeObjectPath(input.path);

		// Check physical adapter existence first so branch tombstones block inherited main rows
		const bytes = await this.adapter.get(branch, bucket, path);
		if (!bytes) {
			throw new StorageNotFoundError(`Storage object "${bucket}/${path}" not found`);
		}

		const meta = await this.findMeta(conn, branch, input.tenantId, bucket, path);
		if (!meta) {
			throw new StorageNotFoundError(`Storage object "${bucket}/${path}" not found`);
		}

		if (!input.allowUnscanned && meta.scanStatus !== "clean") {
			throw new QuarantineBlockedError(meta.scanStatus, undefined, meta.scanSignature);
		}

		return { meta, bytes };
	}

	async deleteObject(conn: DbConnection, input: ObjectLocator): Promise<void> {
		const branch = validateStorageSegment(input.branch, "branch");
		const bucket = validateStorageSegment(input.bucket, "bucket");
		const path = normalizeObjectPath(input.path);

		await this.adapter.delete(branch, bucket, path);
		await conn.execute(
			`DELETE FROM _cakebase_storage_objects WHERE branch = ? AND tenant_id = ? AND bucket = ? AND path = ?`,
			[branch, input.tenantId, bucket, path],
		);
	}

	async listObjects(conn: DbConnection, input: ListObjectsInput): Promise<StorageObjectMeta[]> {
		const branch = validateStorageSegment(input.branch, "branch");
		const conditions: string[] = ["branch = ?"];
		const params: unknown[] = [branch];

		if (input.tenantId) {
			conditions.push("tenant_id = ?");
			params.push(input.tenantId);
		}
		if (input.bucket) {
			conditions.push("bucket = ?");
			params.push(validateStorageSegment(input.bucket, "bucket"));
		}
		if (input.scanStatus) {
			conditions.push("scan_status = ?");
			params.push(input.scanStatus);
		}

		const res = await conn.query<StorageObjectRow>(
			`SELECT * FROM _cakebase_storage_objects WHERE ${conditions.join(" AND ")} ORDER BY updated_at DESC`,
			params,
		);
		return res.rows.map(rowToMeta);
	}

	createPresignedUpload(opts: PresignUploadInput): PresignedUploadResult {
		const branch = validateStorageSegment(opts.branch, "branch");
		const bucket = validateStorageSegment(opts.bucket, "bucket");
		const path = normalizeObjectPath(opts.path);
		const expiresIn = Math.max(10, Math.min(3600, opts.expiresIn ?? 300));
		const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
		const storageKey = buildBranchStorageKey(branch, bucket, path);

		if (this.adapter.presignUpload) {
			const url = this.adapter.presignUpload(branch, bucket, path, {
				expiresIn,
				contentType: opts.contentType,
			});
			return {
				url,
				method: "PUT",
				expiresIn,
				expiresAt,
				storageKey,
				contentType: opts.contentType,
			};
		}

		const payload = `${branch}|${bucket}|${path}|${expiresAt}|${opts.contentType ?? ""}`;
		const token = createHmac("sha256", this.presignSecret).update(payload).digest("base64url");
		const base = opts.baseUrl ? opts.baseUrl.replace(/\/+$/, "") : "";
		const query = new URLSearchParams({
			exp: String(expiresAt),
			token,
		});
		return {
			url: `${base}/v1/storage/upload/${encodeURIComponent(bucket)}/${path}?${query.toString()}`,
			method: "PUT",
			expiresIn,
			expiresAt,
			storageKey,
			token,
			contentType: opts.contentType,
		};
	}

	async renderImage(conn: DbConnection, input: RenderImageInput): Promise<RenderedImageResult> {
		const branch = validateStorageSegment(input.branch, "branch");
		const bucket = validateStorageSegment(input.bucket, "bucket");
		const path = normalizeObjectPath(input.path);

		if (this.renderSigningSecret) {
			const ok = verifyRenderSignature(
				{
					bucket,
					path,
					width: input.width,
					height: input.height,
					format: input.requestedFormat ?? undefined,
					quality: input.quality,
					exp: input.exp,
				},
				input.signature,
				this.renderSigningSecret,
			);
			if (!ok) {
				throw new StorageValidationError("Invalid or expired render URL signature", 403);
			}
		}

		const { meta, bytes } = await this.getObject(conn, {
			branch,
			tenantId: input.tenantId,
			bucket,
			path,
		});

		const format = negotiateImageFormat(input.accept ?? null, input.requestedFormat);
		const quality = input.quality ?? 80;
		const cacheKeyHash = sha256Hex(
			`${meta.etag}|w=${input.width ?? ""}|h=${input.height ?? ""}|q=${quality}|f=${format}`,
		);
		const cachePath = `${bucket}/${cacheKeyHash}.${format}`;

		const cached = await this.adapter.get(branch, this.cacheBucket, cachePath);
		if (cached) {
			return {
				bytes: cached,
				contentType: formatToContentType(format),
				format,
				etag: sha256Hex(cached),
				cacheHit: true,
			};
		}

		const rendered = await renderOptimizedImage(bytes, {
			width: input.width,
			height: input.height,
			format,
			quality,
			maxPixels: this.maxPixels,
			widthAllowlist: this.widthAllowlist,
		});

		await this.adapter.put(
			branch,
			this.cacheBucket,
			cachePath,
			rendered.bytes,
			rendered.contentType,
		);

		return {
			bytes: rendered.bytes,
			contentType: rendered.contentType,
			width: rendered.width,
			height: rendered.height,
			format: rendered.format,
			etag: sha256Hex(rendered.bytes),
			cacheHit: false,
		};
	}
}
