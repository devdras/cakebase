export {
  SecretScopeError,
  SecretNotFoundError,
  SecretCryptoError,
  sanitizeErrorMessage,
} from "./errors.ts";

export {
  generateMasterKey,
  generateDek,
  parseMasterKey,
  encryptEnvelope,
  decryptEnvelope,
  wrapDek,
  unwrapDek,
  type EncryptedEnvelope,
  type WrappedDek,
} from "./crypto.ts";

export {
  SecretsVault,
  EnvKekProvider,
  StaticKekProvider,
  type SecretScope,
  type KekProvider,
  type SecretMetadata,
  type SecretAuditAction,
  type SecretAuditOutcome,
  type SecretAuditEntry,
  type SecretsVaultOptions,
} from "./vault.ts";
