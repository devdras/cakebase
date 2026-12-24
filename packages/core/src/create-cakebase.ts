import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
	BranchManager,
	type CollectionSchema,
	type MigrationPlan,
	applyMigrations,
	insertRecord,
	listRecords,
	loadCollectionSchemasFromDir,
} from "@cakebase/db";
import { type SecretMetadata, SecretsVault } from "@cakebase/secrets";
import {
	CakebaseServer,
	type Middleware,
	type Router,
	type ServerAddress,
} from "@cakebase/server";
import { type CakebaseConfig, loadConfigFromDisk } from "./config.ts";

export interface CakebaseExportBundle {
	version: 1;
	exportedAt: string;
	branch: string;
	collections: CollectionSchema[];
	records: Record<string, Array<Record<string, unknown>>>;
	secrets: SecretMetadata[];
}

export interface CreateCakebaseOptions extends CakebaseConfig {
	cwd?: string;
	extraRoutes?: (router: Router) => void;
	middlewares?: Middleware[];
}

export interface CakebaseInstance {
	config: CakebaseConfig;
	branches: BranchManager;
	secrets: SecretsVault;
	server: CakebaseServer;
	fetch(req: Request): Promise<Response>;
	start(): Promise<ServerAddress>;
	stop(timeoutMs?: number): Promise<void>;
	migrate(opts?: { branch?: string; dryRun?: boolean }): Promise<MigrationPlan>;
	exportData(branch?: string): Promise<CakebaseExportBundle>;
	importData(bundle: CakebaseExportBundle, branch?: string): Promise<{ imported: number }>;
}

export async function createCakebase(
	options: CreateCakebaseOptions = {},
): Promise<CakebaseInstance> {
	const { cwd, extraRoutes, middlewares, ...configOverrides } = options;
	const config = await loadConfigFromDisk(cwd, configOverrides);
	const dataDir = config.dataDir ?? join(process.cwd(), ".cakebase");
	const projectId = config.projectId ?? "default";

	mkdirSync(dataDir, { recursive: true });

	const branches = new BranchManager({
		dataDir,
		dialect: config.dialect ?? "sqlite",
		url: config.databaseUrl,
		maxOpenBranches: config.maxOpenBranches,
		idleTtlMs: config.idleTtlMs,
	});

	await branches.initMain();

	let collections: CollectionSchema[] = [];
	if (config.collections !== undefined) {
		collections = config.collections;
	} else if (config.collectionsDir && existsSync(config.collectionsDir)) {
		collections = await loadCollectionSchemasFromDir(config.collectionsDir);
	}

	const backupDir = join(dataDir, "backups");
	const lockDir = join(dataDir, "locks");

	const mainConn = await branches.getConnection("main");
	await applyMigrations(mainConn, collections, { backupDir, lockDir });

	const secrets = new SecretsVault({
		dbPath: join(dataDir, "secrets.db"),
		masterKey: config.masterKey,
		kekId: config.kekId,
	});

	const server = new CakebaseServer({
		branchManager: branches,
		secretsVault: secrets,
		role: config.role ?? "all",
		port: config.port ?? 8080,
		hostname: config.hostname ?? "127.0.0.1",
		collections,
		extraRoutes,
		middlewares,
		onShutdown: async () => {
			secrets.close();
			await branches.closeAll();
		},
	});

	const migrate = async (opts?: { branch?: string; dryRun?: boolean }): Promise<MigrationPlan> => {
		const targetBranch = opts?.branch ?? "main";
		const conn = await branches.getConnection(targetBranch);
		return applyMigrations(conn, collections, {
			backupDir,
			lockDir,
			dryRun: opts?.dryRun ?? false,
		});
	};

	const exportData = async (branch = "main"): Promise<CakebaseExportBundle> => {
		const conn = await branches.getConnection(branch);
		const records: Record<string, Array<Record<string, unknown>>> = {};

		for (const col of collections) {
			const rows = await listRecords(conn, col.name, "default");
			records[col.name] = rows;
		}

		// Metadata only — never export plaintext secrets
		const secretMetadata = await secrets.listSecrets({ projectId, branch });

		return {
			version: 1,
			exportedAt: new Date().toISOString(),
			branch,
			collections,
			records,
			secrets: secretMetadata,
		};
	};

	const importData = async (
		bundle: CakebaseExportBundle,
		branch = "main",
	): Promise<{ imported: number }> => {
		const conn = await branches.getConnection(branch);
		await applyMigrations(conn, bundle.collections, { backupDir, lockDir });

		let imported = 0;
		for (const col of bundle.collections) {
			const rows = bundle.records[col.name] ?? [];
			for (const row of rows) {
				const tenantId = typeof row.tenant_id === "string" ? row.tenant_id : "default";
				await insertRecord(conn, col.name, tenantId, row);
				imported++;
			}
		}

		return { imported };
	};

	return {
		config,
		branches,
		secrets,
		server,
		fetch: (req) => server.fetch(req),
		start: () => server.start(),
		stop: (timeoutMs) => server.stop(timeoutMs),
		migrate,
		exportData,
		importData,
	};
}
