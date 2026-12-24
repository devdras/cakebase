export { loadConfigFromDisk, resolveOrCreateMasterKey, type CakebaseConfig } from "./config.ts";
export {
	createCakebase,
	type CakebaseExportBundle,
	type CakebaseInstance,
	type CreateCakebaseOptions,
} from "./create-cakebase.ts";

// Re-export key helpers from sibling packages
export {
	BranchManager,
	applyMigrations,
	deleteRecord,
	getRecord,
	insertRecord,
	listRecords,
	loadCollectionSchemasFromDir,
	planMigrations,
	updateRecord,
	type BranchInfo,
	type CollectionSchema,
	type DbDialect,
	type FieldDef,
	type FieldType,
	type IndexDef,
	type MigrationPlan,
	type RequestContext,
	type SchemaDiff,
} from "@cakebase/db";

export {
	SecretNotFoundError,
	SecretScopeError,
	SecretsVault,
	generateMasterKey,
	type KekProvider,
	type SecretAuditEntry,
	type SecretMetadata,
	type SecretScope,
} from "@cakebase/secrets";

export {
	CakebaseServer,
	RealtimeHub,
	Router,
	WebSocketRouter,
	branchTopic,
	getCurrentContext,
	resolveRequestContext,
	runWithContext,
	type CakebaseWebSocketData,
	type CollectionRealtimeEvent,
	type Middleware,
	type RouteContext,
	type RouteHandler,
	type ServerRole,
	type WebSocketRouteHandlers,
	type WebSocketUpgradeContext,
} from "@cakebase/server";

export {
	RpcRegistry,
	defineRpc,
	defineWorkflow,
	generateRpcClientTypes,
	loadFunctionsFromDir,
	type DefineRpcOptions,
	type DefineWorkflowOptions,
	type RpcContext,
	type RpcDefinition,
	type RpcRisk,
	type RpcWorkflowDefinition,
} from "@cakebase/rpc";

export {
	detectGitWorktree,
	readDaemonState,
	removeDaemonState,
	runWorktreeDevDaemon,
	sanitizeBranchLabel,
	writeDaemonState,
	type DaemonStartedServer,
	type DaemonStateFile,
	type GitWorktreeInfo,
	type RunWorktreeDevDaemonOptions,
	type RunWorktreeDevDaemonResult,
} from "./daemon.ts";

export {
	readLinkConfig,
	runLinkCommand,
	runPromoteCommand,
	runPullCommand,
	type CloudFetchLike,
	type LinkConfig,
	type PromotionPlan,
	type PullCommandResult,
	type RunLinkCommandOptions,
	type RunPromoteCommandOptions,
	type RunPullCommandOptions,
} from "./cli-cloud.ts";
