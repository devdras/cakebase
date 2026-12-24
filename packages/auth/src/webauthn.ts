import { base64UrlDecode, base64UrlEncode, generateOpaqueToken } from "./jwt.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface WebAuthnChallenge {
  challenge: string;
  rpId: string;
  origin: string;
  userId?: string;
  createdAt: number;
  expiresAt: number;
}

export interface WebAuthnRegistrationInput {
  credentialId: string;
  clientDataJSON: string; // base64url
  authenticatorData: string; // base64url
  publicKeySpki: string; // base64url-encoded SPKI ECDSA P-256 public key
}

export interface WebAuthnAssertionInput {
  credentialId: string;
  clientDataJSON: string; // base64url
  authenticatorData: string; // base64url
  signature: string; // base64url (IEEE P1363 raw 64-byte OR ASN.1 DER)
}

export interface StoredWebAuthnCredential {
  credentialId: string;
  publicKeySpki: string;
  counter: number;
}

interface ClientDataJson {
  type?: string;
  challenge?: string;
  origin?: string;
}

export function createWebAuthnChallenge(params: {
  rpId: string;
  origin: string;
  userId?: string;
  ttlSeconds?: number;
}): WebAuthnChallenge {
  const now = Date.now();
  const ttlMs = (params.ttlSeconds ?? 300) * 1000;
  return {
    challenge: generateOpaqueToken(32),
    rpId: params.rpId,
    origin: params.origin,
    userId: params.userId,
    createdAt: now,
    expiresAt: now + ttlMs,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

async function verifyRpIdAndClientData(
  clientDataJSONB64: string,
  authenticatorDataB64: string,
  expectedType: "webauthn.create" | "webauthn.get",
  expectedChallenge: WebAuthnChallenge,
): Promise<{
  clientDataBytes: Uint8Array<ArrayBuffer>;
  authDataBytes: Uint8Array<ArrayBuffer>;
  counter: number;
}> {
  if (Date.now() > expectedChallenge.expiresAt) {
    throw new Error("WebAuthn challenge has expired");
  }

  const clientDataBytes = base64UrlDecode(clientDataJSONB64);
  let clientData: ClientDataJson;
  try {
    clientData = JSON.parse(decoder.decode(clientDataBytes)) as ClientDataJson;
  } catch {
    throw new Error("Invalid WebAuthn clientDataJSON");
  }

  if (clientData.type !== expectedType) {
    throw new Error(`Invalid WebAuthn type: expected "${expectedType}", got "${String(clientData.type)}"`);
  }
  if (clientData.challenge !== expectedChallenge.challenge) {
    throw new Error("WebAuthn challenge mismatch");
  }
  if (clientData.origin !== expectedChallenge.origin) {
    throw new Error(
      `WebAuthn origin mismatch: expected "${expectedChallenge.origin}", got "${String(clientData.origin)}"`,
    );
  }

  const authDataBytes = base64UrlDecode(authenticatorDataB64);
  if (authDataBytes.length < 37) {
    throw new Error("Invalid WebAuthn authenticatorData length");
  }

  const rpIdHash = authDataBytes.subarray(0, 32);
  const expectedRpIdHash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(expectedChallenge.rpId)),
  );
  if (!bytesEqual(rpIdHash, expectedRpIdHash)) {
    throw new Error("WebAuthn rpIdHash mismatch");
  }

  const flags = authDataBytes[32]!;
  // Bit 0 is User Present (UP)
  if ((flags & 0x01) === 0) {
    throw new Error("WebAuthn user presence flag not set");
  }

  const view = new DataView(authDataBytes.buffer, authDataBytes.byteOffset, authDataBytes.byteLength);
  const counter = view.getUint32(33, false);

  return { clientDataBytes, authDataBytes, counter };
}

function derToRawEcdsaP256(der: Uint8Array): Uint8Array<ArrayBuffer> {
  if (der.length === 64) {
    const out = new Uint8Array(new ArrayBuffer(64));
    out.set(der);
    return out;
  }
  // Minimal ASN.1 DER sequence parser: 0x30 <len> 0x02 <rLen> <r> 0x02 <sLen> <s>
  if (der.length < 8 || der[0] !== 0x30) {
    throw new Error("Invalid ECDSA signature encoding");
  }
  let offset = 2;
  if (der[1]! & 0x80) {
    const lenBytes = der[1]! & 0x7f;
    offset = 2 + lenBytes;
  }
  if (der[offset] !== 0x02) {
    throw new Error("Invalid ECDSA DER signature: missing r integer");
  }
  const rLen = der[offset + 1]!;
  const rStart = offset + 2;
  const rEnd = rStart + rLen;
  let r = der.subarray(rStart, rEnd);

  offset = rEnd;
  if (der[offset] !== 0x02) {
    throw new Error("Invalid ECDSA DER signature: missing s integer");
  }
  const sLen = der[offset + 1]!;
  const sStart = offset + 2;
  const sEnd = sStart + sLen;
  let s = der.subarray(sStart, sEnd);

  // Strip leading sign padding zeros
  while (r.length > 32 && r[0] === 0) r = r.subarray(1);
  while (s.length > 32 && s[0] === 0) s = s.subarray(1);

  if (r.length > 32 || s.length > 32) {
    throw new Error("Invalid ECDSA P-256 integer length");
  }

  const raw = new Uint8Array(new ArrayBuffer(64));
  raw.set(r, 32 - r.length);
  raw.set(s, 64 - s.length);
  return raw;
}

export async function verifyWebAuthnRegistration(
  input: WebAuthnRegistrationInput,
  expectedChallenge: WebAuthnChallenge,
): Promise<StoredWebAuthnCredential> {
  if (!input.credentialId) {
    throw new Error("Missing WebAuthn credentialId");
  }

  const { counter } = await verifyRpIdAndClientData(
    input.clientDataJSON,
    input.authenticatorData,
    "webauthn.create",
    expectedChallenge,
  );

  // Validate that the provided SPKI bytes import cleanly as an ECDSA P-256 public key
  const spkiBytes = base64UrlDecode(input.publicKeySpki);
  await crypto.subtle.importKey(
    "spki",
    spkiBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["verify"],
  );

  return {
    credentialId: input.credentialId,
    publicKeySpki: base64UrlEncode(spkiBytes),
    counter,
  };
}

export async function verifyWebAuthnAssertion(
  input: WebAuthnAssertionInput,
  storedCredential: StoredWebAuthnCredential,
  expectedChallenge: WebAuthnChallenge,
): Promise<{ verified: true; newCounter: number }> {
  if (input.credentialId !== storedCredential.credentialId) {
    throw new Error("WebAuthn credential ID mismatch");
  }

  const { clientDataBytes, authDataBytes, counter } = await verifyRpIdAndClientData(
    input.clientDataJSON,
    input.authenticatorData,
    "webauthn.get",
    expectedChallenge,
  );

  if (storedCredential.counter > 0 && counter <= storedCredential.counter) {
    throw new Error("WebAuthn signature counter did not advance (possible cloned authenticator)");
  }

  const clientDataHash = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataBytes));
  const signedData = new Uint8Array(new ArrayBuffer(authDataBytes.length + clientDataHash.length));
  signedData.set(authDataBytes, 0);
  signedData.set(clientDataHash, authDataBytes.length);

  const spkiBytes = base64UrlDecode(storedCredential.publicKeySpki);
  const publicKey = await crypto.subtle.importKey(
    "spki",
    spkiBytes,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );

  const rawSig = derToRawEcdsaP256(base64UrlDecode(input.signature));
  const verified = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    publicKey,
    rawSig,
    signedData,
  );

  if (!verified) {
    throw new Error("Invalid WebAuthn assertion signature");
  }

  return { verified: true, newCounter: counter };
}
