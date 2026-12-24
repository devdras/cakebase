const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface JwtPayload {
  sub: string;
  email?: string;
  role: string;
  tenantId: string;
  branch: string;
  orgIds: string[];
  claims?: Record<string, unknown>;
  iat: number;
  exp: number;
  jti: string;
}

export type JwtSignInput = Omit<JwtPayload, "iat" | "exp" | "jti"> & {
  iat?: number;
  exp?: number;
  jti?: string;
};

export interface SignJwtOptions {
  expiresInSeconds?: number;
  nowSeconds?: number;
}

export interface VerifyJwtOptions {
  expectedBranch?: string;
  expectedTenantId?: string;
  nowSeconds?: number;
  clockToleranceSeconds?: number;
}

export function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLength);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export function generateOpaqueToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64UrlEncode(buf);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret) {
    throw new Error("JWT secret must not be empty");
  }
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signJwt(
  payload: JwtSignInput,
  secret: string,
  opts?: SignJwtOptions,
): Promise<string> {
  const now = opts?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = opts?.expiresInSeconds ?? 900;

  const fullPayload: JwtPayload = {
    ...payload,
    iat: payload.iat ?? now,
    exp: payload.exp ?? now + ttl,
    jti: payload.jti ?? crypto.randomUUID(),
  };

  const headerPart = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadPart = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${headerPart}.${payloadPart}`;

  const key = await importHmacKey(secret);
  const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  const sigPart = base64UrlEncode(new Uint8Array(sigBuffer));

  return `${signingInput}.${sigPart}`;
}

export async function verifyJwt(
  token: string,
  secret: string,
  opts?: VerifyJwtOptions,
): Promise<JwtPayload> {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid JWT format");
  }

  const [headerPart, payloadPart, sigPart] = parts as [string, string, string];
  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(decoder.decode(base64UrlDecode(headerPart))) as {
      alg?: string;
      typ?: string;
    };
  } catch {
    throw new Error("Invalid JWT header");
  }

  if (header.alg !== "HS256") {
    throw new Error(`Unsupported JWT algorithm: ${String(header.alg)}`);
  }

  const key = await importHmacKey(secret);
  const signingInput = `${headerPart}.${payloadPart}`;
  const sigBytes = base64UrlDecode(sigPart);

  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(signingInput));
  if (!valid) {
    throw new Error("Invalid JWT signature");
  }

  let payload: JwtPayload;
  try {
    payload = JSON.parse(decoder.decode(base64UrlDecode(payloadPart))) as JwtPayload;
  } catch {
    throw new Error("Invalid JWT payload");
  }

  if (typeof payload.sub !== "string" || typeof payload.exp !== "number") {
    throw new Error("Invalid JWT claims");
  }

  const now = opts?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = opts?.clockToleranceSeconds ?? 0;
  if (payload.exp + tolerance <= now) {
    throw new Error("JWT has expired");
  }

  if (opts?.expectedBranch !== undefined && payload.branch !== opts.expectedBranch) {
    throw new Error(
      `JWT branch mismatch: token issued for branch "${payload.branch}", cannot be used on branch "${opts.expectedBranch}"`,
    );
  }

  if (opts?.expectedTenantId !== undefined && payload.tenantId !== opts.expectedTenantId) {
    throw new Error(
      `JWT tenant mismatch: token issued for tenant "${payload.tenantId}", cannot be used on tenant "${opts.expectedTenantId}"`,
    );
  }

  return payload;
}
