import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { type StorageAdapter, StorageValidationError } from "./types.ts";

const TOMBSTONE_SUFFIX = ".deleted";
const BRANCH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const BUCKET_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;

export function validateStorageSegment(value: string, label: string): string {
	const trimmed = value.trim();
	if (!trimmed || trimmed.includes("\0")) {
		throw new StorageValidationError(`Invalid ${label}`);
	}
	if (label === "branch" && !BRANCH_RE.test(trimmed)) {
		throw new StorageValidationError(`Invalid branch name "${value}"`);
	}
	if (label === "bucket" && trimmed !== "_cache" && !BUCKET_RE.test(trimmed)) {
		throw new StorageValidationError(`Invalid bucket name "${value}"`);
	}
	if (trimmed === "." || trimmed === ".." || trimmed.includes("/") || trimmed.includes("\\")) {
		throw new StorageValidationError(`Invalid ${label} "${value}"`);
	}
	return trimmed;
}

export function normalizeObjectPath(rawPath: string): string {
	if (!rawPath || rawPath.includes("\0") || rawPath.includes("\\")) {
		throw new StorageValidationError(`Invalid object path "${rawPath}"`);
	}
	const stripped = rawPath.replace(/^\/+/, "");
	if (!stripped) {
		throw new StorageValidationError("Object path cannot be empty");
	}
	const parts = stripped.split("/");
	const safeParts: string[] = [];
	for (const part of parts) {
		if (!part || part === ".") continue;
		if (part === "..") {
			throw new StorageValidationError(`Path traversal detected in "${rawPath}"`);
		}
		safeParts.push(part);
	}
	if (safeParts.length === 0) {
		throw new StorageValidationError("Object path cannot be empty");
	}
	return safeParts.join("/");
}

export function buildBranchStorageKey(branch: string, bucket: string, path: string): string {
	const safeBranch = validateStorageSegment(branch, "branch");
	const safeBucket = validateStorageSegment(bucket, "bucket");
	const safePath = normalizeObjectPath(path);
	return `branches/${safeBranch}/${safeBucket}/${safePath}`;
}

export interface LocalFsStorageAdapterOptions {
	rootDir: string;
}

/**
 * Local filesystem storage adapter with strict path traversal guards and
 * branch-prefixed Copy-on-Write reads + tombstone isolation.
 */
export class LocalFsStorageAdapter implements StorageAdapter {
	readonly kind = "local" as const;
	readonly rootDir: string;

	constructor(opts: LocalFsStorageAdapterOptions) {
		this.rootDir = resolve(opts.rootDir);
		mkdirSync(this.rootDir, { recursive: true });
	}

	private resolveKey(key: string): string {
		const fullPath = resolve(this.rootDir, key);
		const prefix = this.rootDir.endsWith(sep) ? this.rootDir : `${this.rootDir}${sep}`;
		if (fullPath !== this.rootDir && !fullPath.startsWith(prefix)) {
			throw new StorageValidationError(`Resolved path escapes storage root: "${key}"`);
		}
		return fullPath;
	}

	async put(branch: string, bucket: string, path: string, bytes: Uint8Array): Promise<string> {
		const key = buildBranchStorageKey(branch, bucket, path);
		const fullPath = this.resolveKey(key);
		mkdirSync(dirname(fullPath), { recursive: true });
		writeFileSync(fullPath, bytes);

		// Remove any existing tombstone in this branch
		const tombstonePath = `${fullPath}${TOMBSTONE_SUFFIX}`;
		if (existsSync(tombstonePath)) {
			rmSync(tombstonePath, { force: true });
		}
		return key;
	}

	async get(branch: string, bucket: string, path: string): Promise<Uint8Array | null> {
		const safeBranch = validateStorageSegment(branch, "branch");
		const key = buildBranchStorageKey(safeBranch, bucket, path);
		const fullPath = this.resolveKey(key);
		const tombstonePath = `${fullPath}${TOMBSTONE_SUFFIX}`;

		// If explicitly deleted in this branch, do NOT fall back to main
		if (existsSync(tombstonePath)) {
			return null;
		}
		if (existsSync(fullPath)) {
			return new Uint8Array(readFileSync(fullPath));
		}

		// Copy-on-Write fallback read from main without mutating main
		if (safeBranch !== "main") {
			const mainKey = buildBranchStorageKey("main", bucket, path);
			const mainPath = this.resolveKey(mainKey);
			const mainTombstone = `${mainPath}${TOMBSTONE_SUFFIX}`;
			if (existsSync(mainTombstone)) {
				return null;
			}
			if (existsSync(mainPath)) {
				return new Uint8Array(readFileSync(mainPath));
			}
		}

		return null;
	}

	async delete(branch: string, bucket: string, path: string): Promise<void> {
		const safeBranch = validateStorageSegment(branch, "branch");
		const key = buildBranchStorageKey(safeBranch, bucket, path);
		const fullPath = this.resolveKey(key);

		if (existsSync(fullPath)) {
			rmSync(fullPath, { force: true });
		}

		// Write branch-scoped tombstone so reads do not fall back to main
		const tombstonePath = `${fullPath}${TOMBSTONE_SUFFIX}`;
		mkdirSync(dirname(tombstonePath), { recursive: true });
		writeFileSync(tombstonePath, new Date().toISOString(), "utf8");
	}

	async exists(branch: string, bucket: string, path: string): Promise<boolean> {
		const safeBranch = validateStorageSegment(branch, "branch");
		const key = buildBranchStorageKey(safeBranch, bucket, path);
		const fullPath = this.resolveKey(key);

		if (existsSync(`${fullPath}${TOMBSTONE_SUFFIX}`)) return false;
		if (existsSync(fullPath)) return true;

		if (safeBranch !== "main") {
			const mainPath = this.resolveKey(buildBranchStorageKey("main", bucket, path));
			if (existsSync(`${mainPath}${TOMBSTONE_SUFFIX}`)) return false;
			return existsSync(mainPath);
		}
		return false;
	}
}

export interface S3LikeFile {
	exists(): Promise<boolean>;
	bytes(): Promise<Uint8Array>;
	write(data: Uint8Array | string, opts?: { type?: string }): Promise<number>;
	delete(): Promise<void>;
}

export interface S3LikeClient {
	file(key: string): S3LikeFile;
	presign(
		key: string,
		opts?: { method?: string; expiresIn?: number; type?: string; acl?: string },
	): string;
}

export interface BunS3StorageAdapterOptions {
	client?: S3LikeClient;
	accessKeyId?: string;
	secretAccessKey?: string;
	bucket?: string;
	endpoint?: string;
	region?: string;
	sessionToken?: string;
	keyPrefix?: string;
}

/**
 * S3-compatible storage adapter backed by `Bun.S3Client` (or `Bun.s3`).
 * Uses branch-prefixed keys `branches/<branch>/<bucket>/<key>` with CoW fallback
 * reads to `main` and tombstone markers on branch deletes.
 */
export class BunS3StorageAdapter implements StorageAdapter {
	readonly kind = "s3" as const;
	private readonly client: S3LikeClient;
	private readonly keyPrefix: string;

	constructor(opts: BunS3StorageAdapterOptions = {}) {
		this.keyPrefix = opts.keyPrefix ? opts.keyPrefix.replace(/^\/+|\/+$/g, "") : "";

		if (opts.client) {
			this.client = opts.client;
		} else if (opts.accessKeyId || opts.secretAccessKey || opts.bucket || opts.endpoint) {
			this.client = new Bun.S3Client({
				accessKeyId: opts.accessKeyId,
				secretAccessKey: opts.secretAccessKey,
				bucket: opts.bucket,
				endpoint: opts.endpoint,
				region: opts.region,
				sessionToken: opts.sessionToken,
			});
		} else {
			this.client = Bun.s3;
		}
	}

	buildKey(branch: string, bucket: string, path: string): string {
		const base = buildBranchStorageKey(branch, bucket, path);
		return this.keyPrefix ? `${this.keyPrefix}/${base}` : base;
	}

	async put(
		branch: string,
		bucket: string,
		path: string,
		bytes: Uint8Array,
		contentType?: string,
	): Promise<string> {
		const key = this.buildKey(branch, bucket, path);
		await this.client.file(key).write(bytes, contentType ? { type: contentType } : undefined);

		const tombstone = this.client.file(`${key}${TOMBSTONE_SUFFIX}`);
		if (await tombstone.exists()) {
			await tombstone.delete();
		}
		return key;
	}

	async get(branch: string, bucket: string, path: string): Promise<Uint8Array | null> {
		const safeBranch = validateStorageSegment(branch, "branch");
		const key = this.buildKey(safeBranch, bucket, path);

		if (await this.client.file(`${key}${TOMBSTONE_SUFFIX}`).exists()) {
			return null;
		}
		const file = this.client.file(key);
		if (await file.exists()) {
			return new Uint8Array(await file.bytes());
		}

		if (safeBranch !== "main") {
			const mainKey = this.buildKey("main", bucket, path);
			if (await this.client.file(`${mainKey}${TOMBSTONE_SUFFIX}`).exists()) {
				return null;
			}
			const mainFile = this.client.file(mainKey);
			if (await mainFile.exists()) {
				return new Uint8Array(await mainFile.bytes());
			}
		}

		return null;
	}

	async delete(branch: string, bucket: string, path: string): Promise<void> {
		const safeBranch = validateStorageSegment(branch, "branch");
		const key = this.buildKey(safeBranch, bucket, path);

		const file = this.client.file(key);
		if (await file.exists()) {
			await file.delete();
		}
		await this.client.file(`${key}${TOMBSTONE_SUFFIX}`).write(new Date().toISOString(), {
			type: "text/plain",
		});
	}

	async exists(branch: string, bucket: string, path: string): Promise<boolean> {
		const safeBranch = validateStorageSegment(branch, "branch");
		const key = this.buildKey(safeBranch, bucket, path);

		if (await this.client.file(`${key}${TOMBSTONE_SUFFIX}`).exists()) return false;
		if (await this.client.file(key).exists()) return true;

		if (safeBranch !== "main") {
			const mainKey = this.buildKey("main", bucket, path);
			if (await this.client.file(`${mainKey}${TOMBSTONE_SUFFIX}`).exists()) return false;
			return this.client.file(mainKey).exists();
		}
		return false;
	}

	presignUpload(
		branch: string,
		bucket: string,
		path: string,
		opts: { expiresIn?: number; contentType?: string },
	): string {
		const key = this.buildKey(branch, bucket, path);
		return this.client.presign(key, {
			method: "PUT",
			expiresIn: opts.expiresIn ?? 300,
			type: opts.contentType,
		});
	}
}
