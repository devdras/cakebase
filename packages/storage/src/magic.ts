import { MimeValidationError } from "./types.ts";

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
	if (bytes.length < prefix.length) return false;
	for (let i = 0; i < prefix.length; i++) {
		if (bytes[i] !== prefix[i]) return false;
	}
	return true;
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
	const end = Math.min(bytes.length, start + length);
	let out = "";
	for (let i = start; i < end; i++) {
		out += String.fromCharCode(bytes[i] ?? 0);
	}
	return out;
}

function normalizeMime(mime: string): string {
	return mime.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function isSafeSvg(bytes: Uint8Array): boolean {
	const sampleLen = Math.min(bytes.length, 4096);
	const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, sampleLen));
	const trimmed = text.replace(/^\uFEFF/, "").trimStart();
	const lower = trimmed.toLowerCase();

	if (lower.startsWith("<svg")) {
		return !/<script[\s>]/i.test(text);
	}
	if (lower.startsWith("<?xml") && /<svg[\s>]/i.test(trimmed)) {
		return !/<script[\s>]/i.test(text);
	}
	if (lower.startsWith("<!doctype svg")) {
		return !/<script[\s>]/i.test(text);
	}
	return false;
}

/**
 * Sniff MIME type strictly from file magic bytes (never trusting extensions).
 */
export function detectMimeType(bytes: Uint8Array): string | null {
	if (bytes.length === 0) return null;

	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
		return "image/png";
	}

	// JPEG: FF D8 FF
	if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
		return "image/jpeg";
	}

	// GIF: GIF87a or GIF89a
	if (
		startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
		startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
	) {
		return "image/gif";
	}

	// WebP: RIFF....WEBP
	if (
		bytes.length >= 12 &&
		readAscii(bytes, 0, 4) === "RIFF" &&
		readAscii(bytes, 8, 4) === "WEBP"
	) {
		return "image/webp";
	}

	// PDF: %PDF-
	if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
		return "application/pdf";
	}

	// ZIP: PK 03 04 / PK 05 06 / PK 07 08
	if (
		startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
		startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
		startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])
	) {
		return "application/zip";
	}

	// MP4: ....ftyp at offset 4
	if (bytes.length >= 12 && readAscii(bytes, 4, 4) === "ftyp") {
		return "video/mp4";
	}

	// SVG: safe XML prefix check (rejects inline <script>)
	if (isSafeSvg(bytes)) {
		return "image/svg+xml";
	}

	return null;
}

const MIME_ALIASES: Record<string, string> = {
	"image/jpg": "image/jpeg",
	"image/x-png": "image/png",
	"application/x-zip-compressed": "application/zip",
};

function canonicalMime(mime: string): string {
	const normalized = normalizeMime(mime);
	return MIME_ALIASES[normalized] ?? normalized;
}

export function validateAllowedMime(
	bytes: Uint8Array,
	declaredMime?: string | null,
	allowlist?: string[],
): string {
	const detected = detectMimeType(bytes);
	const normalizedDeclared = declaredMime ? canonicalMime(declaredMime) : null;

	if (!detected) {
		if (normalizedDeclared && normalizedDeclared !== "application/octet-stream") {
			throw new MimeValidationError(
				`Unable to verify magic bytes for declared MIME type "${normalizedDeclared}"`,
				null,
				normalizedDeclared,
			);
		}
		if (allowlist && allowlist.length > 0) {
			throw new MimeValidationError(
				"Unrecognized file type; not in allowlist",
				null,
				normalizedDeclared,
			);
		}
		return "application/octet-stream";
	}

	if (
		normalizedDeclared &&
		normalizedDeclared !== "application/octet-stream" &&
		normalizedDeclared !== detected
	) {
		throw new MimeValidationError(
			`MIME type mismatch: declared "${normalizedDeclared}" but magic bytes indicate "${detected}"`,
			detected,
			normalizedDeclared,
		);
	}

	if (allowlist && allowlist.length > 0) {
		const allowed = allowlist.map(canonicalMime);
		if (!allowed.includes(detected)) {
			throw new MimeValidationError(
				`MIME type "${detected}" is not allowed`,
				detected,
				normalizedDeclared,
			);
		}
	}

	return detected;
}
