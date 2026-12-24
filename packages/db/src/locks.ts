import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DbConnection } from "./types.ts";

export interface MigrationLockOptions {
  lockDir?: string;
  staleTtlMs?: number;
  acquireTimeoutMs?: number;
  retryIntervalMs?: number;
}

function hashToInt32Pair(key: string): [number, number] {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return [h1 | 0, h2 | 0];
}

function sanitizeLockFilename(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_") + ".lock";
}

function tryBreakStaleLock(lockPath: string, staleTtlMs: number): boolean {
  try {
    const raw = readFileSync(lockPath, "utf8");
    const data = JSON.parse(raw) as { pid?: number; createdAt?: number };
    const age = Date.now() - (typeof data.createdAt === "number" ? data.createdAt : 0);
    if (age >= staleTtlMs) {
      unlinkSync(lockPath);
      return true;
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return true;
    }
    // Corrupt/unreadable lockfile: if empty or invalid JSON, break only if stale via fallback? No, treat as invalid and unlink.
    try {
      unlinkSync(lockPath);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function acquireSqliteFileLock(
  lockPath: string,
  lockKey: string,
  staleTtlMs: number,
  acquireTimeoutMs: number,
  retryIntervalMs: number,
): Promise<() => void> {
  const deadline = Date.now() + acquireTimeoutMs;

  while (true) {
    try {
      const fd = openSync(lockPath, "wx");
      try {
        const payload = JSON.stringify({
          pid: process.pid,
          createdAt: Date.now(),
          lockKey,
        });
        writeSync(fd, payload);
      } finally {
        closeSync(fd);
      }
      return () => {
        try {
          unlinkSync(lockPath);
        } catch {
          // already removed
        }
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw err;
      }
      const broke = tryBreakStaleLock(lockPath, staleTtlMs);
      if (broke) {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for SQLite migration lock "${lockKey}" (${lockPath})`);
      }
      await Bun.sleep(retryIntervalMs);
    }
  }
}

export async function withMigrationLock<T>(
  conn: DbConnection,
  lockKey: string,
  fn: () => Promise<T>,
  opts?: MigrationLockOptions,
): Promise<T> {
  if (conn.dialect === "postgres") {
    const [k1, k2] = hashToInt32Pair(lockKey);
    await conn.query("SELECT pg_advisory_lock(?, ?)", [k1, k2]);
    try {
      return await fn();
    } finally {
      await conn.query("SELECT pg_advisory_unlock(?, ?)", [k1, k2]).catch(() => {});
    }
  }

  if (conn.dialect === "mysql") {
    const timeoutSec = Math.max(1, Math.ceil((opts?.acquireTimeoutMs ?? 15_000) / 1000));
    const res = await conn.query<{ acquired: number | null }>(
      "SELECT GET_LOCK(?, ?) AS acquired",
      [lockKey, timeoutSec],
    );
    const acquired = res.rows[0]?.acquired;
    if (acquired !== 1) {
      throw new Error(`Failed to acquire MySQL migration lock "${lockKey}"`);
    }
    try {
      return await fn();
    } finally {
      await conn.query("SELECT RELEASE_LOCK(?)", [lockKey]).catch(() => {});
    }
  }

  // SQLite: atomic lockfile with stale PID/timestamp recovery
  const lockDir = opts?.lockDir ?? conn.sqliteSet?.dir ?? join(tmpdir(), "cakebase-locks");
  mkdirSync(lockDir, { recursive: true });
  const lockPath = join(lockDir, sanitizeLockFilename(lockKey));
  const release = await acquireSqliteFileLock(
    lockPath,
    lockKey,
    opts?.staleTtlMs ?? 30_000,
    opts?.acquireTimeoutMs ?? 10_000,
    opts?.retryIntervalMs ?? 25,
  );
  try {
    return await fn();
  } finally {
    release();
  }
}
