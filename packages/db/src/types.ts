import type { Database } from "bun:sqlite";

export interface RequestContext {
  tenantId: string;
  branch: string;
  requestId?: string;
  actorId?: string;
}

export type DbDialect = "sqlite" | "postgres" | "mysql";

export interface SqlQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
  lastInsertRowid?: number | bigint | null;
}

export interface SqlExecutor {
  readonly dialect: DbDialect;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<SqlQueryResult<T>>;
  execute(sql: string, params?: unknown[]): Promise<SqlQueryResult<never>>;
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export interface ThreeFileSqliteSet {
  app: Database;
  queue: Database;
  logs: Database;
  dir: string;
  checkpointAll(): void;
  close(): void;
}

export interface DbConnection extends SqlExecutor {
  close(): Promise<void>;
  ping(): Promise<boolean>;
  readonly branch: string;
  readonly sqliteSet?: ThreeFileSqliteSet;
}

export type FieldType = "text" | "integer" | "real" | "boolean" | "json" | "timestamp";

export interface FieldDef {
  name: string;
  type: FieldType;
  required?: boolean;
  unique?: boolean;
  defaultValue?: string | number | boolean | null;
}

export interface IndexDef {
  name: string;
  fields: string[];
  unique?: boolean;
}

export interface CollectionSchema {
  name: string;
  fields: FieldDef[];
  indexes?: IndexDef[];
  rls?: {
    read?: string;
    write?: string;
    delete?: string;
  };
  mcpExpose?: boolean;
}

export type BranchStrategy =
  | "sqlite-ficlone"
  | "sqlite-vacuum"
  | "postgres-template"
  | "postgres-schema"
  | "neon"
  | "mysql-schema"
  | "primary";

export interface BranchInfo {
  name: string;
  parentBranch: string | null;
  createdAt: string;
  strategy: BranchStrategy;
  path?: string;
  schemaName?: string;
  dbName?: string;
}

export interface MigrationAction {
  kind: "create_table" | "add_column" | "create_index";
  collection: string;
  detail: string;
  sql: string;
}

export interface MigrationPlan {
  dialect: DbDialect;
  track1Pending: string[];
  actions: MigrationAction[];
  sqlStatements: string[];
  backupPath?: string;
}

export interface CollectionSchemaChange {
  name: string;
  addedFields: string[];
  removedFields: string[];
  changedFields: string[];
}

export interface SchemaDiff {
  branchA: string;
  branchB: string;
  addedCollections: string[];
  removedCollections: string[];
  changedCollections: CollectionSchemaChange[];
}

export interface TrappedOutboundRecord {
  id: string;
  branch: string;
  tenantId: string;
  kind: "email" | "webhook";
  recipient: string;
  subject: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export type ExternalConnectorFactory = (
  config: Record<string, unknown>,
) => Promise<SqlExecutor> | SqlExecutor;
