import { constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { createDbConnection, inferDialectFromUrl } from "./adapter.ts";
import { BranchPool } from "./branch-pool.ts";
import { applyMigrations, getStoredCollections } from "./migrations.ts";
import { getBranchDir, openThreeFileSqlite, validateBranchName, vacuumInto } from "./sqlite-manager.ts";
import type {
  BranchInfo,
  CollectionSchema,
  CollectionSchemaChange,
  DbConnection,
  DbDialect,
  SchemaDiff,
  ThreeFileSqliteSet,
} from "./types.ts";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface NeonBranchDriverOptions {
  apiKey: string;
  projectId: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

export interface NeonBranchRecord {
  id: string;
  name: string;
  parent_id?: string | null;
  created_at?: string;
}

export class NeonBranchDriver {
  private readonly apiKey: string;
  private readonly projectId: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(opts: NeonBranchDriverOptions) {
    this.apiKey = opts.apiKey;
    this.projectId = opts.projectId;
    this.baseUrl = (opts.baseUrl ?? "https://console.neon.tech/api/v2").replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    };
  }

  async createBranch(name: string, parentBranchId?: string): Promise<NeonBranchRecord> {
    const body: { branch: { name: string; parent_id?: string } } = {
      branch: { name },
    };
    if (parentBranchId) {
      body.branch.parent_id = parentBranchId;
    }

    const res = await this.fetchImpl(`${this.baseUrl}/projects/${this.projectId}/branches`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Neon createBranch failed (${res.status}): ${text}`);
    }
    const json = (await res.json()) as { branch: NeonBranchRecord };
    return json.branch;
  }

  async deleteBranch(branchId: string): Promise<void> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/projects/${this.projectId}/branches/${branchId}`,
      {
        method: "DELETE",
        headers: this.headers(),
      },
    );
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Neon deleteBranch failed (${res.status}): ${text}`);
    }
  }

  async listBranches(): Promise<NeonBranchRecord[]> {
    const res = await this.fetchImpl(`${this.baseUrl}/projects/${this.projectId}/branches`, {
      method: "GET",
      headers: this.headers(),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Neon listBranches failed (${res.status}): ${text}`);
    }
    const json = (await res.json()) as { branches: NeonBranchRecord[] };
    return json.branches;
  }
}

export interface BranchManagerOptions {
  dataDir: string;
  dialect?: DbDialect;
  url?: string;
  maxOpenBranches?: number;
  idleTtlMs?: number;
  neonConfig?: NeonBranchDriverOptions;
  copyMode?: "auto" | "vacuum";
  postgresBranchStrategy?: "schema" | "template";
}

function diffCollectionSchemas(a: CollectionSchema, b: CollectionSchema): CollectionSchemaChange | null {
  const fieldsA = new Map(a.fields.map((f) => [f.name, f]));
  const fieldsB = new Map(b.fields.map((f) => [f.name, f]));

  const addedFields: string[] = [];
  const removedFields: string[] = [];
  const changedFields: string[] = [];

  for (const [name, fb] of fieldsB) {
    const fa = fieldsA.get(name);
    if (!fa) {
      addedFields.push(name);
    } else if (JSON.stringify(fa) !== JSON.stringify(fb)) {
      changedFields.push(name);
    }
  }
  for (const name of fieldsA.keys()) {
    if (!fieldsB.has(name)) {
      removedFields.push(name);
    }
  }

  if (addedFields.length === 0 && removedFields.length === 0 && changedFields.length === 0) {
    return null;
  }
  return {
    name: a.name,
    addedFields: addedFields.sort(),
    removedFields: removedFields.sort(),
    changedFields: changedFields.sort(),
  };
}

function withSearchPathUrl(baseUrl: string, schemaName: string): string {
  const parsed = new URL(baseUrl);
  parsed.searchParams.set("options", `-c search_path=${schemaName}`);
  return parsed.toString();
}

export class BranchManager {
  readonly dataDir: string;
  readonly dialect: DbDialect;
  private readonly url?: string;
  private readonly copyMode: "auto" | "vacuum";
  private readonly postgresBranchStrategy: "schema" | "template";
  private readonly neonDriver?: NeonBranchDriver;
  private readonly metadataPath: string;
  private readonly branches = new Map<string, BranchInfo>();
  private readonly pool: BranchPool<DbConnection>;

  constructor(opts: BranchManagerOptions) {
    this.dataDir = opts.dataDir;
    this.url = opts.url;
    this.dialect = opts.dialect ?? (opts.url ? inferDialectFromUrl(opts.url) : "sqlite");
    this.copyMode = opts.copyMode ?? "auto";
    this.postgresBranchStrategy = opts.postgresBranchStrategy ?? "schema";
    if (opts.neonConfig) {
      this.neonDriver = new NeonBranchDriver(opts.neonConfig);
    }
    this.metadataPath = join(this.dataDir, "branches.json");

    this.loadMetadata();

    this.pool = new BranchPool<DbConnection>({
      maxOpen: opts.maxOpenBranches ?? 16,
      idleTtlMs: opts.idleTtlMs ?? 5 * 60 * 1000,
      factory: async (branch) => this.openBranchConnection(branch),
      onEvict: async (_branch, conn) => {
        await conn.close();
      },
    });
  }

  private loadMetadata(): void {
    if (!existsSync(this.metadataPath)) return;
    try {
      const raw = readFileSync(this.metadataPath, "utf8");
      const list = JSON.parse(raw) as BranchInfo[];
      for (const info of list) {
        this.branches.set(info.name, info);
      }
    } catch {
      // Ignore corrupt metadata file on cold start
    }
  }

  private saveMetadata(): void {
    mkdirSync(this.dataDir, { recursive: true });
    const list = Array.from(this.branches.values()).sort((a, b) => a.name.localeCompare(b.name));
    writeFileSync(this.metadataPath, JSON.stringify(list, null, 2));
  }

  private async openBranchConnection(branch: string): Promise<DbConnection> {
    const safeBranch = validateBranchName(branch);
    const info = this.branches.get(safeBranch);

    if (this.dialect === "sqlite" && !this.url) {
      const sqliteSet = openThreeFileSqlite(this.dataDir, safeBranch);
      return createDbConnection({
        dialect: "sqlite",
        branch: safeBranch,
        sqliteSet,
      });
    }

    if (this.dialect === "postgres" && this.url) {
      const targetUrl =
        info?.schemaName && safeBranch !== "main"
          ? withSearchPathUrl(this.url, info.schemaName)
          : this.url;
      return createDbConnection({
        dialect: "postgres",
        branch: safeBranch,
        url: targetUrl,
      });
    }

    return createDbConnection({
      dialect: this.dialect,
      branch: safeBranch,
      url: this.url,
    });
  }

  async initMain(): Promise<BranchInfo> {
    mkdirSync(this.dataDir, { recursive: true });
    let info = this.branches.get("main");
    if (!info) {
      info = {
        name: "main",
        parentBranch: null,
        createdAt: new Date().toISOString(),
        strategy: "primary",
        path: this.dialect === "sqlite" && !this.url ? getBranchDir(this.dataDir, "main") : undefined,
      };
      this.branches.set("main", info);
      this.saveMetadata();
    }
    const conn = await this.getConnection("main");
    await applyMigrations(conn, []);
    return info;
  }

  async listBranches(): Promise<BranchInfo[]> {
    return Array.from(this.branches.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getConnection(branch: string): Promise<DbConnection> {
    const safeBranch = validateBranchName(branch);
    if (!this.branches.has(safeBranch)) {
      throw new Error(`Branch "${safeBranch}" does not exist`);
    }
    return this.pool.get(safeBranch);
  }

  async getSqliteSet(branch: string): Promise<ThreeFileSqliteSet | undefined> {
    const conn = await this.getConnection(branch);
    return conn.sqliteSet;
  }

  async createBranch(name: string, parentBranch = "main"): Promise<BranchInfo> {
    const safeName = validateBranchName(name);
    const safeParent = validateBranchName(parentBranch);

    if (this.branches.has(safeName)) {
      throw new Error(`Branch "${safeName}" already exists`);
    }
    if (!this.branches.has(safeParent)) {
      throw new Error(`Parent branch "${safeParent}" does not exist`);
    }

    const createdAt = new Date().toISOString();

    if (this.dialect === "sqlite" && !this.url) {
      const parentConn = await this.getConnection(safeParent);
      const parentSet = parentConn.sqliteSet;
      if (!parentSet) {
        throw new Error(`Parent branch "${safeParent}" has no SQLite database set`);
      }
      parentSet.checkpointAll();

      const destDir = getBranchDir(this.dataDir, safeName);
      mkdirSync(destDir, { recursive: true });

      const dbFiles = ["app.db", "queue.db", "logs.db"] as const;
      let usedStrategy: "sqlite-ficlone" | "sqlite-vacuum" = "sqlite-ficlone";

      if (this.copyMode === "auto") {
        try {
          for (const f of dbFiles) {
            await copyFile(join(parentSet.dir, f), join(destDir, f), constants.COPYFILE_FICLONE);
          }
        } catch {
          usedStrategy = "sqlite-vacuum";
        }
      } else {
        usedStrategy = "sqlite-vacuum";
      }

      if (usedStrategy === "sqlite-vacuum") {
        vacuumInto(parentSet.app, join(destDir, "app.db"));
        vacuumInto(parentSet.queue, join(destDir, "queue.db"));
        vacuumInto(parentSet.logs, join(destDir, "logs.db"));
      }

      const info: BranchInfo = {
        name: safeName,
        parentBranch: safeParent,
        createdAt,
        strategy: usedStrategy,
        path: destDir,
      };
      this.branches.set(safeName, info);
      this.saveMetadata();
      return info;
    }

    if (this.dialect === "postgres" && this.neonDriver) {
      await this.neonDriver.createBranch(safeName);
      const info: BranchInfo = {
        name: safeName,
        parentBranch: safeParent,
        createdAt,
        strategy: "neon",
      };
      this.branches.set(safeName, info);
      this.saveMetadata();
      return info;
    }

    if (this.dialect === "postgres" && this.url) {
      const mainConn = await this.getConnection("main");
      if (this.postgresBranchStrategy === "template") {
        const dbName = `cb_branch_${safeName.replace(/-/g, "_")}`;
        await mainConn.execute(`CREATE DATABASE "${dbName}"`);
        const info: BranchInfo = {
          name: safeName,
          parentBranch: safeParent,
          createdAt,
          strategy: "postgres-template",
          dbName,
        };
        this.branches.set(safeName, info);
        this.saveMetadata();
        return info;
      }

      const schemaName = `cb_branch_${safeName.replace(/-/g, "_")}`;
      await mainConn.execute(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`);
      const info: BranchInfo = {
        name: safeName,
        parentBranch: safeParent,
        createdAt,
        strategy: "postgres-schema",
        schemaName,
      };
      this.branches.set(safeName, info);
      this.saveMetadata();

      const branchConn = await this.getConnection(safeName);
      await applyMigrations(branchConn, []);
      return info;
    }

    // MySQL schema fallback
    const info: BranchInfo = {
      name: safeName,
      parentBranch: safeParent,
      createdAt,
      strategy: "mysql-schema",
      schemaName: `cb_branch_${safeName.replace(/-/g, "_")}`,
    };
    this.branches.set(safeName, info);
    this.saveMetadata();
    return info;
  }

  async deleteBranch(name: string): Promise<void> {
    const safeName = validateBranchName(name);
    if (safeName === "main") {
      throw new Error('Cannot delete the primary "main" branch');
    }
    const info = this.branches.get(safeName);
    if (!info) {
      throw new Error(`Branch "${safeName}" does not exist`);
    }

    await this.pool.delete(safeName);

    if (this.dialect === "sqlite" && !this.url) {
      const dir = info.path ?? getBranchDir(this.dataDir, safeName);
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
      }
    } else if (this.dialect === "postgres" && this.neonDriver) {
      await this.neonDriver.deleteBranch(safeName);
    } else if (this.dialect === "postgres" && this.url) {
      const mainConn = await this.getConnection("main");
      if (info.schemaName) {
        await mainConn.execute(`DROP SCHEMA IF EXISTS "${info.schemaName}" CASCADE`);
      } else if (info.dbName) {
        await mainConn.execute(`DROP DATABASE IF EXISTS "${info.dbName}"`);
      }
    }

    this.branches.delete(safeName);
    this.saveMetadata();
  }

  async diffBranches(branchA: string, branchB: string): Promise<SchemaDiff> {
    const connA = await this.getConnection(branchA);
    const connB = await this.getConnection(branchB);

    const colsA = await getStoredCollections(connA);
    const colsB = await getStoredCollections(connB);

    const mapA = new Map(colsA.map((c) => [c.name, c]));
    const mapB = new Map(colsB.map((c) => [c.name, c]));

    const addedCollections: string[] = [];
    const removedCollections: string[] = [];
    const changedCollections: CollectionSchemaChange[] = [];

    for (const [name, schemaB] of mapB) {
      const schemaA = mapA.get(name);
      if (!schemaA) {
        addedCollections.push(name);
      } else {
        const diff = diffCollectionSchemas(schemaA, schemaB);
        if (diff) {
          changedCollections.push(diff);
        }
      }
    }

    for (const name of mapA.keys()) {
      if (!mapB.has(name)) {
        removedCollections.push(name);
      }
    }

    return {
      branchA,
      branchB,
      addedCollections: addedCollections.sort(),
      removedCollections: removedCollections.sort(),
      changedCollections: changedCollections.sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async closeAll(): Promise<void> {
    await this.pool.closeAll();
  }
}
