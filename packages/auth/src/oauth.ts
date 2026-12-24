import { base64UrlEncode, generateOpaqueToken } from "./jwt.ts";

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface OAuthProviderConfig {
  name: string;
  clientId: string;
  clientSecret?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userinfoEndpoint: string;
  scopes: string[];
  redirectUri?: string;
  useOidcNonce?: boolean;
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: "S256";
}

export interface OAuthStateRecord {
  state: string;
  nonce: string;
  verifier: string;
  provider: string;
  redirectUri: string;
  branch: string;
  tenantId: string;
  createdAt: number;
}

export interface OAuthUserProfile {
  provider: string;
  providerAccountId: string;
  email?: string;
  name?: string;
  raw: Record<string, unknown>;
}

export interface OAuthCallbackResult {
  profile: OAuthUserProfile;
  tokens: {
    accessToken: string;
    refreshToken?: string;
    idToken?: string;
    expiresIn?: number;
  };
  state: OAuthStateRecord;
}

export async function generatePkcePair(): Promise<PkcePair> {
  const verifier = generateOpaqueToken(32);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = base64UrlEncode(new Uint8Array(digest));
  return { verifier, challenge, method: "S256" };
}

export class OAuthProviderRegistry {
  private readonly providers = new Map<string, OAuthProviderConfig>();

  register(config: OAuthProviderConfig): void {
    this.providers.set(config.name.toLowerCase(), config);
  }

  get(name: string): OAuthProviderConfig | undefined {
    return this.providers.get(name.toLowerCase());
  }

  list(): OAuthProviderConfig[] {
    return Array.from(this.providers.values());
  }
}

export async function createOAuthAuthUrl(params: {
  provider: OAuthProviderConfig;
  redirectUri?: string;
  branch: string;
  tenantId: string;
  extraParams?: Record<string, string>;
}): Promise<{ url: string; stateRecord: OAuthStateRecord }> {
  const redirectUri = params.redirectUri ?? params.provider.redirectUri;
  if (!redirectUri) {
    throw new Error(`Missing redirectUri for OAuth provider "${params.provider.name}"`);
  }

  const pkce = await generatePkcePair();
  const state = generateOpaqueToken(24);
  const nonce = generateOpaqueToken(24);

  const authUrl = new URL(params.provider.authorizationEndpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", params.provider.clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", params.provider.scopes.join(" "));
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", pkce.method);

  if (params.provider.useOidcNonce !== false) {
    authUrl.searchParams.set("nonce", nonce);
  }

  if (params.extraParams) {
    for (const [k, v] of Object.entries(params.extraParams)) {
      authUrl.searchParams.set(k, v);
    }
  }

  const stateRecord: OAuthStateRecord = {
    state,
    nonce,
    verifier: pkce.verifier,
    provider: params.provider.name,
    redirectUri,
    branch: params.branch,
    tenantId: params.tenantId,
    createdAt: Date.now(),
  };

  return { url: authUrl.toString(), stateRecord };
}

function decodeJwtPayloadUnsafe(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const normalized = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function handleOAuthCallback(params: {
  provider: OAuthProviderConfig;
  code: string;
  returnedState: string;
  expectedState: OAuthStateRecord;
  fetchImpl?: FetchLike;
}): Promise<OAuthCallbackResult> {
  if (!params.returnedState || params.returnedState !== params.expectedState.state) {
    throw new Error("OAuth state mismatch");
  }
  if (params.provider.name.toLowerCase() !== params.expectedState.provider.toLowerCase()) {
    throw new Error("OAuth provider mismatch");
  }

  const fetchFn: FetchLike = params.fetchImpl ?? fetch;

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.expectedState.redirectUri,
    client_id: params.provider.clientId,
    code_verifier: params.expectedState.verifier,
  });
  if (params.provider.clientSecret) {
    body.set("client_secret", params.provider.clientSecret);
  }

  const tokenRes = await fetchFn(params.provider.tokenEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    },
    body: body.toString(),
  });

  if (!tokenRes.ok) {
    throw new Error(`OAuth token exchange failed with status ${tokenRes.status}`);
  }

  const tokenData = (await tokenRes.json()) as Record<string, unknown>;
  const accessToken = tokenData.access_token;
  if (typeof accessToken !== "string" || !accessToken) {
    throw new Error("OAuth token response missing access_token");
  }

  const idToken = typeof tokenData.id_token === "string" ? tokenData.id_token : undefined;
  if (idToken && params.provider.useOidcNonce !== false) {
    const idClaims = decodeJwtPayloadUnsafe(idToken);
    if (idClaims && typeof idClaims.nonce === "string" && idClaims.nonce !== params.expectedState.nonce) {
      throw new Error("OAuth OIDC nonce mismatch");
    }
  }

  const userinfoRes = await fetchFn(params.provider.userinfoEndpoint, {
    method: "GET",
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    },
  });

  if (!userinfoRes.ok) {
    throw new Error(`OAuth userinfo request failed with status ${userinfoRes.status}`);
  }

  const rawProfile = (await userinfoRes.json()) as Record<string, unknown>;
  const rawId = rawProfile.sub ?? rawProfile.id;
  if (rawId === undefined || rawId === null || String(rawId) === "") {
    throw new Error("OAuth userinfo response missing subject identifier");
  }

  return {
    profile: {
      provider: params.provider.name,
      providerAccountId: String(rawId),
      email: typeof rawProfile.email === "string" ? rawProfile.email : undefined,
      name: typeof rawProfile.name === "string" ? rawProfile.name : undefined,
      raw: rawProfile,
    },
    tokens: {
      accessToken,
      refreshToken: typeof tokenData.refresh_token === "string" ? tokenData.refresh_token : undefined,
      idToken,
      expiresIn: typeof tokenData.expires_in === "number" ? tokenData.expires_in : undefined,
    },
    state: params.expectedState,
  };
}
