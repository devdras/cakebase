import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  decryptEnvelope,
  encryptEnvelope,
  generateDek,
  parseMasterKey,
  unwrapDek,
  wrapDek,
  type EncryptedEnvelope,
  type WrappedDek,
} from "./crypto.ts";
import {
  SecretCryptoError,
  SecretNotFoundError,
  SecretScopeError,
} from "./errors.ts";

export type SecretScope = "build_public" | "runtime_secret";

export interface KekProvider {
  id: string;
  getKey(): Promise<Uint8Array> | Uint8Array;
}

export class EnvKekProvider implements KekProvider {
  readonly id: string;
  readonly #envVarName: string;

  constructor(envVarName = "CAKEBASE_MASTER_KEY", id?: string) {
    this.#envVarName = envVarName;
    this.id = id ?? `env:${envVarName}`;
  }

  getKey(): Uint8Array {
    const raw = process.env[this.#envVarName];
    if (!raw || raw.length === 0) {
      throw new SecretCryptoError(
        `Missing master key environment variable: ${this.#envVarName}`,
      );
    }
    return parseMasterKey(raw);
  }
}

export class StaticKekProvider implements KekProvider {
  readonly id: string;
  readonly #key: Uint8Array;

  constructor(key: string | Uint8Array, id = "static") {
    this.id = id;
    this.#key = parseMasterKey(key);
  }

  getKey(): Uint8Array {
    return Uint8Array.from(this.#key);
  }
}

export interface SecretMetadata {
  key: string;
  projectId: string;
  branch: string;
  scope: SecretScope;
  keyVersion: number;
  kekId: string;
  createdAt: string;
  updatedAt: string;
}

export type SecretAuditAction =
  | "set"
  | "get"
  | "delete"
  | "list"
  | "rotate_dek"
  | "rotate_kek"
  | "scope_denied";

export type SecretAuditOutcome = "ok" | "denied" | "not_found" | "error";

export interface SecretAuditEntry {
  id: string;
  action: SecretAuditAction;
  projectId: string;
  branch: string;
  scope: string | null;
  key: string | null;
  actorId: string | null;
  outcome: SecretAuditOutcome;
  createdAt: string;
  reason: string | null;
}

export interface SecretsVaultOptions {
  dbPath?: string;
  db?: Database;
  kekProvider?: KekProvider;
  masterKey?: string | Uint8Array;
  kekId?: string;
}

interface DekRow {
  project_id: string;
  key_version: number;
  kek_id: string;
  wrapped_ciphertext: string;
  wrapped_iv: string;
  wrapped_auth_tag: string;
  algorithm: "aes-256-gcm";
  is_active: number;
  created_at: string;
  replaced_at: string | null;
}

interface SecretRow {
  project_id: string;
  branch: string;
  key: string;
  scope: SecretScope;
  key_version: number;
  ciphertext: string;
  iv: string;
  auth_tag: string;
  algorithm: "aes-256-gcm";
  created_at: string;
  updated_at: string;
  kek_id?: string;
}

interface AuditRow {
  id: string;
  action: SecretAuditAction;
  project_id: string;
  branch: string;
  scope: string | null;
  key: string | null;
  actor_id: string | null;
  outcome: SecretAuditOutcome;
  created_at: string;
  reason: string | null;
}

const DEFAULT_PROJECT_ID = "default";
const DEFAULT_BRANCH = "main";

function buildSecretAad(
  projectId: string,
  branch: string,
  scope: SecretScope,
  key: string,
): string {
  return `${projectId}:${branch}:${scope}:${key}`;
}

export class SecretsVault {
  readonly #db: Database;
  readonly #ownsDb: boolean;
  #kekProvider: KekProvider;

  constructor(options: SecretsVaultOptions = {}) {
    if (options.db) {
      this.#db = options.db;
      this.#ownsDb = false;
    } else {
      const dbPath = options.dbPath ?? ":memory:";
      this.#db = new Database(dbPath);
      this.#ownsDb = true;
      if (dbPath !== ":memory:") {
        this.#db.exec("PRAGMA journal_mode = WAL;");
      }
    }

    if (options.kekProvider) {
      this.#kekProvider = options.kekProvider;
    } else if (options.masterKey !== undefined) {
      this.#kekProvider = new StaticKekProvider(
        options.masterKey,
        options.kekId ?? "static",
      );
    } else {
      this.#kekProvider = new EnvKekProvider();
    }

    this.#initSchema();
  }

  #initSchema(): void {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS _cakebase_secret_deks (
        project_id TEXT NOT NULL,
        key_version INTEGER NOT NULL,
        kek_id TEXT NOT NULL,
        wrapped_ciphertext TEXT NOT NULL,
        wrapped_iv TEXT NOT NULL,
        wrapped_auth_tag TEXT NOT NULL,
        algorithm TEXT NOT NULL DEFAULT 'aes-256-gcm',
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        replaced_at TEXT,
        PRIMARY KEY (project_id, key_version)
      );

      CREATE TABLE IF NOT EXISTS _cakebase_secrets (
        project_id TEXT NOT NULL,
        branch TEXT NOT NULL,
        key TEXT NOT NULL,
        scope TEXT NOT NULL,
        key_version INTEGER NOT NULL,
        ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL,
        auth_tag TEXT NOT NULL,
        algorithm TEXT NOT NULL DEFAULT 'aes-256-gcm',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (project_id, branch, key),
        FOREIGN KEY (project_id, key_version) REFERENCES _cakebase_secret_deks(project_id, key_version)
      );

      CREATE TABLE IF NOT EXISTS _cakebase_secret_audit (
        id TEXT NOT NULL PRIMARY KEY,
        action TEXT NOT NULL,
        project_id TEXT NOT NULL,
        branch TEXT NOT NULL,
        scope TEXT,
        key TEXT,
        actor_id TEXT,
        outcome TEXT NOT NULL,
        created_at TEXT NOT NULL,
        reason TEXT
      );
    `);
  }

  #recordAudit(entry: {
    action: SecretAuditAction;
    projectId: string;
    branch: string;
    scope?: string | null;
    key?: string | null;
    actorId?: string | null;
    outcome: SecretAuditOutcome;
    reason?: string | null;
  }): void {
    this.#db
      .query(
        `INSERT INTO _cakebase_secret_audit
          (id, action, project_id, branch, scope, key, actor_id, outcome, created_at, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        entry.action,
        entry.projectId,
        entry.branch,
        entry.scope ?? null,
        entry.key ?? null,
        entry.actorId ?? null,
        entry.outcome,
        new Date().toISOString(),
        entry.reason ?? null,
      );
  }

  async #getOrCreateActiveDek(projectId: string): Promise<{
    dek: Uint8Array;
    keyVersion: number;
    kekId: string;
  }> {
    const row = this.#db
      .query(
        `SELECT * FROM _cakebase_secret_deks
         WHERE project_id = ? AND is_active = 1
         ORDER BY key_version DESC
         LIMIT 1`,
      )
      .get(projectId) as DekRow | null;

    const kek = await this.#kekProvider.getKey();

    if (row) {
      const wrapped: WrappedDek = {
        ciphertext: row.wrapped_ciphertext,
        iv: row.wrapped_iv,
        authTag: row.wrapped_auth_tag,
        kekId: row.kek_id,
        algorithm: row.algorithm,
      };
      return {
        dek: unwrapDek(wrapped, kek),
        keyVersion: row.key_version,
        kekId: row.kek_id,
      };
    }

    const dek = generateDek();
    const keyVersion = 1;
    const kekId = this.#kekProvider.id;
    const wrapped = wrapDek(dek, kek, kekId);
    const now = new Date().toISOString();

    this.#db
      .query(
        `INSERT INTO _cakebase_secret_deks
          (project_id, key_version, kek_id, wrapped_ciphertext, wrapped_iv, wrapped_auth_tag, algorithm, is_active, created_at, replaced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
      )
      .run(
        projectId,
        keyVersion,
        wrapped.kekId,
        wrapped.ciphertext,
        wrapped.iv,
        wrapped.authTag,
        wrapped.algorithm,
        now,
      );

    return { dek, keyVersion, kekId };
  }

  async #getDekByVersion(
    projectId: string,
    keyVersion: number,
  ): Promise<{ dek: Uint8Array; kekId: string }> {
    const row = this.#db
      .query(
        `SELECT * FROM _cakebase_secret_deks
         WHERE project_id = ? AND key_version = ?`,
      )
      .get(projectId, keyVersion) as DekRow | null;

    if (!row) {
      throw new SecretCryptoError(
        `DEK version ${keyVersion} not found for project "${projectId}"`,
      );
    }

    const kek = await this.#kekProvider.getKey();
    const wrapped: WrappedDek = {
      ciphertext: row.wrapped_ciphertext,
      iv: row.wrapped_iv,
      authTag: row.wrapped_auth_tag,
      kekId: row.kek_id,
      algorithm: row.algorithm,
    };

    return {
      dek: unwrapDek(wrapped, kek),
      kekId: row.kek_id,
    };
  }

  async setSecret(input: {
    projectId?: string;
    branch?: string;
    scope: SecretScope;
    key: string;
    value: string;
    actorId?: string;
  }): Promise<SecretMetadata> {
    const projectId = input.projectId ?? DEFAULT_PROJECT_ID;
    const branch = input.branch ?? DEFAULT_BRANCH;

    const existing = this.#db
      .query(
        `SELECT scope, created_at FROM _cakebase_secrets
         WHERE project_id = ? AND branch = ? AND key = ?`,
      )
      .get(projectId, branch, input.key) as {
      scope: SecretScope;
      created_at: string;
    } | null;

    if (existing && existing.scope !== input.scope) {
      this.#recordAudit({
        action: "scope_denied",
        projectId,
        branch,
        scope: input.scope,
        key: input.key,
        actorId: input.actorId,
        outcome: "denied",
        reason: `Cannot overwrite key "${input.key}" with scope "${input.scope}" (existing scope is "${existing.scope}")`,
      });
      throw new SecretScopeError(
        `Cannot overwrite secret "${input.key}" with different scope "${input.scope}" (existing scope is "${existing.scope}"). Delete it first.`,
      );
    }

    const { dek, keyVersion, kekId } =
      await this.#getOrCreateActiveDek(projectId);
    const aad = buildSecretAad(projectId, branch, input.scope, input.key);
    const envelope = encryptEnvelope(input.value, dek, aad);
    const now = new Date().toISOString();
    const createdAt = existing ? existing.created_at : now;

    if (existing) {
      this.#db
        .query(
          `UPDATE _cakebase_secrets
           SET key_version = ?, ciphertext = ?, iv = ?, auth_tag = ?, algorithm = ?, updated_at = ?
           WHERE project_id = ? AND branch = ? AND key = ?`,
        )
        .run(
          keyVersion,
          envelope.ciphertext,
          envelope.iv,
          envelope.authTag,
          envelope.algorithm,
          now,
          projectId,
          branch,
          input.key,
        );
    } else {
      this.#db
        .query(
          `INSERT INTO _cakebase_secrets
            (project_id, branch, key, scope, key_version, ciphertext, iv, auth_tag, algorithm, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          projectId,
          branch,
          input.key,
          input.scope,
          keyVersion,
          envelope.ciphertext,
          envelope.iv,
          envelope.authTag,
          envelope.algorithm,
          createdAt,
          now,
        );
    }

    this.#recordAudit({
      action: "set",
      projectId,
      branch,
      scope: input.scope,
      key: input.key,
      actorId: input.actorId,
      outcome: "ok",
    });

    return {
      key: input.key,
      projectId,
      branch,
      scope: input.scope,
      keyVersion,
      kekId,
      createdAt,
      updatedAt: now,
    };
  }

  async getSecret(input: {
    projectId?: string;
    branch?: string;
    key: string;
    allowedScopes?: SecretScope[];
    actorId?: string;
  }): Promise<string> {
    const projectId = input.projectId ?? DEFAULT_PROJECT_ID;
    const branch = input.branch ?? DEFAULT_BRANCH;

    const row = this.#db
      .query(
        `SELECT * FROM _cakebase_secrets
         WHERE project_id = ? AND branch = ? AND key = ?`,
      )
      .get(projectId, branch, input.key) as SecretRow | null;

    if (!row) {
      this.#recordAudit({
        action: "get",
        projectId,
        branch,
        key: input.key,
        actorId: input.actorId,
        outcome: "not_found",
      });
      throw new SecretNotFoundError(
        `Secret "${input.key}" not found in project "${projectId}" branch "${branch}"`,
      );
    }

    if (
      input.allowedScopes !== undefined &&
      !input.allowedScopes.includes(row.scope)
    ) {
      this.#recordAudit({
        action: "scope_denied",
        projectId,
        branch,
        scope: row.scope,
        key: input.key,
        actorId: input.actorId,
        outcome: "denied",
        reason: `Scope "${row.scope}" not allowed`,
      });
      throw new SecretScopeError(
        `Access denied for secret "${input.key}" with scope "${row.scope}"`,
      );
    }

    try {
      const { dek } = await this.#getDekByVersion(projectId, row.key_version);
      const envelope: EncryptedEnvelope = {
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.auth_tag,
        algorithm: row.algorithm,
      };
      const aad = buildSecretAad(projectId, branch, row.scope, row.key);
      const plaintext = decryptEnvelope(envelope, dek, aad);

      this.#recordAudit({
        action: "get",
        projectId,
        branch,
        scope: row.scope,
        key: input.key,
        actorId: input.actorId,
        outcome: "ok",
      });

      return plaintext;
    } catch (err) {
      this.#recordAudit({
        action: "get",
        projectId,
        branch,
        scope: row.scope,
        key: input.key,
        actorId: input.actorId,
        outcome: "error",
        reason: err instanceof Error ? err.message : "Decryption failed",
      });
      throw err;
    }
  }

  async listSecrets(input?: {
    projectId?: string;
    branch?: string;
    scope?: SecretScope;
    allowedScopes?: SecretScope[];
    actorId?: string;
  }): Promise<SecretMetadata[]> {
    const projectId = input?.projectId ?? DEFAULT_PROJECT_ID;
    const branch = input?.branch ?? DEFAULT_BRANCH;

    const conditions: string[] = ["s.project_id = ?", "s.branch = ?"];
    const params: (string | number)[] = [projectId, branch];

    if (input?.scope) {
      if (
        input.allowedScopes !== undefined &&
        !input.allowedScopes.includes(input.scope)
      ) {
        this.#recordAudit({
          action: "scope_denied",
          projectId,
          branch,
          scope: input.scope,
          actorId: input.actorId,
          outcome: "denied",
          reason: `Scope "${input.scope}" not allowed`,
        });
        throw new SecretScopeError(
          `Access denied for listing scope "${input.scope}"`,
        );
      }
      conditions.push("s.scope = ?");
      params.push(input.scope);
    } else if (input?.allowedScopes !== undefined) {
      if (input.allowedScopes.length === 0) {
        this.#recordAudit({
          action: "list",
          projectId,
          branch,
          actorId: input.actorId,
          outcome: "ok",
        });
        return [];
      }
      const placeholders = input.allowedScopes.map(() => "?").join(", ");
      conditions.push(`s.scope IN (${placeholders})`);
      params.push(...input.allowedScopes);
    }

    const rows = this.#db
      .query(
        `SELECT s.project_id, s.branch, s.key, s.scope, s.key_version,
                s.created_at, s.updated_at, d.kek_id
         FROM _cakebase_secrets s
         LEFT JOIN _cakebase_secret_deks d
           ON d.project_id = s.project_id AND d.key_version = s.key_version
         WHERE ${conditions.join(" AND ")}
         ORDER BY s.key ASC`,
      )
      .all(...params) as Array<{
      project_id: string;
      branch: string;
      key: string;
      scope: SecretScope;
      key_version: number;
      created_at: string;
      updated_at: string;
      kek_id: string | null;
    }>;

    this.#recordAudit({
      action: "list",
      projectId,
      branch,
      scope: input?.scope ?? null,
      actorId: input?.actorId,
      outcome: "ok",
    });

    return rows.map((row) => ({
      key: row.key,
      projectId: row.project_id,
      branch: row.branch,
      scope: row.scope,
      keyVersion: row.key_version,
      kekId: row.kek_id ?? this.#kekProvider.id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  async deleteSecret(input: {
    projectId?: string;
    branch?: string;
    key: string;
    actorId?: string;
  }): Promise<boolean> {
    const projectId = input.projectId ?? DEFAULT_PROJECT_ID;
    const branch = input.branch ?? DEFAULT_BRANCH;

    const existing = this.#db
      .query(
        `SELECT scope FROM _cakebase_secrets
         WHERE project_id = ? AND branch = ? AND key = ?`,
      )
      .get(projectId, branch, input.key) as { scope: SecretScope } | null;

    if (!existing) {
      this.#recordAudit({
        action: "delete",
        projectId,
        branch,
        key: input.key,
        actorId: input.actorId,
        outcome: "not_found",
      });
      return false;
    }

    this.#db
      .query(
        `DELETE FROM _cakebase_secrets
         WHERE project_id = ? AND branch = ? AND key = ?`,
      )
      .run(projectId, branch, input.key);

    this.#recordAudit({
      action: "delete",
      projectId,
      branch,
      scope: existing.scope,
      key: input.key,
      actorId: input.actorId,
      outcome: "ok",
    });

    return true;
  }

  async rotateProjectDek(
    projectId = DEFAULT_PROJECT_ID,
    actorId?: string,
  ): Promise<{
    projectId: string;
    newKeyVersion: number;
    reencryptedCount: number;
  }> {
    const kek = await this.#kekProvider.getKey();
    const kekId = this.#kekProvider.id;

    const maxRow = this.#db
      .query(
        `SELECT MAX(key_version) AS max_ver FROM _cakebase_secret_deks WHERE project_id = ?`,
      )
      .get(projectId) as { max_ver: number | null };

    const newKeyVersion = (maxRow?.max_ver ?? 0) + 1;
    const newDek = generateDek();
    const wrappedNewDek = wrapDek(newDek, kek, kekId);

    const dekRows = this.#db
      .query(`SELECT * FROM _cakebase_secret_deks WHERE project_id = ?`)
      .all(projectId) as DekRow[];

    const dekMap = new Map<number, Uint8Array>();
    for (const dekRow of dekRows) {
      const wrapped: WrappedDek = {
        ciphertext: dekRow.wrapped_ciphertext,
        iv: dekRow.wrapped_iv,
        authTag: dekRow.wrapped_auth_tag,
        kekId: dekRow.kek_id,
        algorithm: dekRow.algorithm,
      };
      dekMap.set(dekRow.key_version, unwrapDek(wrapped, kek));
    }

    const secretRows = this.#db
      .query(`SELECT * FROM _cakebase_secrets WHERE project_id = ?`)
      .all(projectId) as SecretRow[];

    const updates: Array<{
      branch: string;
      key: string;
      envelope: EncryptedEnvelope;
    }> = [];

    for (const row of secretRows) {
      const oldDek = dekMap.get(row.key_version);
      if (!oldDek) {
        throw new SecretCryptoError(
          `Missing DEK version ${row.key_version} for project "${projectId}"`,
        );
      }
      const aad = buildSecretAad(row.project_id, row.branch, row.scope, row.key);
      const plaintext = decryptEnvelope(
        {
          ciphertext: row.ciphertext,
          iv: row.iv,
          authTag: row.auth_tag,
          algorithm: row.algorithm,
        },
        oldDek,
        aad,
      );
      const envelope = encryptEnvelope(plaintext, newDek, aad);
      updates.push({ branch: row.branch, key: row.key, envelope });
    }

    const now = new Date().toISOString();
    const tx = this.#db.transaction(() => {
      this.#db
        .query(
          `UPDATE _cakebase_secret_deks
           SET is_active = 0, replaced_at = ?
           WHERE project_id = ? AND is_active = 1`,
        )
        .run(now, projectId);

      this.#db
        .query(
          `INSERT INTO _cakebase_secret_deks
            (project_id, key_version, kek_id, wrapped_ciphertext, wrapped_iv, wrapped_auth_tag, algorithm, is_active, created_at, replaced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
        )
        .run(
          projectId,
          newKeyVersion,
          wrappedNewDek.kekId,
          wrappedNewDek.ciphertext,
          wrappedNewDek.iv,
          wrappedNewDek.authTag,
          wrappedNewDek.algorithm,
          now,
        );

      const updateStmt = this.#db.query(
        `UPDATE _cakebase_secrets
         SET key_version = ?, ciphertext = ?, iv = ?, auth_tag = ?, algorithm = ?, updated_at = ?
         WHERE project_id = ? AND branch = ? AND key = ?`,
      );
      for (const u of updates) {
        updateStmt.run(
          newKeyVersion,
          u.envelope.ciphertext,
          u.envelope.iv,
          u.envelope.authTag,
          u.envelope.algorithm,
          now,
          projectId,
          u.branch,
          u.key,
        );
      }
    });
    tx();

    this.#recordAudit({
      action: "rotate_dek",
      projectId,
      branch: "*",
      actorId,
      outcome: "ok",
    });

    return {
      projectId,
      newKeyVersion,
      reencryptedCount: updates.length,
    };
  }

  async rotateMasterKey(
    newKekProvider: KekProvider,
    actorId?: string,
  ): Promise<{ newKekId: string; rewrappedDeks: number }> {
    const oldKek = await this.#kekProvider.getKey();
    const newKek = await newKekProvider.getKey();
    const newKekId = newKekProvider.id;

    const dekRows = this.#db
      .query(`SELECT * FROM _cakebase_secret_deks`)
      .all() as DekRow[];

    const rewrapped: Array<{
      projectId: string;
      keyVersion: number;
      wrapped: WrappedDek;
    }> = [];

    for (const row of dekRows) {
      const oldWrapped: WrappedDek = {
        ciphertext: row.wrapped_ciphertext,
        iv: row.wrapped_iv,
        authTag: row.wrapped_auth_tag,
        kekId: row.kek_id,
        algorithm: row.algorithm,
      };
      const dek = unwrapDek(oldWrapped, oldKek);
      const wrapped = wrapDek(dek, newKek, newKekId);
      rewrapped.push({
        projectId: row.project_id,
        keyVersion: row.key_version,
        wrapped,
      });
    }

    const tx = this.#db.transaction(() => {
      const updateStmt = this.#db.query(
        `UPDATE _cakebase_secret_deks
         SET kek_id = ?, wrapped_ciphertext = ?, wrapped_iv = ?, wrapped_auth_tag = ?, algorithm = ?
         WHERE project_id = ? AND key_version = ?`,
      );
      for (const item of rewrapped) {
        updateStmt.run(
          item.wrapped.kekId,
          item.wrapped.ciphertext,
          item.wrapped.iv,
          item.wrapped.authTag,
          item.wrapped.algorithm,
          item.projectId,
          item.keyVersion,
        );
      }
    });
    tx();

    this.#kekProvider = newKekProvider;

    this.#recordAudit({
      action: "rotate_kek",
      projectId: "*",
      branch: "*",
      actorId,
      outcome: "ok",
    });

    return {
      newKekId,
      rewrappedDeks: rewrapped.length,
    };
  }

  async exportSafeEnv(input: {
    projectId?: string;
    branch?: string;
    allowedScopes: SecretScope[];
    actorId?: string;
  }): Promise<Record<string, string>> {
    const projectId = input.projectId ?? DEFAULT_PROJECT_ID;
    const branch = input.branch ?? DEFAULT_BRANCH;
    const entries = await this.listSecrets({
      projectId,
      branch,
      allowedScopes: input.allowedScopes,
      actorId: input.actorId,
    });

    const env: Record<string, string> = {};
    for (const entry of entries) {
      env[entry.key] = await this.getSecret({
        projectId,
        branch,
        key: entry.key,
        allowedScopes: input.allowedScopes,
        actorId: input.actorId,
      });
    }
    return env;
  }

  async listAuditLogs(filter?: {
    projectId?: string;
    branch?: string;
    action?: string;
    limit?: number;
  }): Promise<SecretAuditEntry[]> {
    const conditions: string[] = [];
    const params: (string | number)[] = [];

    if (filter?.projectId) {
      conditions.push("project_id = ?");
      params.push(filter.projectId);
    }
    if (filter?.branch) {
      conditions.push("branch = ?");
      params.push(filter.branch);
    }
    if (filter?.action) {
      conditions.push("action = ?");
      params.push(filter.action);
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = filter?.limit ?? 100;
    params.push(limit);

    const rows = this.#db
      .query(
        `SELECT * FROM _cakebase_secret_audit
         ${where}
         ORDER BY rowid DESC
         LIMIT ?`,
      )
      .all(...params) as AuditRow[];

    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      projectId: row.project_id,
      branch: row.branch,
      scope: row.scope,
      key: row.key,
      actorId: row.actor_id,
      outcome: row.outcome,
      createdAt: row.created_at,
      reason: row.reason,
    }));
  }

  close(): void {
    if (this.#ownsDb) {
      this.#db.close();
    }
  }
}
