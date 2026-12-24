const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(data: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";

  for (let i = 0; i < data.length; i++) {
    value = (value << 8) | data[i]!;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }

  return output;
}

export function base32Decode(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.toUpperCase().replace(/[\s=]+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]!);
    if (idx === -1) {
      throw new Error(`Invalid Base32 character: "${cleaned[i]}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  const buffer = new ArrayBuffer(out.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    bytes[i] = out[i]!;
  }
  return bytes;
}

export function generateTotpSecret(byteLength = 20): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base32Encode(bytes);
}

export interface TotpOptions {
  timestampMs?: number;
  stepSeconds?: number;
  digits?: number;
}

export async function generateTotpCode(secret: string, opts?: TotpOptions): Promise<string> {
  const stepSeconds = opts?.stepSeconds ?? 30;
  const digits = opts?.digits ?? 6;
  const timestampMs = opts?.timestampMs ?? Date.now();
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);

  const counterBuf = new ArrayBuffer(8);
  const counterView = new DataView(counterBuf);
  const high = Math.floor(counter / 0x1_0000_0000);
  const low = counter >>> 0;
  counterView.setUint32(0, high, false);
  counterView.setUint32(4, low, false);

  const secretBytes = base32Decode(secret);
  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );

  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBuf));
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);

  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, "0");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyTotpCode(
  secret: string,
  code: string,
  opts?: TotpOptions & { window?: number },
): Promise<boolean> {
  const normalized = code.replace(/\s+/g, "");
  const digits = opts?.digits ?? 6;
  if (!/^\d+$/.test(normalized) || normalized.length !== digits) {
    return false;
  }

  const stepSeconds = opts?.stepSeconds ?? 30;
  const timestampMs = opts?.timestampMs ?? Date.now();
  const window = opts?.window ?? 1;

  for (let offset = -window; offset <= window; offset++) {
    const candidate = await generateTotpCode(secret, {
      timestampMs: timestampMs + offset * stepSeconds * 1000,
      stepSeconds,
      digits,
    });
    if (timingSafeEqual(candidate, normalized)) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(params: {
  secret: string;
  accountName: string;
  issuer: string;
  digits?: number;
  period?: number;
}): string {
  const digits = params.digits ?? 6;
  const period = params.period ?? 30;
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.accountName)}`;
  const qs = new URLSearchParams({
    secret: params.secret,
    issuer: params.issuer,
    algorithm: "SHA1",
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${qs.toString()}`;
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    let hex = "";
    for (let j = 0; j < bytes.length; j++) {
      hex += bytes[j]!.toString(16).padStart(2, "0");
    }
    codes.push(`${hex.slice(0, 5)}-${hex.slice(5, 10)}`);
  }
  return codes;
}
