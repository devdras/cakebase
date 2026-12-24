import { SQL } from "bun";
import type { Database, SQLQueryBindings } from "bun:sqlite";
import { openThreeFileSqlite } from "./sqlite-manager.ts";
import type {
  DbConnection,
  DbDialect,
  ExternalConnectorFactory,
  SqlExecutor,
  SqlQueryResult,
  ThreeFileSqliteSet,
} from "./types.ts";

/**
 * Quote- and comment-aware placeholder translator.
 * Converts `?` placeholders to `$1, $2, ...` for PostgreSQL.
 */
export function translatePlaceholders(sql: string, dialect: DbDialect): string {
  if (dialect !== "postgres") {
    return sql;
  }

  let out = "";
  let i = 0;
  let paramIndex = 1;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Single-line comment: -- ... \n
    if (ch === "-" && next === "-") {
      out += "--";
      i += 2;
      while (i < len && sql[i] !== "\n") {
        out += sql[i];
        i++;
      }
      continue;
    }

    // Block comment: /* ... */
    if (ch === "/" && next === "*") {
      out += "/*";
      i += 2;
      while (i < len) {
        if (sql[i] === "*" && sql[i + 1] === "/") {
          out += "*/";
          i += 2;
          break;
        }
        out += sql[i];
        i++;
      }
      continue;
    }

    // Single-quoted string literal ('...' with '' escape)
    if (ch === "'") {
      out += "'";
      i++;
      while (i < len) {
        const c = sql[i];
        out += c;
        i++;
        if (c === "'") {
          if (sql[i] === "'") {
            out += "'";
            i++;
          } else {
            break;
          }
        }
      }
      continue;
    }

    // Double-quoted identifier ("..." with "" escape)
    if (ch === '"') {
      out += '"';
      i++;
      while (i < len) {
        const c = sql[i];
        out += c;
        i++;
        if (c === '"') {
          if (sql[i] === '"') {
            out += '"';
            i++;
          } else {
            break;
          }
        }
      }
      continue;
    }

    if (ch === "?") {
      out += `$${paramIndex++}`;
      i++;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

export function inferDialectFromUrl(url: string): DbDialect {
  const lower = url.toLowerCase();
  if (lower.startsWith("postgres://") || lower.startsWith("postgresql://")) {
    return "postgres";
  }
  if (lower.startsWith("mysql://") || lower.startsWith("mysql2://")) {
    return "mysql";
  }
  return "sqlite";
}

function normalizeSqliteParams(params?: unknown[]): SQLQueryBindings[] {
  if (!params || params.length === 0) return [];
  return params.map((p): SQLQueryBindings => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (
      typeof p === "string" ||
      typeof p === "number" ||
      typeof p === "bigint" ||
      p instanceof Uint8Array
    ) {
      return p;
    }
    return JSON.stringify(p);
  });
}

function createSqliteExecutor(
  db: Database,
  inTransaction: boolean,
  withTxLock: <T>(fn: () => Promise<T>) => Promise<T>,
): SqlExecutor {
  const exec: SqlExecutor = {
    dialect: "sqlite",
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<SqlQueryResult<T>> {
      const normalized = normalizeSqliteParams(params);
      const rows = db.query<T, SQLQueryBindings[]>(sql).all(...normalized);
      return { rows, rowCount: rows.length };
    },
    async execute(sql: string, params?: unknown[]): Promise<SqlQueryResult<never>> {
      const normalized = normalizeSqliteParams(params);
      const stmt = db.prepare(sql);
      const res = stmt.run(...normalized);
      return {
        rows: [],
        rowCount: res.changes,
        lastInsertRowid: res.lastInsertRowid,
      };
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      if (inTransaction) {
        return fn(exec);
      }
      return withTxLock(async () => {
        db.run("BEGIN IMMEDIATE;");
        const txExec = createSqliteExecutor(db, true, withTxLock);
        try {
          const result = await fn(txExec);
          db.run("COMMIT;");
          return result;
        } catch (err) {
          try {
            db.run("ROLLBACK;");
          } catch {
            // ignore rollback error if connection already closed
          }
          throw err;
        }
      });
    },
  };
  return exec;
}

function createSqliteConnection(
  sqliteSet: ThreeFileSqliteSet,
  branch: string,
  ownsSqliteSet: boolean,
): DbConnection {
  let txChain: Promise<void> = Promise.resolve();
  const withTxLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    const prev = txChain;
    let release!: () => void;
    txChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const base = createSqliteExecutor(sqliteSet.app, false, withTxLock);

  return {
    dialect: "sqlite",
    branch,
    sqliteSet,
    query: base.query.bind(base),
    execute: base.execute.bind(base),
    transaction: base.transaction.bind(base),
    async ping(): Promise<boolean> {
      try {
        await base.query("SELECT 1 AS ok");
        return true;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      if (ownsSqliteSet) {
        sqliteSet.close();
      }
    },
  };
}

interface BunSqlResultLike<T = Record<string, unknown>> extends Array<T> {
  count?: number;
  lastInsertRowid?: number | bigint | null;
}

function normalizeBunSqlParams(params?: unknown[]): unknown[] {
  if (!params || params.length === 0) return [];
  return params.map((p) => (p === undefined ? null : p));
}

function createBunSqlExecutor(
  client: SQL,
  dialect: DbDialect,
  inTransaction: boolean,
): SqlExecutor {
  const exec: SqlExecutor = {
    dialect,
    async query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[],
    ): Promise<SqlQueryResult<T>> {
      const translated = translatePlaceholders(sql, dialect);
      const raw = (await client.unsafe(
        translated,
        normalizeBunSqlParams(params),
      )) as BunSqlResultLike<T>;
      const rows = Array.isArray(raw) ? Array.from(raw) : [];
      const rowCount = typeof raw?.count === "number" ? raw.count : rows.length;
      return {
        rows,
        rowCount,
        lastInsertRowid: raw?.lastInsertRowid ?? null,
      };
    },
    async execute(sql: string, params?: unknown[]): Promise<SqlQueryResult<never>> {
      const translated = translatePlaceholders(sql, dialect);
      const raw = (await client.unsafe(
        translated,
        normalizeBunSqlParams(params),
      )) as BunSqlResultLike<never>;
      const rowCount = typeof raw?.count === "number" ? raw.count : 0;
      return {
        rows: [],
        rowCount,
        lastInsertRowid: raw?.lastInsertRowid ?? null,
      };
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      if (inTransaction) {
        return fn(exec);
      }
      return client.begin(async (tx) => {
        const txExec = createBunSqlExecutor(tx as unknown as SQL, dialect, true);
        return fn(txExec);
      });
    },
  };
  return exec;
}

export interface CreateDbConnectionOptions {
  dialect?: DbDialect;
  url?: string;
  dataDir?: string;
  branch?: string;
  sqliteSet?: ThreeFileSqliteSet;
}

export async function createDbConnection(opts: CreateDbConnectionOptions): Promise<DbConnection> {
  const branch = opts.branch ?? "main";

  if (opts.sqliteSet) {
    return createSqliteConnection(opts.sqliteSet, branch, false);
  }

  if (opts.url) {
    const dialect = opts.dialect ?? inferDialectFromUrl(opts.url);
    const client = new SQL(opts.url);
    const base = createBunSqlExecutor(client, dialect, false);
    return {
      dialect,
      branch,
      query: base.query.bind(base),
      execute: base.execute.bind(base),
      transaction: base.transaction.bind(base),
      async ping(): Promise<boolean> {
        try {
          await base.query("SELECT 1 AS ok");
          return true;
        } catch {
          return false;
        }
      },
      async close(): Promise<void> {
        await client.close();
      },
    };
  }

  if (opts.dataDir) {
    const sqliteSet = openThreeFileSqlite(opts.dataDir, branch);
    return createSqliteConnection(sqliteSet, branch, true);
  }

  throw new Error("createDbConnection requires one of: sqliteSet, url, or dataDir");
}

const externalConnectors = new Map<"mssql" | "oracle", ExternalConnectorFactory>();

export function registerExternalConnector(
  kind: "mssql" | "oracle",
  factory: ExternalConnectorFactory,
): void {
  externalConnectors.set(kind, factory);
}

export function getExternalConnector(
  kind: "mssql" | "oracle",
): ExternalConnectorFactory | undefined {
  return externalConnectors.get(kind);
}

export async function createExternalConnection(
  kind: "mssql" | "oracle",
  config: Record<string, unknown>,
): Promise<SqlExecutor> {
  const factory = externalConnectors.get(kind);
  if (!factory) {
    throw new Error(
      `No external connector registered for "${kind}". Call registerExternalConnector("${kind}", factory) first.`,
    );
  }
  return factory(config);
}
