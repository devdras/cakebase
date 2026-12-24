const SENSITIVE_KEYS = new Set([
	"password",
	"secret",
	"token",
	"authorization",
	"api_key",
	"apikey",
	"creditcard",
	"credit_card",
	"ssn",
	"cookie",
]);

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const API_KEY_PATTERN = /\b(?:cb_live_|cb_test_|sk-)[A-Za-z0-9_-]{6,}\b/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b/g;
const CC_PATTERN = /\b(?:\d[ -]*?){13,19}\b/g;

export function scrubString(input: string): string {
	if (!input) return input;
	let out = input;
	out = out.replace(BEARER_PATTERN, "[REDACTED_TOKEN]");
	out = out.replace(JWT_PATTERN, "[REDACTED_TOKEN]");
	out = out.replace(API_KEY_PATTERN, "[REDACTED_KEY]");
	out = out.replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");
	out = out.replace(SSN_PATTERN, "[REDACTED_SSN]");
	out = out.replace(CC_PATTERN, (match) => {
		const digitsOnly = match.replace(/\D/g, "");
		if (digitsOnly.length >= 13 && digitsOnly.length <= 19) {
			return "[REDACTED_CC]";
		}
		return match;
	});
	return out;
}

function isSensitiveKey(key: string): boolean {
	return SENSITIVE_KEYS.has(key.toLowerCase());
}

function scrubRecursive(value: unknown, seen: WeakSet<object>): unknown {
	if (typeof value === "string") {
		return scrubString(value);
	}
	if (value === null || value === undefined || typeof value !== "object") {
		return value;
	}
	if (value instanceof Date) {
		return new Date(value.getTime());
	}
	if (seen.has(value)) {
		return "[CIRCULAR]";
	}
	seen.add(value);

	if (Array.isArray(value)) {
		const arr = value.map((item) => scrubRecursive(item, seen));
		seen.delete(value);
		return arr;
	}

	const result: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
		if (isSensitiveKey(key)) {
			result[key] = "[REDACTED]";
		} else {
			result[key] = scrubRecursive(val, seen);
		}
	}
	seen.delete(value);
	return result;
}

export function scrubObject<T>(value: T): T {
	return scrubRecursive(value, new WeakSet<object>()) as T;
}
