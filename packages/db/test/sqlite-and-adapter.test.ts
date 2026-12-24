import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDbConnection,
  createExternalConnection,
  getExternalConnector,
  openThreeFileSqlite,
  registerExternalConnector,
  translatePlaceholders,
  vacuumInto,
  validateBranchName,
} from "../src/index.ts";
import type { SqlExecutor } from "../src/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "cakebase-db-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("validateBranchName", () => {
  test("accepts valid branch names", () => {
    expect(validateBranchName("main")).toBe("main");
    expect(validateBranchName("feature_1-test")).toBe("feature_1-test");
    expect(validateBranchName("a".repeat(63))).toBe("a".repeat(63));
  });

  test("rejects traversal, empty, spaces, and overly long names", () => {
    expect(() => validateBranchName("")).toThrow();
    expect(() => validateBranchName("../etc")).toThrow();
    expect(() => validateBranchName("a/b")).toThrow();
    expect(() => validateBranchName("has space")).toThrow();
    expect(() => validateBranchName("a".repeat(64))).toThrow();
  });
});

describe("openThreeFileSqlite & vacuumInto", () => {
  test("creates app.db, queue.db, logs.db in WAL mode on real temp dir", () => {
    const dir = makeTempDir();
    const set = openThreeFileSqlite(dir, "main");
    try {
      expect(existsSync(join(set.dir, "app.db"))).toBe(true);
      expect(existsSync(join(set.dir, "queue.db"))).toBe(true);
      expect(existsSync(join(set.dir, "logs.db"))).toBe(true);

      for (const db of [set.app, set.queue, set.logs]) {
        const mode = db.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
        expect(mode?.journal_mode?.toLowerCase()).toBe("wal");
        const fk = db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys;").get();
        expect(fk?.foreign_keys).toBe(1);
      }

      set.app.run("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);");
      set.app.run("INSERT INTO items (name) VALUES ('hello');");
      set.checkpointAll();

      const backupPath = join(dir, "backups", "app-backup.db");
      vacuumInto(set.app, backupPath);
      expect(existsSync(backupPath)).toBe(true);

      const verify = new Database(backupPath, { readonly: true });
      try {
        const row = verify.query<{ name: string }, []>("SELECT name FROM items").get();
        expect(row?.name).toBe("hello");
      } finally {
        verify.close();
      }
    } finally {
      set.close();
    }
  });
});

describe("translatePlaceholders", () => {
  test("leaves sqlite and mysql unchanged", () => {
    const sql = "SELECT * FROM users WHERE id = ? AND active = ?";
    expect(translatePlaceholders(sql, "sqlite")).toBe(sql);
    expect(translatePlaceholders(sql, "mysql")).toBe(sql);
  });

  test("converts ? to $1, $2... on postgres ignoring quotes and comments", () => {
    const sql = `
      -- comment with ? inside
      SELECT "col?" FROM t
      WHERE a = ? /* block ? comment */
        AND b = 'is this a question?'
        AND c = 'it''s still ? quoted'
        AND d = ?
    `;
    const translated = translatePlaceholders(sql, "postgres");
    expect(translated).toContain("WHERE a = $1");
    expect(translated).toContain("AND d = $2");
    expect(translated).toContain("-- comment with ? inside");
    expect(translated).toContain('SELECT "col?" FROM t');
    expect(translated).toContain("/* block ? comment */");
    expect(translated).toContain("'is this a question?'");
    expect(translated).toContain("'it''s still ? quoted'");
    expect(translated).not.toContain("$3");
  });
});

describe("SQLite DbConnection", () => {
  test("converts boolean and undefined params and serializes transactions", async () => {
    const dir = makeTempDir();
    const conn = await createDbConnection({ dataDir: dir, branch: "main" });
    try {
      expect(await conn.ping()).toBe(true);
      await conn.execute("CREATE TABLE flags (id TEXT PRIMARY KEY, active INTEGER, note TEXT)");
      await conn.execute("INSERT INTO flags (id, active, note) VALUES (?, ?, ?)", [
        "1",
        true,
        undefined,
      ]);
      const res = await conn.query<{ id: string; active: number; note: string | null }>(
        "SELECT * FROM flags WHERE id = ?",
        ["1"],
      );
      expect(res.rows[0]).toEqual({ id: "1", active: 1, note: null });

      // Transaction rollback
      await expect(
        conn.transaction(async (tx) => {
          await tx.execute("INSERT INTO flags (id, active, note) VALUES (?, ?, ?)", [
            "2",
            false,
            "temp",
          ]);
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");

      const afterRollback = await conn.query("SELECT * FROM flags WHERE id = ?", ["2"]);
      expect(afterRollback.rows.length).toBe(0);
    } finally {
      await conn.close();
    }
  });
});

describe("External connectors registry", () => {
  test("registers and invokes mssql/oracle connector factories", async () => {
    const fakeExecutor: SqlExecutor = {
      dialect: "postgres",
      async query<T = Record<string, unknown>>() {
        return { rows: [{ ok: 1 }] as T[], rowCount: 1 };
      },
      async execute() {
        return { rows: [], rowCount: 0 };
      },
      async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>) {
        return fn(fakeExecutor);
      },
    };

    registerExternalConnector("mssql", () => fakeExecutor);
    expect(getExternalConnector("mssql")).toBeDefined();

    const ext = await createExternalConnection("mssql", { server: "localhost" });
    const res = await ext.query<{ ok: number }>("SELECT 1 AS ok");
    expect(res.rows[0]?.ok).toBe(1);

    await expect(createExternalConnection("oracle", {})).rejects.toThrow(
      /No external connector registered/,
    );
  });
});
