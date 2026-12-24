import { createHmac, timingSafeEqual } from "node:crypto";
import { type ImageRenderOptions, StorageValidationError } from "./types.ts";

export const DEFAULT_WIDTH_ALLOWLIST: readonly number[] = [
	64, 128, 256, 384, 512, 640, 768, 1024, 1280, 1920,
];

export const DEFAULT_MAX_PIXELS = 25_000_000;

export interface RenderUrlParams {
	bucket: string;
	path: string;
	width?: number;
	height?: number;
	format?: string;
	quality?: number;
	exp?: number;
}

function canonicalRenderPayload(params: RenderUrlParams): string {
	return [
		params.bucket,
		params.path.replace(/^\/+/, ""),
		params.width ?? "",
		params.height ?? "",
		params.format ?? "",
		params.quality ?? "",
		params.exp ?? "",
	].join("|");
}

/**
 * Compute HMAC-SHA256 signature for an image render URL to prevent DoS resizing.
 */
export function signRenderUrl(params: RenderUrlParams, secret: string): string {
	const payload = canonicalRenderPayload(params);
	return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * Verify an HMAC-SHA256 render URL signature (and optional `exp` unix timestamp in seconds).
 */
export function verifyRenderSignature(
	params: RenderUrlParams,
	signature: string | null | undefined,
	secret: string,
	nowSec = Math.floor(Date.now() / 1000),
): boolean {
	if (!signature) return false;
	if (params.exp !== undefined && Number.isFinite(params.exp) && params.exp < nowSec) {
		return false;
	}
	const expected = signRenderUrl(params, secret);
	const a = Buffer.from(expected, "utf8");
	const b = Buffer.from(signature, "utf8");
	if (a.byteLength !== b.byteLength) return false;
	return timingSafeEqual(a, b);
}

/**
 * Negotiate optimal output format from `Accept` header and optional requested format.
 */
export function negotiateImageFormat(
	acceptHeader: string | null,
	requested?: string | null,
): "webp" | "jpeg" | "png" {
	const req = requested?.trim().toLowerCase();
	if (req === "webp") return "webp";
	if (req === "jpeg" || req === "jpg") return "jpeg";
	if (req === "png") return "png";

	if (acceptHeader && acceptHeader.toLowerCase().includes("image/webp")) {
		return "webp";
	}
	return "jpeg";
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

export interface RenderedImageBuffer {
	bytes: Uint8Array;
	contentType: string;
	width: number;
	height: number;
	format: "webp" | "jpeg" | "png";
}

/**
 * Resize and transcode an image using Bun's native `Bun.Image` pipeline.
 * Enforces width allowlist and `maxPixels` bomb protection via `await img.metadata()`.
 */
export async function renderOptimizedImage(
	bytes: Uint8Array,
	opts: ImageRenderOptions,
): Promise<RenderedImageBuffer> {
	const widthAllowlist = opts.widthAllowlist ?? [...DEFAULT_WIDTH_ALLOWLIST];
	const maxPixels = opts.maxPixels ?? DEFAULT_MAX_PIXELS;
	const quality = Math.max(1, Math.min(100, Math.round(opts.quality ?? 80)));

	if (opts.width !== undefined) {
		if (!Number.isInteger(opts.width) || !widthAllowlist.includes(opts.width)) {
			throw new StorageValidationError(
				`Requested width ${opts.width} is not in allowlist [${widthAllowlist.join(", ")}]`,
				400,
			);
		}
	}

	if (opts.height !== undefined) {
		if (!Number.isInteger(opts.height) || opts.height <= 0 || opts.height > 4096) {
			throw new StorageValidationError(`Requested height ${opts.height} is invalid`, 400);
		}
	}

	const img = new Bun.Image(bytes);
	const meta = await img.metadata();
	const srcWidth = meta.width;
	const srcHeight = meta.height;

	if (
		!Number.isFinite(srcWidth) ||
		!Number.isFinite(srcHeight) ||
		srcWidth <= 0 ||
		srcHeight <= 0
	) {
		throw new StorageValidationError("Unable to decode image metadata", 415);
	}

	if (srcWidth * srcHeight > maxPixels) {
		throw new StorageValidationError(
			`Image pixel count (${srcWidth * srcHeight}) exceeds maximum allowed (${maxPixels})`,
			413,
		);
	}

	let targetW = srcWidth;
	let targetH = srcHeight;

	if (opts.width !== undefined && opts.height !== undefined) {
		targetW = opts.width;
		targetH = opts.height;
	} else if (opts.width !== undefined) {
		targetW = opts.width;
		targetH = Math.max(1, Math.round((srcHeight * targetW) / srcWidth));
	} else if (opts.height !== undefined) {
		targetH = opts.height;
		targetW = Math.max(1, Math.round((srcWidth * targetH) / srcHeight));
	}

	const pipeline =
		targetW !== srcWidth || targetH !== srcHeight ? img.resize(targetW, targetH) : img;

	let output: Uint8Array;
	switch (opts.format) {
		case "webp":
			output = await pipeline.webp({ quality }).bytes();
			break;
		case "jpeg":
			output = await pipeline.jpeg({ quality }).bytes();
			break;
		case "png":
			output = await pipeline.png().bytes();
			break;
	}

	return {
		bytes: new Uint8Array(output),
		contentType: formatToContentType(opts.format),
		width: targetW,
		height: targetH,
		format: opts.format,
	};
}
