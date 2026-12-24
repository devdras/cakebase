import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EnvKekProvider,
  SecretCryptoError,
  SecretNotFoundError,
  SecretScopeError,
  SecretsVault,
  StaticKekProvider,
  generateMasterKey,
  type KekProvider,
} from "../src/index.ts";

describe("SecretsVault", () => {
  test("setSecret, getSecret, listSecrets, deleteSecret lifecycle", async () => {
    const vault = new SecretsVault({
      masterKey: generateMasterKey(),
      kekId: "kek-1",
    });

    const meta = await vault.setSecret({
      scope: "runtime_secret",
      key: "STRIPE_KEY",
      value: "sk_test_very_secret_value_123",
      actorId: "admin-1",
    });

    expect(meta.projectId).toBe("default");
    expect(meta.branch).toBe("main");
    expect(meta.scope).toBe("runtime_secret");
    expect(meta.keyVersion).toBe(1);
    expect(meta.kekId).toBe("kek-1");

    const val = await vault.getSecret({
      key: "STRIPE_KEY",
      actorId: "admin-1",
    });
    expect(val).toBe("sk_test_very_secret_value_123");

    const list = await vault.listSecrets();
    expect(list.length).toBe(1);
    expect(list[0].key).toBe("STRIPE_KEY");
    expect(JSON.stringify(list)).not.toContain("sk_test_very_secret_value_123");

    // Overwrite with same scope succeeds
    await vault.setSecret({
      scope: "runtime_secret",
      key: "STRIPE_KEY",
      value: "sk_test_updated_value_456",
    });
    expect(await vault.getSecret({ key: "STRIPE_KEY" })).toBe(
      "sk_test_updated_value_456",
    );

    const deleted = await vault.deleteSecret({ key: "STRIPE_KEY" });
    expect(deleted).toBe(true);
    expect(await vault.deleteSecret({ key: "STRIPE_KEY" })).toBe(false);
    await expect(vault.getSecret({ key: "STRIPE_KEY" })).rejects.toThrow(
      SecretNotFoundError,
    );

    vault.close();
  });

  test("enforces strict build_public vs runtime_secret scope separation", async () => {
    const vault = new SecretsVault({ masterKey: generateMasterKey() });

    await vault.setSecret({
      scope: "build_public",
      key: "PUBLIC_SITE_URL",
      value: "https://example.com",
    });
    await vault.setSecret({
      scope: "runtime_secret",
      key: "DATABASE_PASSWORD",
      value: "ultra-secret-db-pass",
    });

    // Build context cannot read runtime_secret
    await expect(
      vault.getSecret({
        key: "DATABASE_PASSWORD",
        allowedScopes: ["build_public"],
        actorId: "builder-1",
      }),
    ).rejects.toThrow(SecretScopeError);

    // Overwriting an existing key with a different scope is refused
    await expect(
      vault.setSecret({
        scope: "build_public",
        key: "DATABASE_PASSWORD",
        value: "leak-attempt",
      }),
    ).rejects.toThrow(SecretScopeError);

    // exportSafeEnv only exports build_public secrets
    const buildEnv = await vault.exportSafeEnv({
      allowedScopes: ["build_public"],
      actorId: "builder-1",
    });
    expect(buildEnv).toEqual({ PUBLIC_SITE_URL: "https://example.com" });
    expect(buildEnv.DATABASE_PASSWORD).toBeUndefined();

    // Verify scope_denied audit log entries
    const denied = await vault.listAuditLogs({ action: "scope_denied" });
    expect(denied.length).toBeGreaterThanOrEqual(2);
    expect(denied[0].outcome).toBe("denied");

    // Verify zero plaintext secret values in audit logs
    const allLogs = await vault.listAuditLogs({ limit: 100 });
    expect(JSON.stringify(allLogs)).not.toContain("ultra-secret-db-pass");
    expect(JSON.stringify(allLogs)).not.toContain("leak-attempt");

    vault.close();
  });

  test("rejects cross-branch and cross-project ciphertext tampering via AAD", async () => {
    const db = new Database(":memory:");
    const vault = new SecretsVault({ db, masterKey: generateMasterKey() });

    await vault.setSecret({
      projectId: "proj-a",
      branch: "main",
      scope: "runtime_secret",
      key: "JWT_SECRET",
      value: "super-jwt-secret-main",
    });

    // Copy ciphertext directly to another branch using raw SQL
    const row = db
      .query(
        `SELECT * FROM _cakebase_secrets WHERE project_id = 'proj-a' AND branch = 'main' AND key = 'JWT_SECRET'`,
      )
      .get() as Record<string, string | number>;

    db.query(
      `INSERT INTO _cakebase_secrets
        (project_id, branch, key, scope, key_version, ciphertext, iv, auth_tag, algorithm, created_at, updated_at)
       VALUES (?, 'feature-x', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      row.project_id,
      row.key,
      row.scope,
      row.key_version,
      row.ciphertext,
      row.iv,
      row.auth_tag,
      row.algorithm,
      row.created_at,
      row.updated_at,
    );

    await expect(
      vault.getSecret({
        projectId: "proj-a",
        branch: "feature-x",
        key: "JWT_SECRET",
      }),
    ).rejects.toThrow(SecretCryptoError);

    // Original branch remains intact
    expect(
      await vault.getSecret({
        projectId: "proj-a",
        branch: "main",
        key: "JWT_SECRET",
      }),
    ).toBe("super-jwt-secret-main");

    db.close();
  });

  test("rotateProjectDek re-encrypts all secrets and increments key version", async () => {
    const db = new Database(":memory:");
    const vault = new SecretsVault({ db, masterKey: generateMasterKey() });

    await vault.setSecret({
      projectId: "proj-1",
      branch: "main",
      scope: "runtime_secret",
      key: "API_A",
      value: "val-a",
    });
    await vault.setSecret({
      projectId: "proj-1",
      branch: "staging",
      scope: "build_public",
      key: "API_B",
      value: "val-b",
    });

    const beforeCipher = db
      .query(
        `SELECT ciphertext FROM _cakebase_secrets WHERE project_id = 'proj-1' AND branch = 'main' AND key = 'API_A'`,
      )
      .get() as { ciphertext: string };

    const rotated = await vault.rotateProjectDek("proj-1", "ops-bot");
    expect(rotated.projectId).toBe("proj-1");
    expect(rotated.newKeyVersion).toBe(2);
    expect(rotated.reencryptedCount).toBe(2);

    const afterCipher = db
      .query(
        `SELECT ciphertext, key_version FROM _cakebase_secrets WHERE project_id = 'proj-1' AND branch = 'main' AND key = 'API_A'`,
      )
      .get() as { ciphertext: string; key_version: number };
    expect(afterCipher.key_version).toBe(2);
    expect(afterCipher.ciphertext).not.toBe(beforeCipher.ciphertext);

    const oldDekRow = db
      .query(
        `SELECT is_active, replaced_at FROM _cakebase_secret_deks WHERE project_id = 'proj-1' AND key_version = 1`,
      )
      .get() as { is_active: number; replaced_at: string | null };
    expect(oldDekRow.is_active).toBe(0);
    expect(oldDekRow.replaced_at).not.toBeNull();

    expect(
      await vault.getSecret({
        projectId: "proj-1",
        branch: "main",
        key: "API_A",
      }),
    ).toBe("val-a");
    expect(
      await vault.getSecret({
        projectId: "proj-1",
        branch: "staging",
        key: "API_B",
      }),
    ).toBe("val-b");

    db.close();
  });

  test("rotateMasterKey rewraps DEKs on file-backed WAL DB; old KEK can no longer open", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cakebase-secrets-"));
    const dbPath = join(dir, "vault.sqlite");

    try {
      const oldKek = new StaticKekProvider(generateMasterKey(), "kek-v1");
      const newKek = new StaticKekProvider(generateMasterKey(), "kek-v2");

      const vault = new SecretsVault({ dbPath, kekProvider: oldKek });
      await vault.setSecret({
        projectId: "p1",
        scope: "runtime_secret",
        key: "ROOT_KEY",
        value: "root-secret-material",
      });
      await vault.setSecret({
        projectId: "p2",
        scope: "runtime_secret",
        key: "OTHER_KEY",
        value: "other-secret-material",
      });

      const result = await vault.rotateMasterKey(newKek, "security-admin");
      expect(result.newKekId).toBe("kek-v2");
      expect(result.rewrappedDeks).toBe(2);

      // Still readable via rotated vault
      expect(
        await vault.getSecret({ projectId: "p1", key: "ROOT_KEY" }),
      ).toBe("root-secret-material");
      vault.close();

      // Re-open with old KEK -> must fail
      const oldVault = new SecretsVault({ dbPath, kekProvider: oldKek });
      await expect(
        oldVault.getSecret({ projectId: "p1", key: "ROOT_KEY" }),
      ).rejects.toThrow(SecretCryptoError);
      oldVault.close();

      // Re-open with new KEK -> succeeds
      const newVault = new SecretsVault({ dbPath, kekProvider: newKek });
      expect(
        await newVault.getSecret({ projectId: "p1", key: "ROOT_KEY" }),
      ).toBe("root-secret-material");
      expect(
        await newVault.getSecret({ projectId: "p2", key: "OTHER_KEY" }),
      ).toBe("other-secret-material");
      newVault.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("EnvKekProvider and async KekProvider support", async () => {
    const envName = "TEST_CAKEBASE_MASTER_KEY_VAULT";
    delete process.env[envName];
    const missingProvider = new EnvKekProvider(envName);
    expect(() => missingProvider.getKey()).toThrow(SecretCryptoError);

    process.env[envName] = "test-passphrase-for-env-kek";
    try {
      const vault = new SecretsVault({ kekProvider: missingProvider });
      await vault.setSecret({
        scope: "runtime_secret",
        key: "ENV_TEST",
        value: "works-with-env-kek",
      });
      expect(await vault.getSecret({ key: "ENV_TEST" })).toBe(
        "works-with-env-kek",
      );
      vault.close();
    } finally {
      delete process.env[envName];
    }

    const asyncKey = generateMasterKey();
    const asyncProvider: KekProvider = {
      id: "kms-async-v1",
      async getKey() {
        await Promise.resolve();
        return asyncKey;
      },
    };
    const asyncVault = new SecretsVault({ kekProvider: asyncProvider });
    const meta = await asyncVault.setSecret({
      scope: "build_public",
      key: "ASYNC_KEY",
      value: "async-val",
    });
    expect(meta.kekId).toBe("kms-async-v1");
    expect(await asyncVault.getSecret({ key: "ASYNC_KEY" })).toBe("async-val");
    asyncVault.close();
  });
});
