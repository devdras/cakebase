import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BranchManager } from "@cakebase/db";
import {
	BunS3StorageAdapter,
	LocalFsStorageAdapter,
	MimeValidationError,
	type MockClamdServer,
	QuarantineBlockedError,
	type S3LikeClient,
	StorageService,
	StorageValidationError,
	buildBranchStorageKey,
	createMockClamdServer,
	detectMimeType,
	negotiateImageFormat,
	normalizeObjectPath,
	renderOptimizedImage,
	scanWithClamAv,
	signRenderUrl,
	validateAllowedMime,
	verifyRenderSignature,
} from "../src/index.ts";

// Valid 1x1 red PNG
const PNG_1X1 = new Uint8Array(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
		"base64",
	),
);

function makeLargePng(width: number, height: number): Promise<Uint8Array> {
	return new Bun.Image(PNG_1X1).resize(width, height).png().bytes();
}

function createMemoryS3Client(): {
	client: S3LikeClient;
	store: Map<string, Uint8Array>;
	lastPresignKey: { key: string | null };
} {
	const store = new Map<string, Uint8Array>();
	const lastPresignKey: { key: string | null } = { key: null };

	const client: S3LikeClient = {
		file(key: string) {
			return {
				async exists() {
					return store.has(key);
				},
				async bytes() {
					const val = store.get(key);
					if (!val) throw new Error(`Missing key: ${key}`);
					return new Uint8Array(val);
				},
				async write(data: Uint8Array | string) {
					const buf =
						typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
					store.set(key, buf);
					return buf.byteLength;
				},
				async delete() {
					store.delete(key);
				},
			};
		},
		presign(key: string, opts?: { method?: string; expiresIn?: number; type?: string }) {
			lastPresignKey.key = key;
			return `https://s3.example.test/${key}?method=${opts?.method ?? "PUT"}&expires=${opts?.expiresIn ?? 300}`;
		},
	};

	return { client, store, lastPresignKey };
}

describe("magic byte validation", () => {
	test("detects PNG, JPEG, GIF, WebP, PDF, ZIP, MP4, and safe SVG", () => {
		expect(detectMimeType(PNG_1X1)).toBe("image/png");
		expect(detectMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
		expect(detectMimeType(new TextEncoder().encode("GIF89a\x01\x00"))).toBe("image/gif");

		const webp = new Uint8Array(12);
		webp.set(new TextEncoder().encode("RIFF"), 0);
		webp.set(new TextEncoder().encode("WEBP"), 8);
		expect(detectMimeType(webp)).toBe("image/webp");

		expect(detectMimeType(new TextEncoder().encode("%PDF-1.7\n"))).toBe("application/pdf");
		expect(detectMimeType(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe("application/zip");

		const mp4 = new Uint8Array(12);
		mp4.set(new TextEncoder().encode("ftypisom"), 4);
		expect(detectMimeType(mp4)).toBe("video/mp4");

		const svg = new TextEncoder().encode(
			'<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>',
		);
		expect(detectMimeType(svg)).toBe("image/svg+xml");
	});

	test("rejects SVG containing inline <script>", () => {
		const badSvg = new TextEncoder().encode(
			'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
		);
		expect(detectMimeType(badSvg)).toBeNull();
	});

	test("rejects spoofed MIME type mismatch and disallowed types", () => {
		expect(() => validateAllowedMime(PNG_1X1, "application/pdf")).toThrow(MimeValidationError);
		expect(() => validateAllowedMime(PNG_1X1, "image/png", ["image/jpeg"])).toThrow(
			MimeValidationError,
		);
		expect(validateAllowedMime(PNG_1X1, "image/png", ["image/png", "image/webp"])).toBe(
			"image/png",
		);
	});
});

describe("storage adapters & CoW branching", () => {
	let tempDir: string;

	beforeAll(() => {
		tempDir = mkdtempSync(join(tmpdir(), "cakebase-storage-adapter-"));
	});

	afterAll(() => {
		rmSync(tempDir, { recursive: true, force: true });
	});

	test("rejects path traversal and invalid segments", () => {
		expect(() => normalizeObjectPath("../secret.txt")).toThrow(StorageValidationError);
		expect(() => normalizeObjectPath("avatars/../../etc/passwd")).toThrow(StorageValidationError);
		expect(() => normalizeObjectPath("a\\b.png")).toThrow(StorageValidationError);
		expect(() => buildBranchStorageKey("bad/branch", "uploads", "a.png")).toThrow(
			StorageValidationError,
		);
		expect(() => buildBranchStorageKey("main", "..", "a.png")).toThrow(StorageValidationError);
	});

	test("LocalFsStorageAdapter supports branch CoW reads and tombstone isolation", async () => {
		const adapter = new LocalFsStorageAdapter({ rootDir: tempDir });
		const mainBytes = new TextEncoder().encode("main-data");
		const featBytes = new TextEncoder().encode("feat-data");

		const key = await adapter.put("main", "uploads", "docs/readme.txt", mainBytes);
		expect(key).toBe("branches/main/uploads/docs/readme.txt");

		// Inherited CoW read from main
		expect(await adapter.get("feat-1", "uploads", "docs/readme.txt")).toEqual(mainBytes);
		expect(await adapter.exists("feat-1", "uploads", "docs/readme.txt")).toBe(true);

		// Delete on branch writes tombstone without touching main
		await adapter.delete("feat-1", "uploads", "docs/readme.txt");
		expect(await adapter.get("feat-1", "uploads", "docs/readme.txt")).toBeNull();
		expect(await adapter.exists("feat-1", "uploads", "docs/readme.txt")).toBe(false);
		expect(await adapter.get("main", "uploads", "docs/readme.txt")).toEqual(mainBytes);

		// Overwrite on branch clears tombstone and isolates from main
		await adapter.put("feat-1", "uploads", "docs/readme.txt", featBytes);
		expect(await adapter.get("feat-1", "uploads", "docs/readme.txt")).toEqual(featBytes);
		expect(await adapter.get("main", "uploads", "docs/readme.txt")).toEqual(mainBytes);
	});

	test("BunS3StorageAdapter uses branch-prefixed keys, CoW fallback, tombstones, and presign", async () => {
		const { client, store, lastPresignKey } = createMemoryS3Client();
		const adapter = new BunS3StorageAdapter({ client, keyPrefix: "app-1" });

		const data = new TextEncoder().encode("hello-s3");
		const key = await adapter.put("main", "assets", "img/logo.png", data, "image/png");
		expect(key).toBe("app-1/branches/main/assets/img/logo.png");
		expect(store.has("app-1/branches/main/assets/img/logo.png")).toBe(true);

		// Fallback read to main
		expect(await adapter.get("preview", "assets", "img/logo.png")).toEqual(data);

		// Tombstone in branch does not delete main
		await adapter.delete("preview", "assets", "img/logo.png");
		expect(await adapter.get("preview", "assets", "img/logo.png")).toBeNull();
		expect(store.has("app-1/branches/preview/assets/img/logo.png.deleted")).toBe(true);
		expect(await adapter.get("main", "assets", "img/logo.png")).toEqual(data);

		// Presign delegates to S3 client with branch-prefixed key
		const signed = adapter.presignUpload("preview", "assets", "img/new.png", {
			expiresIn: 120,
			contentType: "image/png",
		});
		expect(lastPresignKey.key).toBe("app-1/branches/preview/assets/img/new.png");
		expect(signed).toContain("app-1/branches/preview/assets/img/new.png");
	});
});

describe("image pipeline", () => {
	test("signs and verifies HMAC render URLs including expiration", () => {
		const secret = "super-secret-render-key";
		const exp = Math.floor(Date.now() / 1000) + 60;
		const sig = signRenderUrl(
			{ bucket: "media", path: "a.png", width: 256, format: "webp", exp },
			secret,
		);

		expect(
			verifyRenderSignature(
				{ bucket: "media", path: "a.png", width: 256, format: "webp", exp },
				sig,
				secret,
			),
		).toBe(true);
		expect(
			verifyRenderSignature(
				{ bucket: "media", path: "a.png", width: 512, format: "webp", exp },
				sig,
				secret,
			),
		).toBe(false);
		expect(
			verifyRenderSignature(
				{ bucket: "media", path: "a.png", width: 256, format: "webp", exp: exp - 120 },
				sig,
				secret,
			),
		).toBe(false);
	});

	test("negotiates webp when Accept includes image/webp", () => {
		expect(negotiateImageFormat("image/avif,image/webp,*/*")).toBe("webp");
		expect(negotiateImageFormat("image/jpeg,*/*")).toBe("jpeg");
		expect(negotiateImageFormat("image/webp", "png")).toBe("png");
	});

	test("enforces widthAllowlist and maxPixels guard", async () => {
		const png = await makeLargePng(200, 100);
		await expect(renderOptimizedImage(png, { width: 123, format: "webp" })).rejects.toThrow(
			StorageValidationError,
		);

		await expect(
			renderOptimizedImage(png, { width: 128, format: "webp", maxPixels: 10_000 }),
		).rejects.toThrow(StorageValidationError);

		const out = await renderOptimizedImage(png, { width: 128, format: "webp", quality: 80 });
		expect(out.contentType).toBe("image/webp");
		expect(out.width).toBe(128);
		expect(out.height).toBe(64);
		expect(Buffer.from(out.bytes.subarray(0, 4)).toString("ascii")).toBe("RIFF");
		expect(Buffer.from(out.bytes.subarray(8, 12)).toString("ascii")).toBe("WEBP");
	});
});

describe("ClamAV INSTREAM & full E2E StorageService", () => {
	let tempDir: string;
	let clamd: MockClamdServer;
	let branchManager: BranchManager;
	let storageService: StorageService;
	const renderSecret = "e2e-render-secret";

	beforeAll(async () => {
		tempDir = mkdtempSync(join(tmpdir(), "cakebase-storage-e2e-"));
		clamd = createMockClamdServer({ virusMarker: "EICAR" });
		branchManager = new BranchManager({
			dataDir: join(tempDir, "db"),
			dialect: "sqlite",
		});
		await branchManager.initMain();

		const adapter = new LocalFsStorageAdapter({ rootDir: join(tempDir, "objects") });
		storageService = new StorageService({
			adapter,
			clamAv: { host: clamd.hostname, port: clamd.port, timeoutMs: 5000 },
			renderSigningSecret: renderSecret,
			quarantineByDefault: true,
		});

		const mainConn = await branchManager.getConnection("main");
		await storageService.init(mainConn);
	});

	afterAll(async () => {
		clamd.stop();
		await branchManager.closeAll();
		rmSync(tempDir, { recursive: true, force: true });
	});

	test("scanWithClamAv detects clean and EICAR over real TCP zINSTREAM", async () => {
		const cleanRes = await scanWithClamAv(PNG_1X1, { host: clamd.hostname, port: clamd.port });
		expect(cleanRes).toEqual({ status: "clean" });

		const eicarPayload = new TextEncoder().encode(
			"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*",
		);
		const infectedRes = await scanWithClamAv(eicarPayload, {
			host: clamd.hostname,
			port: clamd.port,
		});
		expect(infectedRes.status).toBe("infected");
		expect(infectedRes.signature).toBe("Eicar-Test-Signature");
	});

	test("E2E: quarantine -> 423 blocked -> scan clean -> render WebP -> cache HIT", async () => {
		const conn = await branchManager.getConnection("main");
		const png = await makeLargePng(256, 256);

		const meta = await storageService.putObject(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "user-1.png",
			bytes: png,
			declaredMime: "image/png",
		});
		expect(meta.scanStatus).toBe("pending");

		// Download blocked with 423 while pending
		let blockedErr: unknown;
		try {
			await storageService.getObject(conn, {
				branch: "main",
				tenantId: "tenant-a",
				bucket: "avatars",
				path: "user-1.png",
			});
		} catch (err) {
			blockedErr = err;
		}
		expect(blockedErr).toBeInstanceOf(QuarantineBlockedError);
		expect((blockedErr as QuarantineBlockedError).status).toBe(423);

		// Scan via mock clamd -> clean
		const scanned = await storageService.scanObject(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "user-1.png",
		});
		expect(scanned.meta.scanStatus).toBe("clean");

		// Download succeeds now
		const got = await storageService.getObject(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "user-1.png",
		});
		expect(got.bytes).toEqual(png);

		// Render signed WebP -> MISS then HIT
		const exp = Math.floor(Date.now() / 1000) + 120;
		const sig = storageService.signRenderUrl({
			bucket: "avatars",
			path: "user-1.png",
			width: 128,
			quality: 80,
			exp,
		});

		const first = await storageService.renderImage(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "user-1.png",
			width: 128,
			quality: 80,
			accept: "image/webp,*/*",
			exp,
			signature: sig,
		});
		expect(first.cacheHit).toBe(false);
		expect(first.contentType).toBe("image/webp");
		expect(Buffer.from(first.bytes.subarray(0, 4)).toString("ascii")).toBe("RIFF");
		expect(Buffer.from(first.bytes.subarray(8, 12)).toString("ascii")).toBe("WEBP");

		const second = await storageService.renderImage(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "user-1.png",
			width: 128,
			quality: 80,
			accept: "image/webp,*/*",
			exp,
			signature: sig,
		});
		expect(second.cacheHit).toBe(true);
		expect(second.bytes).toEqual(first.bytes);
	});

	test("E2E: EICAR upload -> scan infected -> download & render refused with 403", async () => {
		const conn = await branchManager.getConnection("main");
		const infectedPng = new Uint8Array([
			...PNG_1X1,
			...new TextEncoder().encode("EICAR-TEST-MARKER"),
		]);

		await storageService.putObject(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "evil.png",
			bytes: infectedPng,
			declaredMime: "image/png",
		});

		const scanned = await storageService.scanObject(conn, {
			branch: "main",
			tenantId: "tenant-a",
			bucket: "avatars",
			path: "evil.png",
		});
		expect(scanned.meta.scanStatus).toBe("infected");

		let dlErr: unknown;
		try {
			await storageService.getObject(conn, {
				branch: "main",
				tenantId: "tenant-a",
				bucket: "avatars",
				path: "evil.png",
			});
		} catch (err) {
			dlErr = err;
		}
		expect(dlErr).toBeInstanceOf(QuarantineBlockedError);
		expect((dlErr as QuarantineBlockedError).status).toBe(403);

		const exp = Math.floor(Date.now() / 1000) + 120;
		const sig = storageService.signRenderUrl({
			bucket: "avatars",
			path: "evil.png",
			width: 64,
			exp,
		});

		let renderErr: unknown;
		try {
			await storageService.renderImage(conn, {
				branch: "main",
				tenantId: "tenant-a",
				bucket: "avatars",
				path: "evil.png",
				width: 64,
				accept: "image/webp",
				exp,
				signature: sig,
			});
		} catch (err) {
			renderErr = err;
		}
		expect(renderErr).toBeInstanceOf(QuarantineBlockedError);
		expect((renderErr as QuarantineBlockedError).status).toBe(403);
	});
});
