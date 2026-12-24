import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyMigrations,
  createDbConnection,
  listTrappedOutbound,
  type DbConnection,
} from "@cakebase/db";
import { AuthService, generateTotpCode, renderEmailTemplate } from "../src/index.ts";

const tempDirs: string[] = [];

async function setupDb(branch = "main"): Promise<DbConnection> {
  const dir = mkdtempSync(join(tmpdir(), "cakebase-auth-test-"));
  tempDirs.push(dir);
  const conn = await createDbConnection({
    dialect: "sqlite",
    dataDir: dir,
    branch,
  });
  await applyMigrations(conn, []);
  return conn;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("AuthService integration", () => {
  it("registers, logs in, rotates refresh tokens, and revokes family on reuse", async () => {
    const conn = await setupDb("main");
    const auth = new AuthService({ jwtSecret: "test-jwt-secret-123" });
    await auth.init(conn);

    const reg = await auth.register(conn, {
      email: "Alice@Example.com",
      password: "strong-password-123",
      tenantId: "t1",
      branch: "main",
      role: "admin",
    });

    expect(reg.user.email).toBe("alice@example.com");
    const verified = await auth.verifyAccessToken(reg.accessToken, "main");
    expect(verified.sub).toBe(reg.user.id);
    await expect(auth.verifyAccessToken(reg.accessToken, "staging")).rejects.toThrow(/branch mismatch/i);

    const login = await auth.login(conn, {
      email: "alice@example.com",
      password: "strong-password-123",
      tenantId: "t1",
      branch: "main",
    });
    expect(login.accessToken).toBeTruthy();

    // Rotate once (valid)
    const rotated1 = await auth.refresh(conn, {
      refreshToken: login.refreshToken,
      branch: "main",
      tenantId: "t1",
    });
    expect(rotated1.refreshToken).not.toBe(login.refreshToken);

    // Reuse old token -> MUST detect reuse and revoke entire family
    await expect(
      auth.refresh(conn, {
        refreshToken: login.refreshToken,
        branch: "main",
        tenantId: "t1",
      }),
    ).rejects.toThrow(/reuse detected/i);

    // Newer token in the same family MUST now also be revoked
    await expect(
      auth.refresh(conn, {
        refreshToken: rotated1.refreshToken,
        branch: "main",
        tenantId: "t1",
      }),
    ).rejects.toThrow(/revoked|reuse/i);

    await conn.close();
  });

  it("supports orgs, memberships, S2S API keys, and authenticateRequest", async () => {
    const conn = await setupDb("main");
    const auth = new AuthService({ jwtSecret: "test-jwt-secret-123" });
    await auth.init(conn);

    const reg = await auth.register(conn, {
      email: "owner@example.com",
      password: "strong-password-123",
      tenantId: "t1",
      branch: "main",
    });

    const org = await auth.createOrg(conn, {
      name: "Acme Corp",
      tenantId: "t1",
      ownerUserId: reg.user.id,
    });
    const orgs = await auth.listOrgs(conn, { tenantId: "t1", userId: reg.user.id });
    expect(orgs.map((o) => o.id)).toEqual([org.id]);

    const { apiKey, info } = await auth.createApiKey(conn, {
      name: "ci-runner",
      tenantId: "t1",
      branch: "main",
      scopes: ["read:records"],
    });
    expect(apiKey.startsWith("cb_live_")).toBe(true);

    const req = new Request("http://localhost/v1/auth/me", {
      headers: { "x-api-key": apiKey },
    });
    const principal = await auth.authenticateRequest(conn, req, "main");
    expect(principal?.kind).toBe("api_key");
    expect(principal?.scopes).toEqual(["read:records"]);

    // Revoke key
    expect(await auth.revokeApiKey(conn, info.id, "t1")).toBe(true);
    await expect(auth.verifyApiKey(conn, apiKey, "main")).rejects.toThrow(/revoked/i);

    await conn.close();
  });

  it("enforces TOTP once confirmed", async () => {
    const conn = await setupDb("main");
    const auth = new AuthService({ jwtSecret: "test-jwt-secret-123" });
    await auth.init(conn);

    const reg = await auth.register(conn, {
      email: "mfa@example.com",
      password: "strong-password-123",
      tenantId: "t1",
      branch: "main",
    });

    const setup = await auth.setupTotp(conn, {
      userId: reg.user.id,
      accountName: reg.user.email,
    });
    const code = await generateTotpCode(setup.secret);
    expect(await auth.confirmTotp(conn, reg.user.id, code)).toBe(true);

    await expect(
      auth.login(conn, {
        email: "mfa@example.com",
        password: "strong-password-123",
        tenantId: "t1",
        branch: "main",
      }),
    ).rejects.toThrow(/TOTP code required/i);

    const login = await auth.login(conn, {
      email: "mfa@example.com",
      password: "strong-password-123",
      tenantId: "t1",
      branch: "main",
      totpCode: code,
    });
    expect(login.user.totpEnabled).toBe(true);

    await conn.close();
  });

  it("traps emails in _cakebase_branch_sink on non-main branches", async () => {
    const conn = await setupDb("preview-42");
    let liveCalled = 0;
    const auth = new AuthService({
      jwtSecret: "test-jwt-secret-123",
      liveEmailSender: async () => {
        liveCalled++;
        return { messageId: "msg_live_1" };
      },
    });
    await auth.init(conn);

    const rendered = renderEmailTemplate(
      "verify_email",
      { name: "Alice", url: "https://example.com/verify" },
      "fr",
    );
    expect(rendered.subject).toContain("Vérifiez");

    const previewResult = await auth.sendEmail(conn, "preview-42", "t1", {
      to: "alice@example.com",
      ...rendered,
      template: "verify_email",
      locale: "fr",
    });
    expect(previewResult.trapped).toBe(true);
    expect(previewResult.delivered).toBe(false);
    expect(liveCalled).toBe(0);

    const trapped = await listTrappedOutbound(conn, { branch: "preview-42", kind: "email" });
    expect(trapped.length).toBe(1);
    expect(trapped[0]?.recipient).toBe("alice@example.com");

    // On main branch with liveSender, it delivers live
    const mainResult = await auth.sendEmail(conn, "main", "t1", {
      to: "alice@example.com",
      ...rendered,
    });
    expect(mainResult.delivered).toBe(true);
    expect(mainResult.trapped).toBe(false);
    expect(liveCalled).toBe(1);

    await conn.close();
  });
});
