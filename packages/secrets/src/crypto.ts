import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { SecretCryptoError } from "./errors.ts";

const KEY_LENGTH = 32;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const ALGORITHM = "aes-256-gcm" as const;
const HKDF_SALT = "cakebase-kek-salt-v1";
const HKDF_INFO = "cakebase-kek";

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const BASE64_44_RE = /^[A-Za-z0-9+/]{43}=$/;

export interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
  authTag: string;
  algorithm: "aes-256-gcm";
}

export interface WrappedDek {
  ciphertext: string;
  iv: string;
  authTag: string;
  kekId: string;
  algorithm: "aes-256-gcm";
}

function assertKeyLength(key: Uint8Array, label: string): void {
  if (!(key instanceof Uint8Array) || key.byteLength !== KEY_LENGTH) {
    throw new SecretCryptoError(`${label} must be exactly ${KEY_LENGTH} bytes`);
  }
}

function encryptRaw(
  plaintext: Uint8Array,
  key: Uint8Array,
  aad: string,
): EncryptedEnvelope {
  assertKeyLength(key, "Encryption key");
  const iv = randomBytes(IV_LENGTH);
  try {
    const cipher = createCipheriv(ALGORITHM, key, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      ciphertext: encrypted.toString("base64"),
      iv: iv.toString("base64"),
      authTag: authTag.toString("base64"),
      algorithm: ALGORITHM,
    };
  } catch {
    throw new SecretCryptoError("Failed to encrypt secret payload");
  }
}

function decryptRaw(
  envelope: EncryptedEnvelope,
  key: Uint8Array,
  aad: string,
): Uint8Array {
  assertKeyLength(key, "Decryption key");
  if (!envelope || envelope.algorithm !== ALGORITHM) {
    throw new SecretCryptoError("Unsupported encryption algorithm");
  }
  try {
    const iv = Buffer.from(envelope.iv, "base64");
    const authTag = Buffer.from(envelope.authTag, "base64");
    const ciphertext = Buffer.from(envelope.ciphertext, "base64");

    if (iv.byteLength !== IV_LENGTH || authTag.byteLength !== AUTH_TAG_LENGTH) {
      throw new SecretCryptoError("Malformed encryption envelope");
    }

    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return new Uint8Array(decrypted);
  } catch (err) {
    if (err instanceof SecretCryptoError) {
      throw err;
    }
    throw new SecretCryptoError("Failed to decrypt secret payload");
  }
}

export function generateMasterKey(): Uint8Array {
  return new Uint8Array(randomBytes(KEY_LENGTH));
}

export function generateDek(): Uint8Array {
  return new Uint8Array(randomBytes(KEY_LENGTH));
}

/**
 * Parses a master key from a 32-byte Uint8Array, 64-char hex string,
 * 44-char base64 string, or arbitrary passphrase (derived with HKDF-SHA256).
 */
export function parseMasterKey(raw: string | Uint8Array): Uint8Array {
  if (raw instanceof Uint8Array) {
    if (raw.byteLength !== KEY_LENGTH) {
      throw new SecretCryptoError(
        `Master key bytes must be exactly ${KEY_LENGTH} bytes`,
      );
    }
    return Uint8Array.from(raw);
  }

  if (typeof raw !== "string" || raw.length === 0) {
    throw new SecretCryptoError("Master key must not be empty");
  }

  if (HEX_64_RE.test(raw)) {
    return new Uint8Array(Buffer.from(raw, "hex"));
  }

  if (BASE64_44_RE.test(raw)) {
    const decoded = Buffer.from(raw, "base64");
    if (decoded.byteLength === KEY_LENGTH) {
      return new Uint8Array(decoded);
    }
  }

  const derived = hkdfSync("sha256", raw, HKDF_SALT, HKDF_INFO, KEY_LENGTH);
  return new Uint8Array(derived);
}

export function encryptEnvelope(
  plaintext: string,
  dek: Uint8Array,
  aad: string,
): EncryptedEnvelope {
  return encryptRaw(Buffer.from(plaintext, "utf8"), dek, aad);
}

export function decryptEnvelope(
  envelope: EncryptedEnvelope,
  dek: Uint8Array,
  aad: string,
): string {
  const bytes = decryptRaw(envelope, dek, aad);
  return Buffer.from(bytes).toString("utf8");
}

export function wrapDek(
  dek: Uint8Array,
  kek: Uint8Array,
  kekId: string,
): WrappedDek {
  assertKeyLength(dek, "DEK");
  assertKeyLength(kek, "KEK");
  if (!kekId) {
    throw new SecretCryptoError("KEK id must not be empty");
  }
  const envelope = encryptRaw(dek, kek, `cakebase-dek:${kekId}`);
  return {
    ...envelope,
    kekId,
  };
}

export function unwrapDek(wrapped: WrappedDek, kek: Uint8Array): Uint8Array {
  assertKeyLength(kek, "KEK");
  if (!wrapped || !wrapped.kekId) {
    throw new SecretCryptoError("Malformed wrapped DEK");
  }
  const dek = decryptRaw(wrapped, kek, `cakebase-dek:${wrapped.kekId}`);
  if (dek.byteLength !== KEY_LENGTH) {
    throw new SecretCryptoError("Unwrapped DEK has invalid length");
  }
  return dek;
}
