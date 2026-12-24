import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { withMigrationLock } from "./locks.ts";
import { vacuumInto } from "./sqlite-manager.ts";
import type {
  CollectionSchema,
  DbConnection,
  DbDialect,
  FieldDef,
  FieldType,
  MigrationAction,
  MigrationPlan,
  SqlExecutor,
} from "./types.ts";

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const VALID_FIELD_TYPES = new Set<FieldType>([
  "text",
  "integer",
  "real",
  "boolean",
  "json",
  "timestamp",
]);

export function assertValidIdentifier(name: string, kind: string): string {
  if (!IDENT_RE.test(name)) {
    throw new Error(`Invalid ${kind} identifier "${name}": must match ${IDENT_RE.source}`);
  }
  return name;
}

export function quoteIdent(name: string, dialect: DbDialect): string {
  assertValidIdentifier(name, "SQL");
  if (dialect === "mysql") {
    return `\`${name}\``;
  }
  return `"${name}"`;
}

export interface SystemMigration {
  version: string;
  description: string;
  sql: string;
}

export const SYSTEM_MIGRATIONS: SystemMigration[] = [
  {
    version: "0001_cakebase_migrations",
    description: "Create Track 1 migrations tracking table",
    sql: `CREATE TABLE IF NOT EXISTS _cakebase_migrations (
      version VARCHAR(191) PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at VARCHAR(64) NOT NULL
    )`,
  },
  {
    version: "0002_cakebase_collections",
    description: "Create Track 2 collection schema registry",
    sql: `CREATE TABLE IF NOT EXISTS _cakebase_collections (
      name VARCHAR(191) PRIMARY KEY,
      schema_json TEXT NOT NULL,
      updated_at VARCHAR(64) NOT NULL
    )`,
  },
  {
    version: "0003_cakebase_branch_sink",
    description: "Create non-main branch outbound sink table",
    sql: `CREATE TABLE IF NOT EXISTS _cakebase_branch_sink (
      id VARCHAR(191) PRIMARY KEY,
      branch VARCHAR(63) NOT NULL,
      tenant_id VARCHAR(191) NOT NULL,
      kind VARCHAR(32) NOT NULL,
      recipient VARCHAR(255) NOT NULL,
      subject TEXT,
      payload_json TEXT NOT NULL,
      created_at VARCHAR(64) NOT NULL
    )`,
  },
  {
    version: "0004_cakebase_audit_log",
    description: "Create system audit log table",
    sql: `CREATE TABLE IF NOT EXISTS _cakebase_audit_log (
      id VARCHAR(191) PRIMARY KEY,
      tenant_id VARCHAR(191) NOT NULL,
      branch VARCHAR(63) NOT NULL,
      actor_id VARCHAR(191),
      action VARCHAR(128) NOT NULL,
      resource VARCHAR(255),
      metadata_json TEXT,
      created_at VARCHAR(64) NOT NULL
    )`,
  },
];

function validateCollectionSchema(raw: unknown): CollectionSchema {
  if (!raw || typeof raw !== "object") {
    throw new Error("Collection schema must be an object");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== "string") {
    throw new Error("Collection schema requires a string 'name'");
  }
  assertValidIdentifier(obj.name, "collection");

  if (!Array.isArray(obj.fields)) {
    throw new Error(`Collection "${obj.name}" requires a 'fields' array`);
  }

  const fields: FieldDef[] = obj.fields.map((f, idx) => {
    if (!f || typeof f !== "object") {
      throw new Error(`Collection "${obj.name}" field[${idx}] must be an object`);
    }
    const fo = f as Record<string, unknown>;
    if (typeof fo.name !== "string") {
      throw new Error(`Collection "${obj.name}" field[${idx}] requires a string 'name'`);
    }
    assertValidIdentifier(fo.name, "field");
    if (typeof fo.type !== "string" || !VALID_FIELD_TYPES.has(fo.type as FieldType)) {
      throw new Error(
        `Collection "${obj.name}" field "${fo.name}" has invalid type "${String(fo.type)}"`,
      );
    }
    const def: FieldDef = {
      name: fo.name,
      type: fo.type as FieldType,
    };
    if (typeof fo.required === "boolean") def.required = fo.required;
    if (typeof fo.unique === "boolean") def.unique = fo.unique;
    if (fo.defaultValue !== undefined) {
      def.defaultValue = fo.defaultValue as string | number | boolean | null;
    }
    return def;
  });

  const schema: CollectionSchema = { name: obj.name, fields };

  if (Array.isArray(obj.indexes)) {
    schema.indexes = obj.indexes.map((ix, idx) => {
      if (!ix || typeof ix !== "object") {
        throw new Error(`Collection "${obj.name}" index[${idx}] must be an object`);
      }
      const io = ix as Record<string, unknown>;
      if (typeof io.name !== "string") {
        throw new Error(`Collection "${obj.name}" index[${idx}] requires a string 'name'`);
      }
      assertValidIdentifier(io.name, "index");
      if (!Array.isArray(io.fields) || io.fields.length === 0) {
        throw new Error(`Collection "${obj.name}" index "${io.name}" requires non-empty 'fields'`);
      }
      for (const fname of io.fields) {
        if (typeof fname !== "string") {
          throw new Error(`Collection "${obj.name}" index "${io.name}" field must be a string`);
        }
        assertValidIdentifier(fname, "index field");
      }
      return {
        name: io.name,
        fields: io.fields as string[],
        unique: typeof io.unique === "boolean" ? io.unique : undefined,
      };
    });
  }

  if (obj.rls && typeof obj.rls === "object") {
    const rlsObj = obj.rls as Record<string, unknown>;
    schema.rls = {
      read: typeof rlsObj.read === "string" ? rlsObj.read : undefined,
      write: typeof rlsObj.write === "string" ? rlsObj.write : undefined,
      delete: typeof rlsObj.delete === "string" ? rlsObj.delete : undefined,
    };
  }

  if (typeof obj.mcpExpose === "boolean") {
    schema.mcpExpose = obj.mcpExpose;
  }

  return schema;
}

export function parseCollectionSchema(content: string, format: "json" | "toml"): CollectionSchema {
  const parsed = format === "toml" ? Bun.TOML.parse(content) : JSON.parse(content);
  return validateCollectionSchema(parsed);
}

export async function loadCollectionSchemasFromDir(dir: string): Promise<CollectionSchema[]> {
  if (!existsSync(dir)) {
    return [];
  }
  const entries = await readdir(dir, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && (e.name.endsWith(".json") || e.name.endsWith(".toml")))
    .map((e) => e.name)
    .sort();

  const schemas: CollectionSchema[] = [];
  for (const filename of files) {
    const fullPath = join(dir, filename);
    const content = await readFile(fullPath, "utf8");
    const format = filename.endsWith(".toml") ? "toml" : "json";
    schemas.push(parseCollectionSchema(content, format));
  }
  return schemas;
}

function sqlTypeForField(type: FieldType, dialect: DbDialect, indexed = false): string {
  switch (type) {
    case "text":
      if (dialect === "mysql" && indexed) return "VARCHAR(255)";
      return "TEXT";
    case "integer":
      return dialect === "sqlite" ? "INTEGER" : "BIGINT";
    case "real":
      return dialect === "sqlite" ? "REAL" : "DOUBLE PRECISION";
    case "boolean":
      if (dialect === "postgres") return "BOOLEAN";
      return "INTEGER";
    case "json":
      return "TEXT";
    case "timestamp":
      return "VARCHAR(64)";
  }
}

function formatDefaultLiteral(value: string | number | boolean | null, dialect: DbDialect): string {
  if (value === null) return "NULL";
  if (typeof value === "boolean") {
    if (dialect === "postgres") return value ? "TRUE" : "FALSE";
    return value ? "1" : "0";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid numeric default value: ${value}`);
    }
    return String(value);
  }
  return `'${value.replaceAll("'", "''")}'`;
}

function buildColumnSql(field: FieldDef, dialect: DbDialect, forAlterTable: boolean): string {
  const colName = quoteIdent(field.name, dialect);
  const typeSql = sqlTypeForField(field.type, dialect, Boolean(field.unique));
  const parts = [colName, typeSql];

  if (field.defaultValue !== undefined) {
    parts.push(`DEFAULT ${formatDefaultLiteral(field.defaultValue, dialect)}`);
  }

  // On ALTER TABLE ADD COLUMN, SQLite rejects NOT NULL without a DEFAULT.
  if (field.required && (!forAlterTable || field.defaultValue !== undefined)) {
    parts.push("NOT NULL");
  }

  if (field.unique && !forAlterTable) {
    parts.push("UNIQUE");
  }

  return parts.join(" ");
}

function buildCreateTableSql(schema: CollectionSchema, dialect: DbDialect): string {
  const table = quoteIdent(schema.name, dialect);
  const idCol = `${quoteIdent("id", dialect)} VARCHAR(191) PRIMARY KEY`;
  const tenantCol = `${quoteIdent("tenant_id", dialect)} VARCHAR(191) NOT NULL`;
  const createdCol = `${quoteIdent("created_at", dialect)} VARCHAR(64) NOT NULL`;
  const updatedCol = `${quoteIdent("updated_at", dialect)} VARCHAR(64) NOT NULL`;

  const reserved = new Set(["id", "tenant_id", "created_at", "updated_at"]);
  const userCols = schema.fields
    .filter((f) => !reserved.has(f.name))
    .map((f) => buildColumnSql(f, dialect, false));

  const allCols = [idCol, tenantCol, ...userCols, createdCol, updatedCol];
  return `CREATE TABLE IF NOT EXISTS ${table} (${allCols.join(", ")})`;
}

function buildCreateIndexSql(
  collection: string,
  indexName: string,
  fields: string[],
  unique: boolean,
  dialect: DbDialect,
): string {
  const qIndex = quoteIdent(indexName, dialect);
  const qTable = quoteIdent(collection, dialect);
  const qFields = fields.map((f) => quoteIdent(f, dialect)).join(", ");
  const uniqueKw = unique ? "UNIQUE " : "";
  if (dialect === "mysql") {
    return `CREATE ${uniqueKw}INDEX ${qIndex} ON ${qTable} (${qFields})`;
  }
  return `CREATE ${uniqueKw}INDEX IF NOT EXISTS ${qIndex} ON ${qTable} (${qFields})`;
}

async function tableExists(exec: SqlExecutor, tableName: string): Promise<boolean> {
  if (exec.dialect === "sqlite") {
    const res = await exec.query<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [tableName],
    );
    return res.rows.length > 0;
  }
  if (exec.dialect === "postgres") {
    const res = await exec.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = ?",
      [tableName],
    );
    return res.rows.length > 0;
  }
  const res = await exec.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?",
    [tableName],
  );
  return res.rows.length > 0;
}

async function getTableColumns(exec: SqlExecutor, tableName: string): Promise<Set<string>> {
  const cols = new Set<string>();
  if (exec.dialect === "sqlite") {
    const safeTable = quoteIdent(tableName, "sqlite");
    const res = await exec.query<{ name: string }>(`PRAGMA table_info(${safeTable})`);
    for (const row of res.rows) {
      cols.add(row.name);
    }
    return cols;
  }
  if (exec.dialect === "postgres") {
    const res = await exec.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?",
      [tableName],
    );
    for (const row of res.rows) {
      cols.add(row.column_name);
    }
    return cols;
  }
  const res = await exec.query<{ column_name: string }>(
    "SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?",
    [tableName],
  );
  for (const row of res.rows) {
    cols.add(row.column_name);
  }
  return cols;
}

async function getAppliedTrack1Versions(exec: SqlExecutor): Promise<Set<string>> {
  const exists = await tableExists(exec, "_cakebase_migrations");
  if (!exists) return new Set();
  const res = await exec.query<{ version: string }>("SELECT version FROM _cakebase_migrations");
  return new Set(res.rows.map((r) => r.version));
}

export async function getStoredCollections(exec: SqlExecutor): Promise<CollectionSchema[]> {
  const exists = await tableExists(exec, "_cakebase_collections");
  if (!exists) return [];
  const res = await exec.query<{ name: string; schema_json: string }>(
    "SELECT name, schema_json FROM _cakebase_collections ORDER BY name ASC",
  );
  return res.rows.map((r) => JSON.parse(r.schema_json) as CollectionSchema);
}

export async function planMigrations(
  conn: DbConnection,
  collections: CollectionSchema[],
): Promise<MigrationPlan> {
  const applied = await getAppliedTrack1Versions(conn);
  const track1Pending = SYSTEM_MIGRATIONS.filter((m) => !applied.has(m.version)).map(
    (m) => m.version,
  );

  const actions: MigrationAction[] = [];
  const sqlStatements: string[] = [];

  for (const m of SYSTEM_MIGRATIONS) {
    if (!applied.has(m.version)) {
      sqlStatements.push(m.sql);
    }
  }

  for (const rawSchema of collections) {
    const schema = validateCollectionSchema(rawSchema);
    const exists = await tableExists(conn, schema.name);
    if (!exists) {
      const sql = buildCreateTableSql(schema, conn.dialect);
      actions.push({
        kind: "create_table",
        collection: schema.name,
        detail: `Create table ${schema.name}`,
        sql,
      });
      sqlStatements.push(sql);

      // Default tenant_id index
      const tenantIdxName = `idx_${schema.name}_tenant_id`;
      const tenantIdxSql = buildCreateIndexSql(
        schema.name,
        tenantIdxName,
        ["tenant_id"],
        false,
        conn.dialect,
      );
      actions.push({
        kind: "create_index",
        collection: schema.name,
        detail: `Create index ${tenantIdxName}`,
        sql: tenantIdxSql,
      });
      sqlStatements.push(tenantIdxSql);

      if (schema.indexes) {
        for (const idx of schema.indexes) {
          const idxSql = buildCreateIndexSql(
            schema.name,
            idx.name,
            idx.fields,
            Boolean(idx.unique),
            conn.dialect,
          );
          actions.push({
            kind: "create_index",
            collection: schema.name,
            detail: `Create index ${idx.name}`,
            sql: idxSql,
          });
          sqlStatements.push(idxSql);
        }
      }
      continue;
    }

    const existingCols = await getTableColumns(conn, schema.name);
    for (const field of schema.fields) {
      if (!existingCols.has(field.name)) {
        const colSql = buildColumnSql(field, conn.dialect, true);
        const sql = `ALTER TABLE ${quoteIdent(schema.name, conn.dialect)} ADD COLUMN ${colSql}`;
        actions.push({
          kind: "add_column",
          collection: schema.name,
          detail: `Add column ${field.name} (${field.type})`,
          sql,
        });
        sqlStatements.push(sql);
      }
    }
  }

  return {
    dialect: conn.dialect,
    track1Pending,
    actions,
    sqlStatements,
  };
}

export interface ApplyMigrationsOptions {
  backupDir?: string;
  lockDir?: string;
  dryRun?: boolean;
}

export async function applyMigrations(
  conn: DbConnection,
  collections: CollectionSchema[],
  opts?: ApplyMigrationsOptions,
): Promise<MigrationPlan> {
  return withMigrationLock(
    conn,
    `cakebase-migrate-${conn.branch}`,
    async () => {
      const plan = await planMigrations(conn, collections);
      const hasChanges = plan.track1Pending.length > 0 || plan.actions.length > 0;

      if (opts?.dryRun || !hasChanges) {
        return plan;
      }

      if (conn.dialect === "sqlite" && conn.sqliteSet) {
        const backupDir = opts?.backupDir ?? join(conn.sqliteSet.dir, "backups");
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        const backupPath = join(backupDir, `app-pre-migrate-${stamp}.db`);
        vacuumInto(conn.sqliteSet.app, backupPath);
        plan.backupPath = backupPath;
      }

      const now = new Date().toISOString();

      // Apply Track 1 migrations
      for (const m of SYSTEM_MIGRATIONS) {
        if (plan.track1Pending.includes(m.version)) {
          await conn.execute(m.sql);
          await conn.execute(
            "INSERT INTO _cakebase_migrations (version, description, applied_at) VALUES (?, ?, ?)",
            [m.version, m.description, now],
          );
        }
      }

      // Apply Track 2 actions
      for (const action of plan.actions) {
        await conn.execute(action.sql);
      }

      // Upsert stored collection schemas
      for (const rawSchema of collections) {
        const schema = validateCollectionSchema(rawSchema);
        const schemaJson = JSON.stringify(schema);
        const existing = await conn.query<{ name: string }>(
          "SELECT name FROM _cakebase_collections WHERE name = ?",
          [schema.name],
        );
        if (existing.rows.length > 0) {
          await conn.execute(
            "UPDATE _cakebase_collections SET schema_json = ?, updated_at = ? WHERE name = ?",
            [schemaJson, now, schema.name],
          );
        } else {
          await conn.execute(
            "INSERT INTO _cakebase_collections (name, schema_json, updated_at) VALUES (?, ?, ?)",
            [schema.name, schemaJson, now],
          );
        }
      }

      return plan;
    },
    { lockDir: opts?.lockDir },
  );
}

function serializeValue(val: unknown): unknown {
  if (val === undefined) return null;
  if (val !== null && typeof val === "object" && !(val instanceof Uint8Array)) {
    return JSON.stringify(val);
  }
  return val;
}

export async function insertRecord(
  exec: SqlExecutor,
  collection: string,
  tenantId: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const qTable = quoteIdent(collection, exec.dialect);
  const now = new Date().toISOString();
  const id = typeof data.id === "string" && data.id.length > 0 ? data.id : crypto.randomUUID();

  const record: Record<string, unknown> = {
    ...data,
    id,
    tenant_id: tenantId,
    created_at: typeof data.created_at === "string" ? data.created_at : now,
    updated_at: now,
  };

  const keys = Object.keys(record);
  const qCols = keys.map((k) => quoteIdent(k, exec.dialect)).join(", ");
  const placeholders = keys.map(() => "?").join(", ");
  const values = keys.map((k) => serializeValue(record[k]));

  await exec.execute(`INSERT INTO ${qTable} (${qCols}) VALUES (${placeholders})`, values);
  return record;
}

export async function getRecord(
  exec: SqlExecutor,
  collection: string,
  tenantId: string,
  id: string,
): Promise<Record<string, unknown> | null> {
  const qTable = quoteIdent(collection, exec.dialect);
  const res = await exec.query<Record<string, unknown>>(
    `SELECT * FROM ${qTable} WHERE ${quoteIdent("id", exec.dialect)} = ? AND ${quoteIdent("tenant_id", exec.dialect)} = ?`,
    [id, tenantId],
  );
  return res.rows[0] ?? null;
}

export interface ListRecordsOptions {
  limit?: number;
  offset?: number;
  filter?: Record<string, unknown>;
}

export async function listRecords(
  exec: SqlExecutor,
  collection: string,
  tenantId: string,
  opts?: ListRecordsOptions,
): Promise<Record<string, unknown>[]> {
  const qTable = quoteIdent(collection, exec.dialect);
  const whereClauses: string[] = [`${quoteIdent("tenant_id", exec.dialect)} = ?`];
  const params: unknown[] = [tenantId];

  if (opts?.filter) {
    for (const [k, v] of Object.entries(opts.filter)) {
      if (k === "tenant_id") continue; // never allow overriding tenant scope
      whereClauses.push(`${quoteIdent(k, exec.dialect)} = ?`);
      params.push(serializeValue(v));
    }
  }

  let sql = `SELECT * FROM ${qTable} WHERE ${whereClauses.join(" AND ")}`;

  if (typeof opts?.limit === "number") {
    sql += " LIMIT ?";
    params.push(Math.max(0, Math.floor(opts.limit)));
  }
  if (typeof opts?.offset === "number") {
    sql += " OFFSET ?";
    params.push(Math.max(0, Math.floor(opts.offset)));
  }

  const res = await exec.query<Record<string, unknown>>(sql, params);
  return res.rows;
}

export async function updateRecord(
  exec: SqlExecutor,
  collection: string,
  tenantId: string,
  id: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const qTable = quoteIdent(collection, exec.dialect);
  const safePatch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === "id" || k === "tenant_id" || k === "created_at") continue;
    safePatch[k] = v;
  }
  safePatch.updated_at = new Date().toISOString();

  const keys = Object.keys(safePatch);
  const setSql = keys.map((k) => `${quoteIdent(k, exec.dialect)} = ?`).join(", ");
  const values = keys.map((k) => serializeValue(safePatch[k]));
  values.push(id, tenantId);

  await exec.execute(
    `UPDATE ${qTable} SET ${setSql} WHERE ${quoteIdent("id", exec.dialect)} = ? AND ${quoteIdent("tenant_id", exec.dialect)} = ?`,
    values,
  );

  return getRecord(exec, collection, tenantId, id);
}

export async function deleteRecord(
  exec: SqlExecutor,
  collection: string,
  tenantId: string,
  id: string,
): Promise<boolean> {
  const qTable = quoteIdent(collection, exec.dialect);
  const res = await exec.execute(
    `DELETE FROM ${qTable} WHERE ${quoteIdent("id", exec.dialect)} = ? AND ${quoteIdent("tenant_id", exec.dialect)} = ?`,
    [id, tenantId],
  );
  return res.rowCount > 0;
}
