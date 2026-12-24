const MAX_ERROR_MESSAGE_LENGTH = 512;

const SENSITIVE_PATTERNS: RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /((?:secret|password|token|api[_-]?key|master[_-]?key|dek|kek|value)\s*[:=]\s*)["']?[^\s"',;}{]+["']?/gi,
  /\b[A-Za-z0-9+/]{40,}={0,2}\b/g,
  /\b[0-9a-fA-F]{48,}\b/g,
];

/**
 * Redacts potential secret material and truncates error messages so plaintext
 * secrets are never leaked into logs, stack traces, or error responses.
 */
export function sanitizeErrorMessage(msg: string): string {
  let sanitized = String(msg);
  for (const pattern of SENSITIVE_PATTERNS) {
    sanitized = sanitized.replace(pattern, (_match, prefix?: string) => {
      if (typeof prefix === "string") {
        return `${prefix}[REDACTED]`;
      }
      return "[REDACTED]";
    });
  }
  sanitized = sanitized.replace(/[\r\n\0]+/g, " ").trim();
  if (sanitized.length > MAX_ERROR_MESSAGE_LENGTH) {
    sanitized = `${sanitized.slice(0, MAX_ERROR_MESSAGE_LENGTH)}...`;
  }
  return sanitized;
}

const INSPECT_CUSTOM = Symbol.for("nodejs.util.inspect.custom");

class BaseSecretError extends Error {
  constructor(name: string, message: string) {
    super(sanitizeErrorMessage(message));
    this.name = name;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  override toString(): string {
    return `${this.name}: ${this.message}`;
  }

  toJSON(): { name: string; message: string } {
    return {
      name: this.name,
      message: this.message,
    };
  }

  [INSPECT_CUSTOM](): string {
    return `${this.name}: ${this.message}`;
  }
}

export class SecretScopeError extends BaseSecretError {
  constructor(message: string) {
    super("SecretScopeError", message);
  }
}

export class SecretNotFoundError extends BaseSecretError {
  constructor(message: string) {
    super("SecretNotFoundError", message);
  }
}

export class SecretCryptoError extends BaseSecretError {
  constructor(message: string) {
    super("SecretCryptoError", message);
  }
}
