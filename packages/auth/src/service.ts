import type { SqlExecutor } from "@cakebase/db";
import { sendEmail, type EmailMessage, type LiveEmailSender, type SendEmailResult } from "./email.ts";
import { generateOpaqueToken, sha256Hex, signJwt, verifyJwt, type JwtPayload } from "./jwt.ts";
import {
  createOAuthAuthUrl as createOAuthUrlHelper,
  handleOAuthCallback as handleOAuthCallbackHelper,
  OAuthProviderRegistry,
  type FetchLike,
  type OAuthProviderConfig,
  type OAuthStateRecord,
} from "./oauth.ts";
import { hashPassword, verifyPassword } from "./password.ts";
import {
  buildOtpAuthUri,
  generateRecoveryCodes,
  generateTotpSecret,
  verifyTotpCode,
} from "./totp.ts";
import {
  createWebAuthnChallenge as createChallengeHelper,
  verifyWebAuthnAssertion as verifyAssertionHelper,
  verifyWebAuthnRegistration as verifyRegistrationHelper,
  type StoredWebAuthnCredential,
  type WebAuthnAssertionInput,
  type WebAuthnChallenge,
  type WebAuthnRegistrationInput,
} from "./webauthn.ts";

export interface PublicUser {
  id: string;
  email: string;
  role: string;
  tenantId: string;
  branch: string;
  claims: Record<string, unknown>;
  orgIds: string[];
  totpEnabled: boolean;
  createdAt: string;
}

export interface AuthTokensResponse {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface OrgRecord {
  id: string;
  name: string;
  tenantId: string;
  createdAt: string;
}

export interface OrgMemberRecord {
  orgId: string;
  userId: string;
  role: string;
  createdAt: string;
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  environment: "live" | "test";
  tenantId: string;
  branch: string;
  role: string;
  scopes: string[];
  createdBy: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AuthenticatedPrincipal {
  kind: "jwt" | "api_key";
  userId: string;
  email?: string;
  role: string;
  tenantId: string;
  branch: string;
  orgIds: string[];
  claims: Record<string, unknown>;
  scopes?: string[];
  apiKeyId?: string;
}

export interface AuthServiceOptions {
  jwtSecret: string;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  issuer?: string;
  liveEmailSender?: LiveEmailSender;
  oauthProviders?: OAuthProviderConfig[];
  fetchImpl?: FetchLike;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: string;
  tenant_id: string;
  branch: string;
  claims_json: string;
  created_at: string;
}

interface RefreshTokenRow {
  id: string;
  user_id: string;
  family_id: string;
  token_hash: string;
  tenant_id: string;
  branch: string;
  expires_at: string;
  revoked_at: string | null;
  replaced_by_id: string | null;
  created_at: string;
}

interface OrgRow {
  id: string;
  name: string;
  tenant_id: string;
  created_at: string;
}

interface OrgMemberRow {
  org_id: string;
  user_id: string;
  role: string;
  created_at: string;
}

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  key_hash: string;
  environment: "live" | "test";
  tenant_id: string;
  branch: string;
  role: string;
  scopes_json: string;
  created_by: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface TotpRow {
  user_id: string;
  secret: string;
  verified: number;
  recovery_codes_json: string;
  created_at: string;
}

interface WebAuthnCredRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key_spki: string;
  counter: number;
  created_at: string;
}

interface OAuthStateRow {
  state: string;
  nonce: string;
  verifier: string;
  provider: string;
  redirect_uri: string;
  branch: string;
  tenant_id: string;
  created_at: number;
}

const AUTH_DDL_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS _cakebase_users (
    id VARCHAR(191) PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(64) NOT NULL,
    tenant_id VARCHAR(191) NOT NULL,
    branch VARCHAR(63) NOT NULL,
    claims_json TEXT NOT NULL,
    created_at VARCHAR(64) NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_cb_users_email_scope ON _cakebase_users (tenant_id, branch, email)`,
  `CREATE TABLE IF NOT EXISTS _cakebase_refresh_tokens (
    id VARCHAR(191) PRIMARY KEY,
    user_id VARCHAR(191) NOT NULL,
    family_id VARCHAR(191) NOT NULL,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    tenant_id VARCHAR(191) NOT NULL,
    branch VARCHAR(63) NOT NULL,
    expires_at VARCHAR(64) NOT NULL,
    revoked_at VARCHAR(64),
    replaced_by_id VARCHAR(191),
    created_at VARCHAR(64) NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_cb_refresh_family ON _cakebase_refresh_tokens (family_id)`,
  `CREATE TABLE IF NOT EXISTS _cakebase_orgs (
    id VARCHAR(191) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    tenant_id VARCHAR(191) NOT NULL,
    created_at VARCHAR(64) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS _cakebase_org_members (
    org_id VARCHAR(191) NOT NULL,
    user_id VARCHAR(191) NOT NULL,
    role VARCHAR(64) NOT NULL,
    created_at VARCHAR(64) NOT NULL,
    PRIMARY KEY (org_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS _cakebase_api_keys (
    id VARCHAR(191) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    prefix VARCHAR(32) NOT NULL,
    key_hash VARCHAR(128) NOT NULL UNIQUE,
    environment VARCHAR(16) NOT NULL,
    tenant_id VARCHAR(191) NOT NULL,
    branch VARCHAR(63) NOT NULL,
    role VARCHAR(64) NOT NULL,
    scopes_json TEXT NOT NULL,
    created_by VARCHAR(191),
    last_used_at VARCHAR(64),
    revoked_at VARCHAR(64),
    created_at VARCHAR(64) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS _cakebase_webauthn_creds (
    id VARCHAR(191) PRIMARY KEY,
    user_id VARCHAR(191) NOT NULL,
    credential_id VARCHAR(512) NOT NULL UNIQUE,
    public_key_spki TEXT NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    created_at VARCHAR(64) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS _cakebase_totp (
    user_id VARCHAR(191) PRIMARY KEY,
    secret VARCHAR(128) NOT NULL,
    verified INTEGER NOT NULL DEFAULT 0,
    recovery_codes_json TEXT NOT NULL,
    created_at VARCHAR(64) NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS _cakebase_oauth_states (
    state VARCHAR(191) PRIMARY KEY,
    nonce VARCHAR(191) NOT NULL,
    verifier VARCHAR(255) NOT NULL,
    provider VARCHAR(64) NOT NULL,
    redirect_uri TEXT NOT NULL,
    branch VARCHAR(63) NOT NULL,
    tenant_id VARCHAR(191) NOT NULL,
    created_at BIGINT NOT NULL
  )`,
];

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function safeParseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 400,
    public readonly code: string = "AUTH_ERROR",
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export class AuthService {
  private readonly jwtSecret: string;
  private readonly accessTokenTtlSeconds: number;
  private readonly refreshTokenTtlSeconds: number;
  private readonly issuer: string;
  private readonly liveEmailSender?: LiveEmailSender;
  private readonly fetchImpl?: FetchLike;
  public readonly oauthRegistry = new OAuthProviderRegistry();
  private readonly webauthnChallenges = new Map<string, WebAuthnChallenge>();

  constructor(opts: AuthServiceOptions) {
    if (!opts.jwtSecret) {
      throw new Error("AuthService requires a non-empty jwtSecret");
    }
    this.jwtSecret = opts.jwtSecret;
    this.accessTokenTtlSeconds = opts.accessTokenTtlSeconds ?? 900; // 15m
    this.refreshTokenTtlSeconds = opts.refreshTokenTtlSeconds ?? 60 * 60 * 24 * 30; // 30d
    this.issuer = opts.issuer ?? "Cakebase";
    this.liveEmailSender = opts.liveEmailSender;
    this.fetchImpl = opts.fetchImpl;
    if (opts.oauthProviders) {
      for (const p of opts.oauthProviders) {
        this.oauthRegistry.register(p);
      }
    }
  }

  async init(conn: SqlExecutor): Promise<void> {
    for (const ddl of AUTH_DDL_STATEMENTS) {
      await conn.execute(ddl);
    }
  }

  private async getUserOrgIds(conn: SqlExecutor, userId: string): Promise<string[]> {
    const res = await conn.query<{ org_id: string }>(
      `SELECT org_id FROM _cakebase_org_members WHERE user_id = ?`,
      [userId],
    );
    return res.rows.map((r) => r.org_id);
  }

  private async isTotpEnabled(conn: SqlExecutor, userId: string): Promise<boolean> {
    const res = await conn.query<{ verified: number }>(
      `SELECT verified FROM _cakebase_totp WHERE user_id = ?`,
      [userId],
    );
    return Boolean(res.rows[0]?.verified);
  }

  private async toPublicUser(conn: SqlExecutor, row: UserRow): Promise<PublicUser> {
    const [orgIds, totpEnabled] = await Promise.all([
      this.getUserOrgIds(conn, row.id),
      this.isTotpEnabled(conn, row.id),
    ]);
    return {
      id: row.id,
      email: row.email,
      role: row.role,
      tenantId: row.tenant_id,
      branch: row.branch,
      claims: safeParseJsonObject(row.claims_json),
      orgIds,
      totpEnabled,
      createdAt: row.created_at,
    };
  }

  private async issueSessionTokens(
    conn: SqlExecutor,
    user: PublicUser,
    familyId?: string,
  ): Promise<AuthTokensResponse> {
    const accessToken = await signJwt(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        tenantId: user.tenantId,
        branch: user.branch,
        orgIds: user.orgIds,
        claims: user.claims,
      },
      this.jwtSecret,
      { expiresInSeconds: this.accessTokenTtlSeconds },
    );

    const refreshToken = generateOpaqueToken(32);
    const tokenHash = await sha256Hex(refreshToken);
    const id = crypto.randomUUID();
    const fid = familyId ?? crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + this.refreshTokenTtlSeconds * 1000).toISOString();

    await conn.execute(
      `INSERT INTO _cakebase_refresh_tokens (id, user_id, family_id, token_hash, tenant_id, branch, expires_at, revoked_at, replaced_by_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, user.id, fid, tokenHash, user.tenantId, user.branch, expiresAt, null, null, now.toISOString()],
    );

    return {
      user,
      accessToken,
      refreshToken,
      expiresIn: this.accessTokenTtlSeconds,
    };
  }

  async register(
    conn: SqlExecutor,
    input: {
      email: string;
      password: string;
      tenantId: string;
      branch: string;
      role?: string;
      claims?: Record<string, unknown>;
    },
  ): Promise<AuthTokensResponse> {
    const email = input.email.trim().toLowerCase();
    if (!email || !email.includes("@")) {
      throw new AuthError("Invalid email address", 400, "INVALID_EMAIL");
    }
    if (!input.password || input.password.length < 8) {
      throw new AuthError("Password must be at least 8 characters", 400, "WEAK_PASSWORD");
    }

    const existing = await conn.query<{ id: string }>(
      `SELECT id FROM _cakebase_users WHERE tenant_id = ? AND branch = ? AND email = ?`,
      [input.tenantId, input.branch, email],
    );
    if (existing.rows.length > 0) {
      throw new AuthError("A user with this email already exists", 409, "EMAIL_EXISTS");
    }

    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(input.password);
    const role = input.role ?? "user";
    const claims = input.claims ?? {};
    const createdAt = new Date().toISOString();

    await conn.execute(
      `INSERT INTO _cakebase_users (id, email, password_hash, role, tenant_id, branch, claims_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, email, passwordHash, role, input.tenantId, input.branch, JSON.stringify(claims), createdAt],
    );

    const publicUser: PublicUser = {
      id,
      email,
      role,
      tenantId: input.tenantId,
      branch: input.branch,
      claims,
      orgIds: [],
      totpEnabled: false,
      createdAt,
    };

    return this.issueSessionTokens(conn, publicUser);
  }

  async login(
    conn: SqlExecutor,
    input: {
      email: string;
      password: string;
      tenantId: string;
      branch: string;
      totpCode?: string;
    },
  ): Promise<AuthTokensResponse> {
    const email = input.email.trim().toLowerCase();
    const res = await conn.query<UserRow>(
      `SELECT id, email, password_hash, role, tenant_id, branch, claims_json, created_at
       FROM _cakebase_users WHERE tenant_id = ? AND branch = ? AND email = ?`,
      [input.tenantId, input.branch, email],
    );

    const row = res.rows[0];
    if (!row) {
      throw new AuthError("Invalid email or password", 401, "INVALID_CREDENTIALS");
    }

    const ok = await verifyPassword(input.password, row.password_hash);
    if (!ok) {
      throw new AuthError("Invalid email or password", 401, "INVALID_CREDENTIALS");
    }

    const totpEnabled = await this.isTotpEnabled(conn, row.id);
    if (totpEnabled) {
      if (!input.totpCode) {
        throw new AuthError("TOTP code required", 401, "TOTP_REQUIRED");
      }
      const totpOk = await this.verifyTotp(conn, row.id, input.totpCode);
      if (!totpOk) {
        throw new AuthError("Invalid TOTP code", 401, "INVALID_TOTP");
      }
    }

    const publicUser = await this.toPublicUser(conn, row);
    return this.issueSessionTokens(conn, publicUser);
  }

  async refresh(
    conn: SqlExecutor,
    input: { refreshToken: string; branch: string; tenantId: string },
  ): Promise<AuthTokensResponse> {
    if (!input.refreshToken) {
      throw new AuthError("Missing refresh token", 401, "INVALID_REFRESH_TOKEN");
    }

    const tokenHash = await sha256Hex(input.refreshToken);
    const res = await conn.query<RefreshTokenRow>(
      `SELECT id, user_id, family_id, token_hash, tenant_id, branch, expires_at, revoked_at, replaced_by_id, created_at
       FROM _cakebase_refresh_tokens WHERE token_hash = ?`,
      [tokenHash],
    );

    const row = res.rows[0];
    if (!row) {
      throw new AuthError("Invalid refresh token", 401, "INVALID_REFRESH_TOKEN");
    }

    // Reuse detection: if a previously rotated or revoked token is reused, revoke the entire family!
    if (row.revoked_at !== null || row.replaced_by_id !== null) {
      const nowIso = new Date().toISOString();
      await conn.execute(
        `UPDATE _cakebase_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL`,
        [nowIso, row.family_id],
      );
      throw new AuthError(
        "Refresh token reuse detected; token family revoked",
        401,
        "TOKEN_REUSE_DETECTED",
      );
    }

    if (row.branch !== input.branch) {
      throw new AuthError(
        `Refresh token branch mismatch: issued for "${row.branch}", presented on "${input.branch}"`,
        401,
        "BRANCH_MISMATCH",
      );
    }

    if (row.tenant_id !== input.tenantId) {
      throw new AuthError("Refresh token tenant mismatch", 401, "TENANT_MISMATCH");
    }

    if (Date.parse(row.expires_at) <= Date.now()) {
      await conn.execute(
        `UPDATE _cakebase_refresh_tokens SET revoked_at = ? WHERE id = ?`,
        [new Date().toISOString(), row.id],
      );
      throw new AuthError("Refresh token expired", 401, "REFRESH_TOKEN_EXPIRED");
    }

    const userRes = await conn.query<UserRow>(
      `SELECT id, email, password_hash, role, tenant_id, branch, claims_json, created_at
       FROM _cakebase_users WHERE id = ?`,
      [row.user_id],
    );
    const userRow = userRes.rows[0];
    if (!userRow) {
      throw new AuthError("User not found", 401, "USER_NOT_FOUND");
    }

    const publicUser = await this.toPublicUser(conn, userRow);

    // Issue replacement token in the SAME family
    const nextTokens = await this.issueSessionTokens(conn, publicUser, row.family_id);
    const nextHash = await sha256Hex(nextTokens.refreshToken);
    const nextRowRes = await conn.query<{ id: string }>(
      `SELECT id FROM _cakebase_refresh_tokens WHERE token_hash = ?`,
      [nextHash],
    );
    const nextId = nextRowRes.rows[0]?.id ?? null;

    // Mark current token as revoked and replaced
    await conn.execute(
      `UPDATE _cakebase_refresh_tokens SET revoked_at = ?, replaced_by_id = ? WHERE id = ?`,
      [new Date().toISOString(), nextId, row.id],
    );

    return nextTokens;
  }

  async logout(conn: SqlExecutor, input: { refreshToken: string }): Promise<{ revoked: boolean }> {
    if (!input.refreshToken) {
      return { revoked: false };
    }
    const tokenHash = await sha256Hex(input.refreshToken);
    const res = await conn.query<{ family_id: string }>(
      `SELECT family_id FROM _cakebase_refresh_tokens WHERE token_hash = ?`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row) {
      return { revoked: false };
    }
    await conn.execute(
      `UPDATE _cakebase_refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL`,
      [new Date().toISOString(), row.family_id],
    );
    return { revoked: true };
  }

  async verifyAccessToken(token: string, expectedBranch: string): Promise<JwtPayload> {
    try {
      return await verifyJwt(token, this.jwtSecret, { expectedBranch });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid access token";
      throw new AuthError(msg, 401, "INVALID_ACCESS_TOKEN");
    }
  }

  async listUsers(
    conn: SqlExecutor,
    opts?: { tenantId?: string; branch?: string; limit?: number },
  ): Promise<PublicUser[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts?.tenantId) {
      where.push("tenant_id = ?");
      params.push(opts.tenantId);
    }
    if (opts?.branch) {
      where.push("branch = ?");
      params.push(opts.branch);
    }
    let sql = `SELECT id, email, password_hash, role, tenant_id, branch, claims_json, created_at FROM _cakebase_users`;
    if (where.length > 0) {
      sql += ` WHERE ${where.join(" AND ")}`;
    }
    sql += ` ORDER BY created_at DESC`;
    if (typeof opts?.limit === "number") {
      sql += ` LIMIT ?`;
      params.push(Math.max(1, Math.min(500, Math.floor(opts.limit))));
    }
    const res = await conn.query<UserRow>(sql, params);
    return Promise.all(res.rows.map((r) => this.toPublicUser(conn, r)));
  }

  async createOrg(
    conn: SqlExecutor,
    input: { name: string; tenantId: string; ownerUserId?: string },
  ): Promise<OrgRecord> {
    const name = input.name.trim();
    if (!name) {
      throw new AuthError("Organization name is required", 400, "INVALID_ORG_NAME");
    }
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    await conn.execute(
      `INSERT INTO _cakebase_orgs (id, name, tenant_id, created_at) VALUES (?, ?, ?, ?)`,
      [id, name, input.tenantId, createdAt],
    );
    if (input.ownerUserId) {
      await this.addOrgMember(conn, { orgId: id, userId: input.ownerUserId, role: "owner" });
    }
    return { id, name, tenantId: input.tenantId, createdAt };
  }

  async addOrgMember(
    conn: SqlExecutor,
    input: { orgId: string; userId: string; role?: string },
  ): Promise<OrgMemberRecord> {
    const role = input.role ?? "member";
    const createdAt = new Date().toISOString();
    const existing = await conn.query<OrgMemberRow>(
      `SELECT org_id, user_id, role, created_at FROM _cakebase_org_members WHERE org_id = ? AND user_id = ?`,
      [input.orgId, input.userId],
    );
    if (existing.rows.length > 0) {
      await conn.execute(
        `UPDATE _cakebase_org_members SET role = ? WHERE org_id = ? AND user_id = ?`,
        [role, input.orgId, input.userId],
      );
      return {
        orgId: input.orgId,
        userId: input.userId,
        role,
        createdAt: existing.rows[0]!.created_at,
      };
    }

    await conn.execute(
      `INSERT INTO _cakebase_org_members (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`,
      [input.orgId, input.userId, role, createdAt],
    );
    return { orgId: input.orgId, userId: input.userId, role, createdAt };
  }

  async listOrgs(
    conn: SqlExecutor,
    input: { tenantId: string; userId?: string },
  ): Promise<OrgRecord[]> {
    if (input.userId) {
      const res = await conn.query<OrgRow>(
        `SELECT o.id, o.name, o.tenant_id, o.created_at
         FROM _cakebase_orgs o
         INNER JOIN _cakebase_org_members m ON m.org_id = o.id
         WHERE o.tenant_id = ? AND m.user_id = ?
         ORDER BY o.created_at DESC`,
        [input.tenantId, input.userId],
      );
      return res.rows.map((r) => ({
        id: r.id,
        name: r.name,
        tenantId: r.tenant_id,
        createdAt: r.created_at,
      }));
    }

    const res = await conn.query<OrgRow>(
      `SELECT id, name, tenant_id, created_at FROM _cakebase_orgs WHERE tenant_id = ? ORDER BY created_at DESC`,
      [input.tenantId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      name: r.name,
      tenantId: r.tenant_id,
      createdAt: r.created_at,
    }));
  }

  async createApiKey(
    conn: SqlExecutor,
    input: {
      name: string;
      tenantId: string;
      branch: string;
      environment?: "live" | "test";
      role?: string;
      scopes?: string[];
      createdBy?: string;
    },
  ): Promise<{ apiKey: string; info: ApiKeyInfo }> {
    const env = input.environment ?? (input.branch === "main" ? "live" : "test");
    const secretPart = generateOpaqueToken(24);
    const apiKey = `cb_${env}_${secretPart}`;
    const prefix = apiKey.slice(0, 14);
    const keyHash = await sha256Hex(apiKey);
    const id = crypto.randomUUID();
    const role = input.role ?? "service";
    const scopes = input.scopes ?? [];
    const createdAt = new Date().toISOString();

    await conn.execute(
      `INSERT INTO _cakebase_api_keys (id, name, prefix, key_hash, environment, tenant_id, branch, role, scopes_json, created_by, last_used_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.name,
        prefix,
        keyHash,
        env,
        input.tenantId,
        input.branch,
        role,
        JSON.stringify(scopes),
        input.createdBy ?? null,
        null,
        null,
        createdAt,
      ],
    );

    return {
      apiKey,
      info: {
        id,
        name: input.name,
        prefix,
        environment: env,
        tenantId: input.tenantId,
        branch: input.branch,
        role,
        scopes,
        createdBy: input.createdBy ?? null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt,
      },
    };
  }

  async verifyApiKey(
    conn: SqlExecutor,
    rawKey: string,
    expectedBranch?: string,
  ): Promise<ApiKeyInfo> {
    if (!rawKey.startsWith("cb_live_") && !rawKey.startsWith("cb_test_")) {
      throw new AuthError("Invalid API key format", 401, "INVALID_API_KEY");
    }

    const keyHash = await sha256Hex(rawKey);
    const res = await conn.query<ApiKeyRow>(
      `SELECT id, name, prefix, key_hash, environment, tenant_id, branch, role, scopes_json, created_by, last_used_at, revoked_at, created_at
       FROM _cakebase_api_keys WHERE key_hash = ?`,
      [keyHash],
    );

    const row = res.rows[0];
    if (!row || row.revoked_at !== null) {
      throw new AuthError("Invalid or revoked API key", 401, "INVALID_API_KEY");
    }

    if (expectedBranch !== undefined && row.branch !== expectedBranch) {
      throw new AuthError(
        `API key branch mismatch: key issued for "${row.branch}", used on "${expectedBranch}"`,
        401,
        "BRANCH_MISMATCH",
      );
    }

    const nowIso = new Date().toISOString();
    await conn.execute(`UPDATE _cakebase_api_keys SET last_used_at = ? WHERE id = ?`, [nowIso, row.id]);

    return {
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      environment: row.environment,
      tenantId: row.tenant_id,
      branch: row.branch,
      role: row.role,
      scopes: safeParseStringArray(row.scopes_json),
      createdBy: row.created_by,
      lastUsedAt: nowIso,
      revokedAt: row.revoked_at,
      createdAt: row.created_at,
    };
  }

  async listApiKeys(
    conn: SqlExecutor,
    input: { tenantId: string; branch?: string },
  ): Promise<ApiKeyInfo[]> {
    const where = ["tenant_id = ?"];
    const params: unknown[] = [input.tenantId];
    if (input.branch) {
      where.push("branch = ?");
      params.push(input.branch);
    }
    const res = await conn.query<ApiKeyRow>(
      `SELECT id, name, prefix, key_hash, environment, tenant_id, branch, role, scopes_json, created_by, last_used_at, revoked_at, created_at
       FROM _cakebase_api_keys WHERE ${where.join(" AND ")} ORDER BY created_at DESC`,
      params,
    );
    return res.rows.map((row) => ({
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      environment: row.environment,
      tenantId: row.tenant_id,
      branch: row.branch,
      role: row.role,
      scopes: safeParseStringArray(row.scopes_json),
      createdBy: row.created_by,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
      createdAt: row.created_at,
    }));
  }

  async revokeApiKey(conn: SqlExecutor, id: string, tenantId: string): Promise<boolean> {
    const existing = await conn.query<{ id: string }>(
      `SELECT id FROM _cakebase_api_keys WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL`,
      [id, tenantId],
    );
    if (existing.rows.length === 0) return false;
    await conn.execute(`UPDATE _cakebase_api_keys SET revoked_at = ? WHERE id = ?`, [
      new Date().toISOString(),
      id,
    ]);
    return true;
  }

  async setupTotp(
    conn: SqlExecutor,
    input: { userId: string; accountName: string },
  ): Promise<{ secret: string; otpAuthUri: string; recoveryCodes: string[] }> {
    const secret = generateTotpSecret();
    const recoveryCodes = generateRecoveryCodes(8);
    const hashedCodes = await Promise.all(recoveryCodes.map((c) => sha256Hex(c)));
    const createdAt = new Date().toISOString();

    await conn.execute(`DELETE FROM _cakebase_totp WHERE user_id = ?`, [input.userId]);
    await conn.execute(
      `INSERT INTO _cakebase_totp (user_id, secret, verified, recovery_codes_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
      [input.userId, secret, 0, JSON.stringify(hashedCodes), createdAt],
    );

    const otpAuthUri = buildOtpAuthUri({
      secret,
      accountName: input.accountName,
      issuer: this.issuer,
    });

    return { secret, otpAuthUri, recoveryCodes };
  }

  async confirmTotp(conn: SqlExecutor, userId: string, code: string): Promise<boolean> {
    const res = await conn.query<TotpRow>(
      `SELECT user_id, secret, verified, recovery_codes_json, created_at FROM _cakebase_totp WHERE user_id = ?`,
      [userId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AuthError("TOTP not initialized for user", 404, "TOTP_NOT_FOUND");
    }

    const valid = await verifyTotpCode(row.secret, code);
    if (!valid) {
      return false;
    }

    await conn.execute(`UPDATE _cakebase_totp SET verified = 1 WHERE user_id = ?`, [userId]);
    return true;
  }

  async verifyTotp(conn: SqlExecutor, userId: string, code: string): Promise<boolean> {
    const res = await conn.query<TotpRow>(
      `SELECT user_id, secret, verified, recovery_codes_json, created_at FROM _cakebase_totp WHERE user_id = ?`,
      [userId],
    );
    const row = res.rows[0];
    if (!row) return false;

    if (await verifyTotpCode(row.secret, code)) {
      return true;
    }

    // Check recovery codes
    const codeHash = await sha256Hex(code.trim());
    const storedHashes = safeParseStringArray(row.recovery_codes_json);
    const idx = storedHashes.indexOf(codeHash);
    if (idx !== -1) {
      storedHashes.splice(idx, 1);
      await conn.execute(`UPDATE _cakebase_totp SET recovery_codes_json = ? WHERE user_id = ?`, [
        JSON.stringify(storedHashes),
        userId,
      ]);
      return true;
    }

    return false;
  }

  createWebAuthnChallenge(params: {
    rpId: string;
    origin: string;
    userId?: string;
    ttlSeconds?: number;
  }): WebAuthnChallenge {
    const challenge = createChallengeHelper(params);
    this.webauthnChallenges.set(challenge.challenge, challenge);
    return challenge;
  }

  private consumeWebAuthnChallenge(challengeStr: string): WebAuthnChallenge {
    const stored = this.webauthnChallenges.get(challengeStr);
    if (!stored) {
      throw new AuthError("Unknown or expired WebAuthn challenge", 400, "INVALID_CHALLENGE");
    }
    this.webauthnChallenges.delete(challengeStr);
    return stored;
  }

  async verifyWebAuthnRegistration(
    conn: SqlExecutor,
    input: WebAuthnRegistrationInput & { userId: string; challenge: string | WebAuthnChallenge },
  ): Promise<StoredWebAuthnCredential> {
    const expectedChallenge =
      typeof input.challenge === "string"
        ? this.consumeWebAuthnChallenge(input.challenge)
        : input.challenge;

    const cred = await verifyRegistrationHelper(input, expectedChallenge);
    await conn.execute(
      `INSERT INTO _cakebase_webauthn_creds (id, user_id, credential_id, public_key_spki, counter, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        crypto.randomUUID(),
        input.userId,
        cred.credentialId,
        cred.publicKeySpki,
        cred.counter,
        new Date().toISOString(),
      ],
    );
    return cred;
  }

  async verifyWebAuthnAssertion(
    conn: SqlExecutor,
    input: WebAuthnAssertionInput & { challenge: string | WebAuthnChallenge },
  ): Promise<{ verified: true; userId: string; newCounter: number }> {
    const expectedChallenge =
      typeof input.challenge === "string"
        ? this.consumeWebAuthnChallenge(input.challenge)
        : input.challenge;

    const res = await conn.query<WebAuthnCredRow>(
      `SELECT id, user_id, credential_id, public_key_spki, counter, created_at
       FROM _cakebase_webauthn_creds WHERE credential_id = ?`,
      [input.credentialId],
    );
    const row = res.rows[0];
    if (!row) {
      throw new AuthError("WebAuthn credential not found", 404, "CREDENTIAL_NOT_FOUND");
    }

    const result = await verifyAssertionHelper(
      input,
      {
        credentialId: row.credential_id,
        publicKeySpki: row.public_key_spki,
        counter: row.counter,
      },
      expectedChallenge,
    );

    await conn.execute(`UPDATE _cakebase_webauthn_creds SET counter = ? WHERE id = ?`, [
      result.newCounter,
      row.id,
    ]);

    return { verified: true, userId: row.user_id, newCounter: result.newCounter };
  }

  async createOAuthAuthUrl(
    conn: SqlExecutor,
    input: {
      provider: string;
      redirectUri?: string;
      branch: string;
      tenantId: string;
      extraParams?: Record<string, string>;
    },
  ): Promise<{ url: string; state: string }> {
    const provider = this.oauthRegistry.get(input.provider);
    if (!provider) {
      throw new AuthError(`Unknown OAuth provider "${input.provider}"`, 404, "UNKNOWN_PROVIDER");
    }

    const { url, stateRecord } = await createOAuthUrlHelper({
      provider,
      redirectUri: input.redirectUri,
      branch: input.branch,
      tenantId: input.tenantId,
      extraParams: input.extraParams,
    });

    await conn.execute(
      `INSERT INTO _cakebase_oauth_states (state, nonce, verifier, provider, redirect_uri, branch, tenant_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        stateRecord.state,
        stateRecord.nonce,
        stateRecord.verifier,
        stateRecord.provider,
        stateRecord.redirectUri,
        stateRecord.branch,
        stateRecord.tenantId,
        stateRecord.createdAt,
      ],
    );

    return { url, state: stateRecord.state };
  }

  async handleOAuthCallback(
    conn: SqlExecutor,
    input: {
      provider: string;
      code: string;
      state: string;
      fetchImpl?: FetchLike;
    },
  ): Promise<AuthTokensResponse> {
    const provider = this.oauthRegistry.get(input.provider);
    if (!provider) {
      throw new AuthError(`Unknown OAuth provider "${input.provider}"`, 404, "UNKNOWN_PROVIDER");
    }

    const stateRes = await conn.query<OAuthStateRow>(
      `SELECT state, nonce, verifier, provider, redirect_uri, branch, tenant_id, created_at
       FROM _cakebase_oauth_states WHERE state = ?`,
      [input.state],
    );
    const stateRow = stateRes.rows[0];
    if (!stateRow) {
      throw new AuthError("Invalid or expired OAuth state", 400, "INVALID_OAUTH_STATE");
    }

    // Consume state (single-use)
    await conn.execute(`DELETE FROM _cakebase_oauth_states WHERE state = ?`, [input.state]);

    const expectedState: OAuthStateRecord = {
      state: stateRow.state,
      nonce: stateRow.nonce,
      verifier: stateRow.verifier,
      provider: stateRow.provider,
      redirectUri: stateRow.redirect_uri,
      branch: stateRow.branch,
      tenantId: stateRow.tenant_id,
      createdAt: Number(stateRow.created_at),
    };

    const callbackResult = await handleOAuthCallbackHelper({
      provider,
      code: input.code,
      returnedState: input.state,
      expectedState,
      fetchImpl: input.fetchImpl ?? this.fetchImpl,
    });

    const email = (
      callbackResult.profile.email ??
      `${callbackResult.profile.providerAccountId}@${provider.name}.oauth.local`
    ).toLowerCase();

    const existing = await conn.query<UserRow>(
      `SELECT id, email, password_hash, role, tenant_id, branch, claims_json, created_at
       FROM _cakebase_users WHERE tenant_id = ? AND branch = ? AND email = ?`,
      [expectedState.tenantId, expectedState.branch, email],
    );

    let publicUser: PublicUser;
    if (existing.rows[0]) {
      publicUser = await this.toPublicUser(conn, existing.rows[0]);
    } else {
      const id = crypto.randomUUID();
      const randomPassword = await hashPassword(generateOpaqueToken(32));
      const claims = {
        oauthProvider: provider.name,
        oauthAccountId: callbackResult.profile.providerAccountId,
        ...(callbackResult.profile.name ? { name: callbackResult.profile.name } : {}),
      };
      const createdAt = new Date().toISOString();

      await conn.execute(
        `INSERT INTO _cakebase_users (id, email, password_hash, role, tenant_id, branch, claims_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, email, randomPassword, "user", expectedState.tenantId, expectedState.branch, JSON.stringify(claims), createdAt],
      );

      publicUser = {
        id,
        email,
        role: "user",
        tenantId: expectedState.tenantId,
        branch: expectedState.branch,
        claims,
        orgIds: [],
        totpEnabled: false,
        createdAt,
      };
    }

    return this.issueSessionTokens(conn, publicUser);
  }

  async sendEmail(
    conn: SqlExecutor,
    branch: string,
    tenantId: string,
    msg: EmailMessage,
    liveSender?: LiveEmailSender,
  ): Promise<SendEmailResult> {
    return sendEmail(conn, branch, tenantId, msg, liveSender ?? this.liveEmailSender);
  }

  async authenticateRequest(
    conn: SqlExecutor,
    req: Request,
    expectedBranch: string,
  ): Promise<AuthenticatedPrincipal | null> {
    const xApiKey = req.headers.get("x-api-key")?.trim();
    if (xApiKey) {
      const info = await this.verifyApiKey(conn, xApiKey, expectedBranch);
      return {
        kind: "api_key",
        userId: `api_key:${info.id}`,
        role: info.role,
        tenantId: info.tenantId,
        branch: info.branch,
        orgIds: [],
        claims: { scopes: info.scopes, apiKeyName: info.name },
        scopes: info.scopes,
        apiKeyId: info.id,
      };
    }

    const authHeader = req.headers.get("authorization")?.trim();
    if (!authHeader) return null;

    const match = /^Bearer\s+(.+)$/i.exec(authHeader);
    if (!match) return null;
    const token = match[1]!.trim();

    if (token.startsWith("cb_live_") || token.startsWith("cb_test_")) {
      const info = await this.verifyApiKey(conn, token, expectedBranch);
      return {
        kind: "api_key",
        userId: `api_key:${info.id}`,
        role: info.role,
        tenantId: info.tenantId,
        branch: info.branch,
        orgIds: [],
        claims: { scopes: info.scopes, apiKeyName: info.name },
        scopes: info.scopes,
        apiKeyId: info.id,
      };
    }

    const payload = await this.verifyAccessToken(token, expectedBranch);
    return {
      kind: "jwt",
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
      tenantId: payload.tenantId,
      branch: payload.branch,
      orgIds: payload.orgIds ?? [],
      claims: payload.claims ?? {},
    };
  }
}
