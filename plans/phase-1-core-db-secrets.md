# Phase 1: Core Engine, Dual-Mode Library, DB, Branching & Secrets Vault

## Goal

Bootable, single-binary Cakebase (`bun build --compile`) supporting both `cakebase serve` and `createCakebase()`, with 3-file local SQLite + Postgres/MySQL via `Bun.SQL`, 2-track migrations, CoW database branching, and an envelope-encrypted secrets vault.

## Parallel Workstreams

1. **Workspace, `createCakebase()`, CLI & Server Skeleton (`packages/core`, `packages/server`):**
   - Bun monorepo (`package.json` workspaces, `turbo.json`, `tsconfig.json`, `oxlint`).
   - Dual-mode `createCakebase()` library API + CLI (`cakebase serve --role=all|api|worker|admin`, `migrate`, `branch`, `export`).
   - `Bun.serve` skeleton with `/healthz`, `/readyz`, graceful `SIGTERM` shutdown, and `bun build --compile` + `distroless/cc` Dockerfile.
2. **Database, Migrations & Branching (`packages/db`):**
   - Unified `Bun.SQL` wrapper + 3-file local `bun:sqlite` (`app.db`, `queue.db`, `logs.db` in WAL mode).
   - Track 1 (versioned system migrations) + Track 2 (declarative JSON/TOML user collection schema diffs).
   - Distributed migration locks (`pg_advisory_lock` / lockfile) + pre-migration SQLite `VACUUM INTO` backups.
   - Branching: SQLite CoW (`fs.copyFile` with `COPYFILE_FICLONE`) + `VACUUM INTO` fallback; Postgres schema/template branching; LRU branch pool cache with idle eviction.
3. **Envelope-Encrypted Secrets Vault (`packages/secrets`):**
   - Master KEK (env var / KMS) encrypting per-project DEKs using AES-256-GCM (`node:crypto`).
   - Strict separation of `build_public` vs `runtime_secret` scopes.
   - Key rotation CLI (`cakebase secrets rotate`) and audit logging on every read/write.

## Exit Criteria

- `bun test` passes across SQLite and Postgres.
- `bun build --compile` produces a standalone `cakebase` executable that boots, runs migrations, creates/deletes a CoW SQLite branch, and encrypts/rotates a secret via CLI.
