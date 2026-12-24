import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyMigrations,
  BranchManager,
  BranchPool,
  createDbConnection,
  insertRecord,
  listRecords,
  NeonBranchDriver,
  withMigrationLock,
} from "../src/index.ts";
import type { CollectionSchema } from "../src/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "cakebase-branch-test-"): string {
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

describe("BranchPool LRU & idle TTL", () => {
  test("evicts least recently used entry when exceeding maxOpen", async () => {
    const evicted: string[] = [];
    const pool = new BranchPool<string>({
      maxOpen: 2,
      idleTtlMs: 60_000,
      factory: async (b) => `conn:${b}`,
      onEvict: (b) => {
        evicted.push(b);
      },
    });

    await pool.get("a");
    await pool.get("b");
    // Touch "a" so "b" becomes LRU
    await pool.get("a");
    await pool.get("c");

    expect(evicted).toEqual(["b"]);
    expect(pool.keys()).toEqual(["a", "c"]);
    await pool.closeAll();
    expect(pool.size).toBe(0);
  });

  test("prunes entries exceeding idleTtlMs", async () => {
    const evicted: string[] = [];
    const pool = new BranchPool<string>({
      maxOpen: 5,
      idleTtlMs: 50,
      factory: async (b) => b,
      onEvict: (b) => {
        evicted.push(b);
      },
    });

    await pool.get("old");
    const pruned = await pool.pruneIdle(Date.now() + 100);
    expect(pruned).toEqual(["old"]);
    expect(evicted).toEqual(["old"]);
    expect(pool.size).toBe(0);
  });
});

describe("BranchManager (SQLite CoW & vacuum fallback)", () => {
  test("creates isolated branch, diffs schemas, refuses deleting main, and deletes branch", async () => {
    const dir = makeTempDir();
    const mgr = new BranchManager({ dataDir: dir });
    try {
      await mgr.initMain();
      const mainConn = await mgr.getConnection("main");
      const baseSchema: CollectionSchema[] = [
        {
          name: "projects",
          fields: [{ name: "name", type: "text", required: true }],
        },
      ];
      await applyMigrations(mainConn, baseSchema);
      await insertRecord(mainConn, "projects", "t1", { name: "Main Project" });

      const preview = await mgr.createBranch("preview-1", "main");
      expect(["sqlite-ficlone", "sqlite-vacuum"]).toContain(preview.strategy);

      // Verify data was cloned into preview-1
      const previewConn = await mgr.getConnection("preview-1");
      const previewRowsBefore = await listRecords(previewConn, "projects", "t1");
      expect(previewRowsBefore.length).toBe(1);
      expect(previewRowsBefore[0].name).toBe("Main Project");

      // Mutate data and schema only on preview-1
      await insertRecord(previewConn, "projects", "t1", { name: "Preview Only" });
      await applyMigrations(previewConn, [
        {
          name: "projects",
          fields: [
            { name: "name", type: "text", required: true },
            { name: "status", type: "text", defaultValue: "draft" },
          ],
        },
        {
          name: "comments",
          fields: [{ name: "body", type: "text", required: true }],
        },
      ]);

      // Main remains isolated
      const mainRowsAfter = await listRecords(mainConn, "projects", "t1");
      expect(mainRowsAfter.length).toBe(1);

      // Diff reports added collection and added field
      const diff = await mgr.diffBranches("main", "preview-1");
      expect(diff.addedCollections).toEqual(["comments"]);
      expect(diff.removedCollections).toEqual([]);
      expect(diff.changedCollections.length).toBe(1);
      expect(diff.changedCollections[0].name).toBe("projects");
      expect(diff.changedCollections[0].addedFields).toEqual(["status"]);

      // Refuses deleting main
      await expect(mgr.deleteBranch("main")).rejects.toThrow(/main/);

      // Delete preview-1
      await mgr.deleteBranch("preview-1");
      const list = await mgr.listBranches();
      expect(list.map((b) => b.name)).toEqual(["main"]);
    } finally {
      await mgr.closeAll();
    }
  });

  test("supports explicit vacuum fallback copyMode", async () => {
    const dir = makeTempDir();
    const mgr = new BranchManager({ dataDir: dir, copyMode: "vacuum" });
    try {
      await mgr.initMain();
      const mainConn = await mgr.getConnection("main");
      await applyMigrations(mainConn, [
        { name: "items", fields: [{ name: "label", type: "text" }] },
      ]);
      await insertRecord(mainConn, "items", "t1", { label: "vacuumed" });

      const branch = await mgr.createBranch("vac-1", "main");
      expect(branch.strategy).toBe("sqlite-vacuum");

      const bConn = await mgr.getConnection("vac-1");
      const rows = await listRecords(bConn, "items", "t1");
      expect(rows[0].label).toBe("vacuumed");
    } finally {
      await mgr.closeAll();
    }
  });
});

describe("NeonBranchDriver", () => {
  test("calls Neon REST endpoints using injected fetch", async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch = async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method, body });

      if (method === "POST") {
        return new Response(
          JSON.stringify({ branch: { id: "br-123", name: "preview-1" } }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (method === "GET") {
        return new Response(
          JSON.stringify({ branches: [{ id: "br-123", name: "preview-1" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("{}", { status: 200 });
    };

    const driver = new NeonBranchDriver({
      apiKey: "neon-test-key",
      projectId: "proj-1",
      baseUrl: "https://neon.example.test/api/v2",
      fetchImpl: mockFetch,
    });

    const created = await driver.createBranch("preview-1", "br-main");
    expect(created.id).toBe("br-123");

    const listed = await driver.listBranches();
    expect(listed.length).toBe(1);

    await driver.deleteBranch("br-123");
    expect(calls.length).toBe(3);
    expect(calls[0].method).toBe("POST");
    expect(calls[1].method).toBe("GET");
    expect(calls[2].method).toBe("DELETE");
  });
});

const pgUrl = process.env.TEST_POSTGRES_URL;
describe.skipIf(!pgUrl)("Live Postgres integration", () => {
  test("Bun.SQL adapter, Track 1+2 migrations, advisory lock, and CRUD", async () => {
    const conn = await createDbConnection({ url: pgUrl, dialect: "postgres", branch: "main" });
    const tableName = `cb_pg_test_${Date.now()}`;
    try {
      expect(await conn.ping()).toBe(true);
      await withMigrationLock(conn, `lock-${tableName}`, async () => {
        await applyMigrations(conn, [
          {
            name: tableName,
            fields: [
              { name: "title", type: "text", required: true },
              { name: "active", type: "boolean", defaultValue: true },
            ],
          },
        ]);
      });

      const created = await insertRecord(conn, tableName, "tenant-pg", {
        title: "Hello PG",
        active: true,
      });
      const rows = await listRecords(conn, tableName, "tenant-pg");
      expect(rows.some((r) => r.id === created.id)).toBe(true);
    } finally {
      await conn.execute(`DROP TABLE IF EXISTS "${tableName}"`).catch(() => {});
      await conn.close();
    }
  });
});
