export type ScanStatus = "pending" | "clean" | "infected" | "error";

export interface StorageObjectMeta {
	id: string;
	branch: string;
	tenantId: string;
	bucket: string;
	path: string;
	size: number;
	mimeType: string;
	scanStatus: ScanStatus;
	scanSignature: string | null;
	etag: string;
	storageKey: string;
	createdAt: string;
	updatedAt: string;
}

export interface StorageAdapter {
	readonly kind: "local" | "s3";
	put(
		branch: string,
		bucket: string,
		path: string,
		bytes: Uint8Array,
		contentType?: string,
	): Promise<string>;
	get(branch: string, bucket: string, path: string): Promise<Uint8Array | null>;
	delete(branch: string, bucket: string, path: string): Promise<void>;
	exists(branch: string, bucket: string, path: string): Promise<boolean>;
	presignUpload?(
		branch: string,
		bucket: string,
		path: string,
		opts: { expiresIn?: number; contentType?: string },
	): string;
}

export interface ImageRenderOptions {
	width?: number;
	height?: number;
	format: "webp" | "jpeg" | "png";
	quality?: number;
	maxPixels?: number;
	widthAllowlist?: number[];
}

export interface ClamAvScanOptions {
	host?: string;
	port?: number;
	unixSocket?: string;
	timeoutMs?: number;
	chunkSize?: number;
}

export interface ClamAvScanResult {
	status: "clean" | "infected" | "error";
	signature?: string;
	message?: string;
}

export interface PresignedUploadResult {
	url: string;
	method: "PUT";
	expiresIn: number;
	expiresAt: number;
	storageKey: string;
	token?: string;
	contentType?: string;
}

export interface RenderedImageResult {
	bytes: Uint8Array;
	contentType: string;
	width?: number;
	height?: number;
	format: string;
	etag: string;
	cacheHit: boolean;
}

export class QuarantineBlockedError extends Error {
	readonly status: number;
	readonly scanStatus: ScanStatus;
	readonly signature: string | null;

	constructor(scanStatus: ScanStatus, message?: string, signature: string | null = null) {
		const status = scanStatus === "infected" ? 403 : scanStatus === "pending" ? 423 : 422;
		super(
			message ??
				(scanStatus === "infected"
					? `Object blocked: malware detected${signature ? ` (${signature})` : ""}`
					: scanStatus === "pending"
						? "Object blocked: awaiting malware scan"
						: "Object blocked: malware scan failed"),
		);
		this.name = "QuarantineBlockedError";
		this.status = status;
		this.scanStatus = scanStatus;
		this.signature = signature;
	}
}

export class MimeValidationError extends Error {
	readonly status = 415;
	readonly detectedMime: string | null;
	readonly declaredMime: string | null;

	constructor(
		message: string,
		detectedMime: string | null = null,
		declaredMime: string | null = null,
	) {
		super(message);
		this.name = "MimeValidationError";
		this.detectedMime = detectedMime;
		this.declaredMime = declaredMime;
	}
}

export class StorageValidationError extends Error {
	readonly status: number;

	constructor(message: string, status = 400) {
		super(message);
		this.name = "StorageValidationError";
		this.status = status;
	}
}

export class StorageNotFoundError extends Error {
	readonly status = 404;

	constructor(message = "Storage object not found") {
		super(message);
		this.name = "StorageNotFoundError";
	}
}
