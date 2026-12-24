import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CollectionSchema, DbDialect } from "@cakebase/db";
import { generateMasterKey } from "@cakebase/secrets";
import type { ServerRole } from "@cakebase/server";

export interface CakebaseConfig {
	mode?: "appliance" | "library";
	role?: ServerRole;
	dataDir?: string;
	collectionsDir?: string;
	dialect?: DbDialect;
	databaseUrl?: string;
	port?: number;
	hostname?: string;
	masterKey?: string | Uint8Array;
	kekId?: string;
	maxOpenBranches?: number;
	idleTtlMs?: number;
	collections?: CollectionSchema[];
	accessMode?: "proxy_only" | "direct";
	allowedOrigins?: string[];
	projectId?: string;
}

const VALID_ROLES = new Set<ServerRole>(["all", "api", "worker", "admin"]);
const VALID_DIALECTS = new Set<DbDialect>(["sqlite", "postgres", "mysql"]);

function inferDialect(databaseUrl?: string): DbDialect {
	if (!databaseUrl) return "sqlite";
	if (databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://")) {
		return "postgres";
	}
	if (databaseUrl.startsWith("mysql://")) {
		return "mysql";
	}
	return "sqlite";
}

function normalizeFileConfig(raw: unknown): Partial<CakebaseConfig> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const obj = raw as Record<string, unknown>;
	const out: Partial<CakebaseConfig> = {};

	if (obj.mode === "appliance" || obj.mode === "library") out.mode = obj.mode;
	if (typeof obj.role === "string" && VALID_ROLES.has(obj.role as ServerRole)) {
		out.role = obj.role as ServerRole;
	}
	if (typeof obj.dataDir === "string") out.dataDir = obj.dataDir;
	if (typeof obj.data_dir === "string") out.dataDir = obj.data_dir;
	if (typeof obj.collectionsDir === "string") out.collectionsDir = obj.collectionsDir;
	if (typeof obj.collections_dir === "string") out.collectionsDir = obj.collections_dir;
	if (typeof obj.dialect === "string" && VALID_DIALECTS.has(obj.dialect as DbDialect)) {
		out.dialect = obj.dialect as DbDialect;
	}
	if (typeof obj.databaseUrl === "string") out.databaseUrl = obj.databaseUrl;
	if (typeof obj.database_url === "string") out.databaseUrl = obj.database_url;
	if (typeof obj.port === "number" && Number.isFinite(obj.port)) out.port = obj.port;
	if (typeof obj.hostname === "string") out.hostname = obj.hostname;
	if (typeof obj.kekId === "string") out.kekId = obj.kekId;
	if (typeof obj.kek_id === "string") out.kekId = obj.kek_id;
	if (typeof obj.maxOpenBranches === "number") out.maxOpenBranches = obj.maxOpenBranches;
	if (typeof obj.max_open_branches === "number") out.maxOpenBranches = obj.max_open_branches;
	if (typeof obj.idleTtlMs === "number") out.idleTtlMs = obj.idleTtlMs;
	if (typeof obj.idle_ttl_ms === "number") out.idleTtlMs = obj.idle_ttl_ms;
	if (obj.accessMode === "proxy_only" || obj.accessMode === "direct") {
		out.accessMode = obj.accessMode;
	}
	if (obj.access_mode === "proxy_only" || obj.access_mode === "direct") {
		out.accessMode = obj.access_mode;
	}
	if (Array.isArray(obj.allowedOrigins)) {
		out.allowedOrigins = obj.allowedOrigins.filter((v): v is string => typeof v === "string");
	}
	if (Array.isArray(obj.allowed_origins)) {
		out.allowedOrigins = obj.allowed_origins.filter((v): v is string => typeof v === "string");
	}
	if (typeof obj.projectId === "string") out.projectId = obj.projectId;
	if (typeof obj.project_id === "string") out.projectId = obj.project_id;

	return out;
}

function readEnvConfig(): Partial<CakebaseConfig> {
	const env = process.env;
	const out: Partial<CakebaseConfig> = {};

	if (env.CAKEBASE_DATA_DIR?.trim()) out.dataDir = env.CAKEBASE_DATA_DIR.trim();
	if (env.CAKEBASE_DATABASE_URL?.trim()) out.databaseUrl = env.CAKEBASE_DATABASE_URL.trim();
	if (env.CAKEBASE_PORT?.trim()) {
		const parsed = Number.parseInt(env.CAKEBASE_PORT.trim(), 10);
		if (Number.isFinite(parsed)) out.port = parsed;
	}
	if (env.CAKEBASE_ROLE?.trim() && VALID_ROLES.has(env.CAKEBASE_ROLE.trim() as ServerRole)) {
		out.role = env.CAKEBASE_ROLE.trim() as ServerRole;
	}
	if (env.CAKEBASE_MASTER_KEY?.trim()) out.masterKey = env.CAKEBASE_MASTER_KEY.trim();
	if (env.ACCESS_MODE === "proxy_only" || env.ACCESS_MODE === "direct") {
		out.accessMode = env.ACCESS_MODE;
	}
	if (env.ALLOWED_ORIGINS?.trim()) {
		out.allowedOrigins = env.ALLOWED_ORIGINS.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
	}

	return out;
}

export function resolveOrCreateMasterKey(
	dataDir: string,
	configuredKey?: string | Uint8Array,
): string | Uint8Array {
	if (configuredKey !== undefined) {
		if (
			typeof configuredKey === "string"
				? configuredKey.trim().length > 0
				: configuredKey.byteLength > 0
		) {
			return configuredKey;
		}
	}

	if (process.env.NODE_ENV === "production") {
		throw new Error("CAKEBASE_MASTER_KEY (or explicit masterKey) is required in production mode.");
	}

	mkdirSync(dataDir, { recursive: true });
	const keyPath = join(dataDir, ".master.key");

	if (existsSync(keyPath)) {
		const existing = readFileSync(keyPath, "utf8").trim();
		if (existing.length > 0) {
			return existing;
		}
	}

	const generated = generateMasterKey();
	const hex = Buffer.from(generated).toString("hex");
	writeFileSync(keyPath, hex, { mode: 0o600, encoding: "utf8" });
	return hex;
}

export async function loadConfigFromDisk(
	cwd: string = process.cwd(),
	overrides?: Partial<CakebaseConfig>,
): Promise<CakebaseConfig> {
	let fileConfig: Partial<CakebaseConfig> = {};

	const tomlPath = join(cwd, "cakebase.toml");
	const jsonPath = join(cwd, "cakebase.json");

	if (existsSync(tomlPath)) {
		const content = await Bun.file(tomlPath).text();
		fileConfig = normalizeFileConfig(Bun.TOML.parse(content));
	} else if (existsSync(jsonPath)) {
		const content = await Bun.file(jsonPath).text();
		fileConfig = normalizeFileConfig(JSON.parse(content));
	}

	const envConfig = readEnvConfig();
	const merged: CakebaseConfig = {
		mode: "appliance",
		role: "all",
		dataDir: "./.cakebase",
		collectionsDir: "./collections",
		port: 8080,
		hostname: "127.0.0.1",
		projectId: "default",
		...fileConfig,
		...envConfig,
		...overrides,
	};

	merged.dataDir = resolve(cwd, merged.dataDir ?? "./.cakebase");
	merged.collectionsDir = resolve(cwd, merged.collectionsDir ?? "./collections");
	merged.dialect = merged.dialect ?? inferDialect(merged.databaseUrl);
	merged.masterKey = resolveOrCreateMasterKey(merged.dataDir, merged.masterKey);

	return merged;
}
