# Phase 1 Tasks — Exact File Ownership & Shared Contracts

## Workstream 1A: Database, 2-Track Migrations & Branching (`packages/db/**`)

- **Owner:** Worker 1A
- **Files:**
  - `packages/db/src/types.ts`
  - `packages/db/src/sqlite-manager.ts`
  - `packages/db/src/adapter.ts`
  - `packages/db/src/locks.ts`
  - `packages/db/src/migrations.ts`
  - `packages/db/src/branch-manager.ts`
  - `packages/db/src/branch-pool.ts`
  - `packages/db/src/sink.ts`
  - `packages/db/src/index.ts`
  - `packages/db/test/*.test.ts`

## Workstream 1B: Envelope-Encrypted Secrets Vault (`packages/secrets/**`)

- **Owner:** Worker 1B
- **Files:**
  - `packages/secrets/src/crypto.ts`
  - `packages/secrets/src/errors.ts`
  - `packages/secrets/src/vault.ts`
  - `packages/secrets/src/index.ts`
  - `packages/secrets/test/*.test.ts`

## Workstream 1C: Server Skeleton, Dual-Mode Engine, CLI & Docker (`packages/server/**`, `packages/core/**`, `Dockerfile`, `docker-compose.yml`)

- **Owner:** Worker 1C
- **Files:**
  - `packages/server/src/context.ts`
  - `packages/server/src/admin-assets.ts`
  - `packages/server/src/router.ts`
  - `packages/server/src/server.ts`
  - `packages/server/src/index.ts`
  - `packages/server/test/*.test.ts`
  - `packages/core/src/config.ts`
  - `packages/core/src/create-cakebase.ts`
  - `packages/core/src/cli.ts`
  - `packages/core/src/index.ts`
  - `packages/core/test/*.test.ts`
  - `Dockerfile`
  - `docker-compose.yml`

## Shared Public Contracts (Fixed Before Parallel Dispatch)

### `@cakebase/db` exports

- Types: `RequestContext` (`{ tenantId: string; branch: string; requestId?: string; actorId?: string }`), `DbDialect` (`"sqlite" | "postgres" | "mysql"`), `SqlQueryResult<T>`, `SqlExecutor` (`query<T>(sql, params?)`, `execute(sql, params?)`, `transaction<T>(fn)`), `ThreeFileSqliteSet` (`{ app, queue, logs, dir, close(), checkpointAll() }`), `FieldType` (`"text" | "integer" | "real" | "boolean" | "json" | "timestamp"`), `FieldDef` (`{ name, type, required?, unique?, defaultValue? }`), `IndexDef` (`{ name, fields: string[], unique? }`), `CollectionSchema` (`{ name, fields: FieldDef[], indexes?: IndexDef[], rls?: { read?: string; write?: string; delete?: string }, mcpExpose?: boolean }`), `BranchInfo` (`{ name, parentBranch, createdAt, strategy, path? }`), `MigrationAction`, `MigrationPlan` (`{ dialect, track1Pending: string[], actions: MigrationAction[], sqlStatements: string[] }`), `SchemaDiff`, `TrappedOutboundRecord` (`{ id, branch, tenantId, kind: "email" | "webhook", recipient, subject?, payload, createdAt }`).
- Functions/Classes:
  - `openThreeFileSqlite(dataDir: string, branch: string): ThreeFileSqliteSet`
  - `vacuumInto(db: Database, destPath: string): void`
  - `translatePlaceholders(sql: string, dialect: DbDialect): string`
  - `createDbConnection(opts: { dialect?: DbDialect; url?: string; dataDir?: string; branch?: string; sqliteSet?: ThreeFileSqliteSet }): Promise<DbConnection>`
  - `registerExternalConnector(kind: "mssql" | "oracle", factory: ExternalConnectorFactory): void`
  - `withMigrationLock<T>(conn: DbConnection, lockKey: string, opts?: { lockDir?: string; staleTtlMs?: number }, fn?: () => Promise<T>): Promise<T>` (use signature `withMigrationLock<T>(conn, lockKey, fn, opts?)`)
  - `SYSTEM_MIGRATIONS`, `loadCollectionSchemasFromDir(dir: string): Promise<CollectionSchema[]>`, `parseCollectionSchema(content: string, format: "json" | "toml"): CollectionSchema`
  - `planMigrations(conn: DbConnection, collections: CollectionSchema[]): Promise<MigrationPlan>`
  - `applyMigrations(conn: DbConnection, collections: CollectionSchema[], opts?: { backupDir?: string; lockDir?: string; dryRun?: boolean }): Promise<MigrationPlan>`
  - `insertRecord`, `getRecord`, `listRecords`, `updateRecord`, `deleteRecord`
  - `BranchManager` (`new BranchManager({ dataDir, dialect, url, maxOpenBranches, idleTtlMs, neonConfig })`): `initMain()`, `listBranches()`, `createBranch(name, parentBranch?)`, `deleteBranch(name)`, `diffBranches(a, b)`, `getConnection(branch)`, `getSqliteSet(branch)`, `closeAll()`.
  - `BranchPool` (LRU cache with `maxOpenBranches` and `idleTtlMs`).
  - `NeonBranchDriver` (REST adapter with injectable `fetch`).
  - `recordTrappedOutbound(conn, input)` and `listTrappedOutbound(conn, filter?)`.

### `@cakebase/secrets` exports

- Types: `SecretScope` (`"build_public" | "runtime_secret"`), `KekProvider` (`{ id: string; getKey(): Promise<Uint8Array> | Uint8Array }`), `SecretMetadata` (`{ key, projectId, branch, scope, keyVersion, kekId, createdAt, updatedAt }`), `SecretAuditEntry` (`{ id, action, projectId, branch, scope?, key?, actorId?, outcome, createdAt, reason? }`), `SecretsVaultOptions` (`{ dbPath?: string; db?: Database; kekProvider?: KekProvider; masterKey?: string | Uint8Array; kekId?: string }`).
- Errors: `SecretScopeError`, `SecretNotFoundError`, `SecretCryptoError`.
- Crypto helpers: `generateDek()`, `generateMasterKey()`, `encryptEnvelope(plaintext, dek, aad)`, `decryptEnvelope(envelope, dek, aad)`, `wrapDek(dek, kek, kekId)`, `unwrapDek(wrapped, kek)`, `parseMasterKey(raw)`.
- Class: `SecretsVault`: `setSecret(input)`, `getSecret(input)`, `listSecrets(input)`, `deleteSecret(input)`, `rotateProjectDek(projectId, actorId?)`, `rotateMasterKey(newKekProvider, actorId?)`, `listAuditLogs(filter?)`, `close()`.
