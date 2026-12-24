import { describe, expect, test } from "bun:test";
import {
  SecretCryptoError,
  SecretNotFoundError,
  SecretScopeError,
  decryptEnvelope,
  encryptEnvelope,
  generateDek,
  generateMasterKey,
  parseMasterKey,
  sanitizeErrorMessage,
  unwrapDek,
  wrapDek,
} from "../src/index.ts";

describe("crypto", () => {
  test("encryptEnvelope and decryptEnvelope roundtrip", () => {
    const dek = generateDek();
    const plaintext = "super-sensitive-api-key-12345";
    const aad = "proj-1:main:runtime_secret:API_KEY";

    const envelope = encryptEnvelope(plaintext, dek, aad);
    expect(envelope.algorithm).toBe("aes-256-gcm");
    expect(envelope.ciphertext).not.toContain(plaintext);
    expect(decryptEnvelope(envelope, dek, aad)).toBe(plaintext);
  });

  test("encryptEnvelope generates unique IVs on every call", () => {
    const dek = generateDek();
    const aad = "proj-1:main:build_public:PUBLIC_URL";
    const e1 = encryptEnvelope("same-value", dek, aad);
    const e2 = encryptEnvelope("same-value", dek, aad);
    expect(e1.iv).not.toBe(e2.iv);
    expect(e1.ciphertext).not.toBe(e2.ciphertext);
  });

  test("decryptEnvelope rejects tampered ciphertext, authTag, IV, or AAD", () => {
    const dek = generateDek();
    const aad = "proj-1:main:runtime_secret:TOKEN";
    const envelope = encryptEnvelope("top-secret-value", dek, aad);

    // Tampered ciphertext
    const badCipher = Buffer.from(envelope.ciphertext, "base64");
    badCipher[0] ^= 0xff;
    expect(() =>
      decryptEnvelope(
        { ...envelope, ciphertext: badCipher.toString("base64") },
        dek,
        aad,
      ),
    ).toThrow(SecretCryptoError);

    // Tampered authTag
    const badTag = Buffer.from(envelope.authTag, "base64");
    badTag[0] ^= 0xff;
    expect(() =>
      decryptEnvelope(
        { ...envelope, authTag: badTag.toString("base64") },
        dek,
        aad,
      ),
    ).toThrow(SecretCryptoError);

    // Tampered IV
    const badIv = Buffer.from(envelope.iv, "base64");
    badIv[0] ^= 0xff;
    expect(() =>
      decryptEnvelope(
        { ...envelope, iv: badIv.toString("base64") },
        dek,
        aad,
      ),
    ).toThrow(SecretCryptoError);

    // Wrong AAD
    expect(() =>
      decryptEnvelope(envelope, dek, "proj-1:staging:runtime_secret:TOKEN"),
    ).toThrow(SecretCryptoError);

    // Wrong DEK
    expect(() => decryptEnvelope(envelope, generateDek(), aad)).toThrow(
      SecretCryptoError,
    );
  });

  test("parseMasterKey supports Uint8Array, hex, base64, and passphrase", () => {
    const raw = generateMasterKey();
    const fromBytes = parseMasterKey(raw);
    expect(Buffer.from(fromBytes).equals(Buffer.from(raw))).toBe(true);

    const hex = Buffer.from(raw).toString("hex");
    expect(hex.length).toBe(64);
    expect(Buffer.from(parseMasterKey(hex)).equals(Buffer.from(raw))).toBe(
      true,
    );

    const b64 = Buffer.from(raw).toString("base64");
    expect(b64.length).toBe(44);
    expect(Buffer.from(parseMasterKey(b64)).equals(Buffer.from(raw))).toBe(
      true,
    );

    const pass1 = parseMasterKey("my-strong-passphrase-for-cakebase");
    const pass2 = parseMasterKey("my-strong-passphrase-for-cakebase");
    const pass3 = parseMasterKey("different-passphrase-for-cakebase");
    expect(pass1.byteLength).toBe(32);
    expect(Buffer.from(pass1).equals(Buffer.from(pass2))).toBe(true);
    expect(Buffer.from(pass1).equals(Buffer.from(pass3))).toBe(false);

    expect(() => parseMasterKey("")).toThrow(SecretCryptoError);
    expect(() => parseMasterKey(new Uint8Array(16))).toThrow(SecretCryptoError);
  });

  test("wrapDek and unwrapDek roundtrip and reject wrong KEK or kekId", () => {
    const kek = generateMasterKey();
    const dek = generateDek();
    const wrapped = wrapDek(dek, kek, "kek-v1");

    expect(wrapped.kekId).toBe("kek-v1");
    expect(wrapped.algorithm).toBe("aes-256-gcm");

    const unwrapped = unwrapDek(wrapped, kek);
    expect(Buffer.from(unwrapped).equals(Buffer.from(dek))).toBe(true);

    // Wrong KEK
    expect(() => unwrapDek(wrapped, generateMasterKey())).toThrow(
      SecretCryptoError,
    );

    // Tampered kekId (bound via AAD)
    expect(() => unwrapDek({ ...wrapped, kekId: "kek-v2" }, kek)).toThrow(
      SecretCryptoError,
    );
  });
});

describe("errors & sanitization", () => {
  test("sanitizeErrorMessage redacts sensitive tokens and assignments", () => {
    const secretVal = ["sk", "live", "SUPERSECRET1234567890abcdef"].join("_");
    const msg = sanitizeErrorMessage(
      `Failed with Authorization: Bearer ${secretVal} and api_key=${secretVal}`,
    );
    expect(msg).not.toContain(secretVal);
    expect(msg).toContain("[REDACTED]");
  });

  test("error classes never leak secrets via message, toString, toJSON, or Bun.inspect", () => {
    const token = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abcdefghijklmnopqrst";
    const errors = [
      new SecretScopeError(`Denied token=${token}`),
      new SecretNotFoundError(`Missing secret=${token}`),
      new SecretCryptoError(`Decrypt failed with password=${token}`),
    ];
    for (const err of errors) {
      expect(err.message).not.toContain(token);
      expect(err.toString()).not.toContain(token);
      expect(JSON.stringify(err)).not.toContain(token);
      expect(Bun.inspect(err)).not.toContain(token);
    }
  });
});
