import { Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { AuthService } from "@cakebase/auth";
import {
	BranchManager,
	type CollectionSchema,
	type MigrationPlan,
	applyMigrations,
	insertRecord,
	listRecords,
	loadCollectionSchemasFromDir,
} from "@cakebase/db";
import {
	CakebaseQueue,
	SqliteQueueBackend,
	WorkflowEngine,
} from "@cakebase/queue";
import {
	RpcRegistry,
	type RpcDefinition,
	type RpcWorkflowDefinition,
	loadFunctionsFromDir,
} from "@cakebase/rpc";
import { type SecretMetadata, SecretsVault } from "@cakebase/secrets";
import {
	CakebaseServer,
	type Middleware,
	type Router,
	type ServerAddress,
} from "@cakebase/server";
import {
	type ClamAvScanOptions,
	LocalFsStorageAdapter,
	StorageService,
} from "@cakebase/storage";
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
	jwtSecret?: string;
	proxySecret?: string;
	clamAv?: ClamAvScanOptions;
	functionsDir?: string;
	rpcs?: Array<RpcDefinition<any, any>>;
	workflows?: Array<RpcWorkflowDefinition<any, any>>;
	extraRoutes?: (router: Router) => void;
	middlewares?: Middleware[];
}

export interface CakebaseInstance {
	config: CakebaseConfig;
	branches: BranchManager;
	secrets: SecretsVault;
	auth: AuthService;
	storage: StorageService;
	queue: CakebaseQueue;
	workflows: WorkflowEngine;
	rpc: RpcRegistry;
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
	const {
		cwd,
		extraRoutes,
		middlewares,
		jwtSecret,
		proxySecret,
		clamAv,
		functionsDir,
		rpcs,
		workflows: workflowDefs,
		...configOverrides
	} = options;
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

	const derivedJwtSecret =
		jwtSecret ??
		process.env.CAKEBASE_JWT_SECRET ??
		(typeof config.masterKey === "string"
			? config.masterKey
			: Buffer.from(config.masterKey!).toString("hex"));

	const auth = new AuthService({ jwtSecret: derivedJwtSecret });
	await auth.init(mainConn);

	const storage = new StorageService({
		adapter: new LocalFsStorageAdapter({ rootDir: join(dataDir, "storage") }),
		clamAv,
		renderSigningSecret: derivedJwtSecret,
		presignSecret: derivedJwtSecret,
	});
	await storage.init(mainConn);

	const mainSqlite = await branches.getSqliteSet("main");
	const ownQueueDb = mainSqlite ? null : new Database(join(dataDir, "queue.db"));
	const queueDb = mainSqlite ? mainSqlite.queue : ownQueueDb!;
	const queueBackend = new SqliteQueueBackend(queueDb);
	const queue = new CakebaseQueue(queueBackend);
	await queue.init();

	const workflows = new WorkflowEngine({
		queue,
		db: mainSqlite ? mainSqlite.queue : mainConn,
	});
	await workflows.init();

	const rpc = new RpcRegistry();
	if (rpcs) {
		for (const def of rpcs) rpc.registerRpc(def);
	}
	if (workflowDefs) {
		for (const def of workflowDefs) {
			rpc.registerWorkflow(def);
			workflows.register(def as any);
		}
	}
	if (functionsDir && existsSync(functionsDir)) {
		await loadFunctionsFromDir(functionsDir, rpc);
		for (const def of rpc.listWorkflows()) {
			workflows.register(def as any);
		}
	}

	const server = new CakebaseServer({
		branchManager: branches,
		secretsVault: secrets,
		authService: auth,
		storageService: storage,
		rpcRegistry: rpc,
		queue,
		workflowEngine: workflows,
		accessMode: config.accessMode,
		allowedOrigins: config.allowedOrigins,
		proxySecret: proxySecret ?? process.env.CAKEBASE_PROXY_SECRET,
		role: config.role ?? "all",
		port: config.port ?? 8080,
		hostname: config.hostname ?? "127.0.0.1",
		collections,
		extraRoutes,
		middlewares,
		onShutdown: async () => {
			workflows.stop();
			queue.stop();
			ownQueueDb?.close();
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
		auth,
		storage,
		queue,
		workflows,
		rpc,
		server,
		fetch: (req) => server.fetch(req),
		start: () => server.start(),
		stop: (timeoutMs) => server.stop(timeoutMs),
		migrate,
		exportData,
		importData,
	};
}
