export { hashPassword, verifyPassword } from "./password.ts";
export {
  base64UrlDecode,
  base64UrlEncode,
  generateOpaqueToken,
  sha256Hex,
  signJwt,
  verifyJwt,
  type JwtPayload,
  type JwtSignInput,
  type SignJwtOptions,
  type VerifyJwtOptions,
} from "./jwt.ts";
export {
  OAuthProviderRegistry,
  createOAuthAuthUrl,
  generatePkcePair,
  handleOAuthCallback,
  type FetchLike,
  type OAuthCallbackResult,
  type OAuthProviderConfig,
  type OAuthStateRecord,
  type OAuthUserProfile,
  type PkcePair,
} from "./oauth.ts";
export {
  createWebAuthnChallenge,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
  type StoredWebAuthnCredential,
  type WebAuthnAssertionInput,
  type WebAuthnChallenge,
  type WebAuthnRegistrationInput,
} from "./webauthn.ts";
export {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  generateRecoveryCodes,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode,
  type TotpOptions,
} from "./totp.ts";
export {
  compileRlsExpression,
  evaluateRls,
  type CompiledRlsExpression,
  type RlsAuthContext,
  type RlsContext,
} from "./rls.ts";
export {
  renderEmailTemplate,
  sendEmail,
  type EmailMessage,
  type EmailTemplateName,
  type LiveEmailSender,
  type SendEmailResult,
  type SupportedLocale,
} from "./email.ts";
export {
  AuthError,
  AuthService,
  type ApiKeyInfo,
  type AuthServiceOptions,
  type AuthTokensResponse,
  type AuthenticatedPrincipal,
  type OrgMemberRecord,
  type OrgRecord,
  type PublicUser,
} from "./service.ts";
