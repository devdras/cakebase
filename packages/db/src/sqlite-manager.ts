import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ThreeFileSqliteSet } from "./types.ts";

const BRANCH_NAME_RE = /^[a-zA-Z0-9_-]+$/;

export function validateBranchName(name: string): string {
  if (!name || name.length > 63 || !BRANCH_NAME_RE.test(name)) {
    throw new Error(
      `Invalid branch name "${name}": must match /^[a-zA-Z0-9_-]+$/ and be at most 63 characters`,
    );
  }
  return name;
}

function configureWal(db: Database): void {
  db.run("PRAGMA journal_mode = WAL;");
  db.run("PRAGMA synchronous = NORMAL;");
  db.run("PRAGMA busy_timeout = 5000;");
  db.run("PRAGMA foreign_keys = ON;");
}

export function getBranchDir(dataDir: string, branch: string): string {
  return join(dataDir, "branches", validateBranchName(branch));
}

export function openThreeFileSqlite(dataDir: string, branch: string): ThreeFileSqliteSet {
  const safeBranch = validateBranchName(branch);
  const dir = join(dataDir, "branches", safeBranch);
  mkdirSync(dir, { recursive: true });

  const app = new Database(join(dir, "app.db"), { create: true });
  const queue = new Database(join(dir, "queue.db"), { create: true });
  const logs = new Database(join(dir, "logs.db"), { create: true });

  try {
    configureWal(app);
    configureWal(queue);
    configureWal(logs);
  } catch (err) {
    app.close();
    queue.close();
    logs.close();
    throw err;
  }

  let closed = false;

  return {
    app,
    queue,
    logs,
    dir,
    checkpointAll(): void {
      if (closed) return;
      app.run("PRAGMA wal_checkpoint(TRUNCATE);");
      queue.run("PRAGMA wal_checkpoint(TRUNCATE);");
      logs.run("PRAGMA wal_checkpoint(TRUNCATE);");
    },
    close(): void {
      if (closed) return;
      closed = true;
      app.close();
      queue.close();
      logs.close();
    },
  };
}

export function vacuumInto(db: Database, destPath: string): void {
  const parent = dirname(destPath);
  mkdirSync(parent, { recursive: true });
  if (existsSync(destPath)) {
    unlinkSync(destPath);
  }
  const escaped = destPath.replaceAll("'", "''");
  db.run(`VACUUM INTO '${escaped}';`);
}
