import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyMigrations,
  createDbConnection,
  deleteRecord,
  getRecord,
  getStoredCollections,
  insertRecord,
  listRecords,
  listTrappedOutbound,
  loadCollectionSchemasFromDir,
  parseCollectionSchema,
  planMigrations,
  recordTrappedOutbound,
  SYSTEM_MIGRATIONS,
  updateRecord,
  withMigrationLock,
} from "../src/index.ts";
import type { CollectionSchema } from "../src/index.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix = "cakebase-mig-test-"): string {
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

describe("withMigrationLock", () => {
  test("serializes concurrent SQLite callers", async () => {
    const dir = makeTempDir();
    const lockDir = join(dir, "locks");
    const conn = await createDbConnection({ dataDir: dir, branch: "main" });
    try {
      const events: string[] = [];
      await Promise.all([
        withMigrationLock(
          conn,
          "test-lock",
          async () => {
            events.push("start-1");
            await Bun.sleep(40);
            events.push("end-1");
          },
          { lockDir },
        ),
        withMigrationLock(
          conn,
          "test-lock",
          async () => {
            events.push("start-2");
            await Bun.sleep(10);
            events.push("end-2");
          },
          { lockDir },
        ),
      ]);

      // Either 1 finishes before 2 starts, or 2 finishes before 1 starts
      const firstEnd = events.indexOf(events[0] === "start-1" ? "end-1" : "end-2");
      expect(firstEnd).toBe(1);
    } finally {
      await conn.close();
    }
  });

  test("recovers from stale lockfile", async () => {
    const dir = makeTempDir();
    const lockDir = join(dir, "locks");
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(
      join(lockDir, "stale-key.lock"),
      JSON.stringify({ pid: 999999, createdAt: Date.now() - 60_000, lockKey: "stale-key" }),
    );

    const conn = await createDbConnection({ dataDir: dir, branch: "main" });
    try {
      const value = await withMigrationLock(conn, "stale-key", async () => "recovered", {
        lockDir,
        staleTtlMs: 1_000,
      });
      expect(value).toBe("recovered");
    } finally {
      await conn.close();
    }
  });
});

describe("2-track migrations & schema parsing", () => {
  test("parses JSON and TOML collection schemas from directory", async () => {
    const dir = makeTempDir();
    const schemaDir = join(dir, "collections");
    mkdirSync(schemaDir, { recursive: true });

    writeFileSync(
      join(schemaDir, "posts.json"),
      JSON.stringify({
        name: "posts",
        fields: [
          { name: "title", type: "text", required: true },
          { name: "views", type: "integer", defaultValue: 0 },
        ],
        indexes: [{ name: "idx_posts_title", fields: ["title"] }],
      }),
    );

    writeFileSync(
      join(schemaDir, "users.toml"),
      `name = "users"
mcpExpose = true

[[fields]]
name = "email"
type = "text"
required = true
unique = true

[[fields]]
name = "meta"
type = "json"
`,
    );

    const loaded = await loadCollectionSchemasFromDir(schemaDir);
    expect(loaded.length).toBe(2);
    expect(loaded[0].name).toBe("posts");
    expect(loaded[1].name).toBe("users");
    expect(loaded[1].mcpExpose).toBe(true);

    expect(await loadCollectionSchemasFromDir(join(dir, "nonexistent"))).toEqual([]);
    expect(() => parseCollectionSchema('{"name":"bad-name","fields":[]}', "json")).toThrow();
  });

  test("dry-run plan, pre-migration backup, idempotent re-run, and ALTER TABLE ADD COLUMN", async () => {
    const dir = makeTempDir();
    const backupDir = join(dir, "backups");
    const conn = await createDbConnection({ dataDir: dir, branch: "main" });
    try {
      const v1: CollectionSchema[] = [
        {
          name: "tasks",
          fields: [
            { name: "title", type: "text", required: true },
            { name: "done", type: "boolean", defaultValue: false },
            { name: "payload", type: "json" },
          ],
        },
      ];

      // Dry run does not mutate DB
      const dryPlan = await applyMigrations(conn, v1, { backupDir, dryRun: true });
      expect(dryPlan.track1Pending.length).toBe(SYSTEM_MIGRATIONS.length);
      expect(dryPlan.actions.some((a) => a.kind === "create_table")).toBe(true);
      expect(dryPlan.backupPath).toBeUndefined();

      // Apply v1
      const appliedV1 = await applyMigrations(conn, v1, { backupDir });
      expect(appliedV1.backupPath).toBeDefined();
      expect(existsSync(appliedV1.backupPath!)).toBe(true);

      // Idempotent re-run produces no actions and no backup
      const rerun = await applyMigrations(conn, v1, { backupDir });
      expect(rerun.track1Pending).toEqual([]);
      expect(rerun.actions).toEqual([]);
      expect(rerun.backupPath).toBeUndefined();

      // Evolve schema -> ALTER TABLE ADD COLUMN
      const v2: CollectionSchema[] = [
        {
          name: "tasks",
          fields: [
            { name: "title", type: "text", required: true },
            { name: "done", type: "boolean", defaultValue: false },
            { name: "payload", type: "json" },
            { name: "priority", type: "integer", defaultValue: 1 },
          ],
        },
      ];

      const planV2 = await planMigrations(conn, v2);
      expect(planV2.actions.length).toBe(1);
      expect(planV2.actions[0].kind).toBe("add_column");
      expect(planV2.actions[0].detail).toContain("priority");

      await applyMigrations(conn, v2, { backupDir });
      const stored = await getStoredCollections(conn);
      expect(stored[0].fields.some((f) => f.name === "priority")).toBe(true);
    } finally {
      await conn.close();
    }
  });
});

describe("Collection CRUD with tenant isolation", () => {
  test("insert, get, list, update, delete enforce tenant_id", async () => {
    const dir = makeTempDir();
    const conn = await createDbConnection({ dataDir: dir, branch: "main" });
    try {
      await applyMigrations(conn, [
        {
          name: "notes",
          fields: [
            { name: "title", type: "text", required: true },
            { name: "tags", type: "json" },
          ],
        },
      ]);

      const n1 = await insertRecord(conn, "notes", "tenant-a", {
        title: "Alpha",
        tags: ["one"],
      });
      const n2 = await insertRecord(conn, "notes", "tenant-b", {
        title: "Beta",
        tags: ["two"],
      });

      const id1 = n1.id as string;
      const id2 = n2.id as string;

      // Cross-tenant get is null
      expect(await getRecord(conn, "notes", "tenant-a", id1)).not.toBeNull();
      expect(await getRecord(conn, "notes", "tenant-a", id2)).toBeNull();

      // List returns only matching tenant
      const listA = await listRecords(conn, "notes", "tenant-a");
      expect(listA.length).toBe(1);
      expect(listA[0].title).toBe("Alpha");

      // Update respects tenant scope
      expect(await updateRecord(conn, "notes", "tenant-b", id1, { title: "Hacked" })).toBeNull();
      const updated = await updateRecord(conn, "notes", "tenant-a", id1, { title: "Alpha v2" });
      expect(updated?.title).toBe("Alpha v2");

      // Delete respects tenant scope
      expect(await deleteRecord(conn, "notes", "tenant-b", id1)).toBe(false);
      expect(await deleteRecord(conn, "notes", "tenant-a", id1)).toBe(true);
      expect(await getRecord(conn, "notes", "tenant-a", id1)).toBeNull();
    } finally {
      await conn.close();
    }
  });
});

describe("Branch outbound sink", () => {
  test("records and filters trapped outbound email/webhook events", async () => {
    const dir = makeTempDir();
    const conn = await createDbConnection({ dataDir: dir, branch: "main" });
    try {
      await applyMigrations(conn, []);
      await recordTrappedOutbound(conn, {
        branch: "preview-1",
        tenantId: "t1",
        kind: "email",
        recipient: "alice@example.com",
        subject: "Welcome",
        payload: { body: "Hi Alice" },
      });
      await recordTrappedOutbound(conn, {
        branch: "preview-1",
        tenantId: "t1",
        kind: "webhook",
        recipient: "https://example.com/hook",
        payload: { event: "created" },
      });

      const all = await listTrappedOutbound(conn, { branch: "preview-1" });
      expect(all.length).toBe(2);

      const emails = await listTrappedOutbound(conn, { branch: "preview-1", kind: "email" });
      expect(emails.length).toBe(1);
      expect(emails[0].subject).toBe("Welcome");
      expect(emails[0].payload).toEqual({ body: "Hi Alice" });
    } finally {
      await conn.close();
    }
  });
});
