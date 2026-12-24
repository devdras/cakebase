import { describe, expect, it } from "bun:test";
import {
  base32Decode,
  base32Encode,
  base64UrlEncode,
  buildOtpAuthUri,
  createOAuthAuthUrl,
  createWebAuthnChallenge,
  generatePkcePair,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  handleOAuthCallback,
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
  verifyTotpCode,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
  type OAuthProviderConfig,
} from "../src/index.ts";

describe("password (Argon2id)", () => {
  it("hashes and verifies passwords correctly", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword("correct-horse-battery-staple", hash)).toBe(true);
    expect(await verifyPassword("wrong-password", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });
});

describe("jwt (WebCrypto HS256)", () => {
  const secret = "super-secret-signing-key-for-tests";

  it("signs and verifies a valid token with claims", async () => {
    const token = await signJwt(
      {
        sub: "user_1",
        email: "alice@example.com",
        role: "admin",
        tenantId: "tenant_a",
        branch: "main",
        orgIds: ["org_1"],
        claims: { tier: "pro" },
      },
      secret,
      { expiresInSeconds: 600, nowSeconds: 1_700_000_000 },
    );

    const payload = await verifyJwt(token, secret, {
      expectedBranch: "main",
      expectedTenantId: "tenant_a",
      nowSeconds: 1_700_000_100,
    });

    expect(payload.sub).toBe("user_1");
    expect(payload.role).toBe("admin");
    expect(payload.branch).toBe("main");
    expect(payload.orgIds).toEqual(["org_1"]);
    expect(payload.claims).toEqual({ tier: "pro" });
  });

  it("rejects cross-branch token replay", async () => {
    const token = await signJwt(
      {
        sub: "user_1",
        role: "user",
        tenantId: "default",
        branch: "preview-1",
        orgIds: [],
      },
      secret,
      { expiresInSeconds: 600 },
    );

    await expect(verifyJwt(token, secret, { expectedBranch: "main" })).rejects.toThrow(
      /branch mismatch/i,
    );
  });

  it("rejects expired tokens and tampered signatures", async () => {
    const token = await signJwt(
      {
        sub: "user_1",
        role: "user",
        tenantId: "default",
        branch: "main",
        orgIds: [],
      },
      secret,
      { expiresInSeconds: 10, nowSeconds: 1_700_000_000 },
    );

    await expect(verifyJwt(token, secret, { nowSeconds: 1_700_000_020 })).rejects.toThrow(
      /expired/i,
    );
    await expect(verifyJwt(token, "wrong-secret", { nowSeconds: 1_700_000_005 })).rejects.toThrow(
      /signature/i,
    );
  });
});

describe("totp (RFC 6238)", () => {
  it("matches RFC 6238 SHA-1 test vector (6 digits)", async () => {
    // RFC 6238 Appendix B secret: "12345678901234567890"
    const secret = base32Encode(new TextEncoder().encode("12345678901234567890"));
    expect(new TextDecoder().decode(base32Decode(secret))).toBe("12345678901234567890");
    // T = 59s -> 94287082 (8 digits) -> 287082 (6 digits)
    const code = await generateTotpCode(secret, { timestampMs: 59_000, digits: 6 });
    expect(code).toBe("287082");
  });

  it("verifies codes within ±1 step window and rejects stale codes", async () => {
    const secret = generateTotpSecret();
    const now = 1_700_000_000_000;
    const prevStep = await generateTotpCode(secret, { timestampMs: now - 30_000 });
    const nextStep = await generateTotpCode(secret, { timestampMs: now + 30_000 });
    const farStep = await generateTotpCode(secret, { timestampMs: now + 120_000 });

    expect(await verifyTotpCode(secret, prevStep, { timestampMs: now })).toBe(true);
    expect(await verifyTotpCode(secret, nextStep, { timestampMs: now })).toBe(true);
    expect(await verifyTotpCode(secret, farStep, { timestampMs: now })).toBe(false);

    const uri = buildOtpAuthUri({ secret, accountName: "alice@example.com", issuer: "Cakebase" });
    expect(uri.startsWith("otpauth://totp/Cakebase:alice%40example.com?")).toBe(true);
    expect(generateRecoveryCodes(4).length).toBe(4);
  });
});

describe("oauth (PKCE S256)", () => {
  const provider: OAuthProviderConfig = {
    name: "acme",
    clientId: "client_123",
    clientSecret: "secret_456",
    authorizationEndpoint: "https://idp.example.com/authorize",
    tokenEndpoint: "https://idp.example.com/token",
    userinfoEndpoint: "https://idp.example.com/userinfo",
    scopes: ["openid", "email", "profile"],
    redirectUri: "https://app.example.com/callback",
  };

  it("generates PKCE S256 pairs and executes callback exchange", async () => {
    const pkce = await generatePkcePair();
    expect(pkce.method).toBe("S256");
    expect(pkce.verifier.length).toBeGreaterThan(20);

    const { url, stateRecord } = await createOAuthAuthUrl({
      provider,
      branch: "main",
      tenantId: "default",
    });

    const parsed = new URL(url);
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsed.searchParams.get("state")).toBe(stateRecord.state);
    expect(parsed.searchParams.get("nonce")).toBe(stateRecord.nonce);

    const fakeIdToken = [
      base64UrlEncode(JSON.stringify({ alg: "none" })),
      base64UrlEncode(JSON.stringify({ sub: "idp_u1", nonce: stateRecord.nonce })),
      "sig",
    ].join(".");

    const result = await handleOAuthCallback({
      provider,
      code: "auth_code_xyz",
      returnedState: stateRecord.state,
      expectedState: stateRecord,
      fetchImpl: async (input, init) => {
        const target = String(input);
        if (target === provider.tokenEndpoint) {
          const bodyStr = String(init?.body ?? "");
          expect(bodyStr).toContain(`code_verifier=${encodeURIComponent(stateRecord.verifier)}`);
          return new Response(
            JSON.stringify({ access_token: "oauth_access_1", id_token: fakeIdToken }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (target === provider.userinfoEndpoint) {
          return new Response(
            JSON.stringify({ sub: "idp_u1", email: "oauth@example.com", name: "OAuth User" }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    expect(result.profile.email).toBe("oauth@example.com");
    expect(result.profile.providerAccountId).toBe("idp_u1");
    expect(result.tokens.accessToken).toBe("oauth_access_1");
  });
});

describe("webauthn (ECDSA P-256)", () => {
  async function buildAuthData(rpId: string, counter: number): Promise<Uint8Array<ArrayBuffer>> {
    const rpHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId)),
    );
    const buf = new ArrayBuffer(37);
    const out = new Uint8Array(buf);
    out.set(rpHash, 0);
    out[32] = 0x01; // User Present (UP)
    new DataView(buf).setUint32(33, counter, false);
    return out;
  }

  it("verifies registration and assertion roundtrip", async () => {
    const rpId = "example.com";
    const origin = "https://example.com";
    const kp = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;

    const spki = new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey));
    const regChallenge = createWebAuthnChallenge({ rpId, origin, userId: "u1" });
    const regClientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.create", challenge: regChallenge.challenge, origin }),
    );
    const regAuthData = await buildAuthData(rpId, 1);

    const stored = await verifyWebAuthnRegistration(
      {
        credentialId: "cred_123",
        clientDataJSON: base64UrlEncode(regClientData),
        authenticatorData: base64UrlEncode(regAuthData),
        publicKeySpki: base64UrlEncode(spki),
      },
      regChallenge,
    );

    expect(stored.credentialId).toBe("cred_123");

    const assertChallenge = createWebAuthnChallenge({ rpId, origin, userId: "u1" });
    const assertClientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: assertChallenge.challenge, origin }),
    );
    const assertAuthData = await buildAuthData(rpId, 2);

    const clientDataHash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", assertClientData),
    );
    const signedData = new Uint8Array(assertAuthData.length + clientDataHash.length);
    signedData.set(assertAuthData, 0);
    signedData.set(clientDataHash, assertAuthData.length);

    const sig = new Uint8Array(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, signedData),
    );

    const verified = await verifyWebAuthnAssertion(
      {
        credentialId: "cred_123",
        clientDataJSON: base64UrlEncode(assertClientData),
        authenticatorData: base64UrlEncode(assertAuthData),
        signature: base64UrlEncode(sig),
      },
      stored,
      assertChallenge,
    );

    expect(verified.verified).toBe(true);
    expect(verified.newCounter).toBe(2);

    // Reject wrong origin
    const badOriginData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: assertChallenge.challenge, origin: "https://evil.com" }),
    );
    await expect(
      verifyWebAuthnAssertion(
        {
          credentialId: "cred_123",
          clientDataJSON: base64UrlEncode(badOriginData),
          authenticatorData: base64UrlEncode(assertAuthData),
          signature: base64UrlEncode(sig),
        },
        stored,
        assertChallenge,
      ),
    ).rejects.toThrow(/origin mismatch/i);
  });
});
