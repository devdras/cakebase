export {
	loadConfigFromDisk,
	resolveOrCreateMasterKey,
	type CakebaseConfig,
} from "./config.ts";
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
	Router,
	getCurrentContext,
	resolveRequestContext,
	runWithContext,
	type Middleware,
	type RouteContext,
	type RouteHandler,
	type ServerRole,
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
