import * as client from "openid-client";

export interface OidcSettings {
  issuer: string;
  clientId: string;
  clientSecret: string;
}

/** A failure with a message that is safe to show to the user. */
export class OidcError extends Error {
  constructor(message: string, readonly code: string = "oidc_failed") {
    super(message);
  }
}

export interface OidcStart {
  url: string;
  state: string;
  nonce: string;
  verifier: string;
}

export interface OidcIdentity {
  issuer: string;
  sub: string;
}

const TIMEOUT_S = 10;

function clean(message: string, secret: string): string {
  const m = secret ? message.split(secret).join("[hidden]") : message;
  return m.length > 300 ? `${m.slice(0, 300)}…` : m;
}

function reason(e: unknown, secret: string): string {
  const err = e as { message?: string; cause?: { message?: string; code?: string } };
  const cause = err.cause?.code ?? err.cause?.message;
  return clean([err.message ?? "unknown error", cause].filter(Boolean).join(" · "), secret);
}

/** Discovery (/.well-known/openid-configuration). Plain http is allowed for issuers on the owner's own network. */
export async function discover(s: OidcSettings): Promise<client.Configuration> {
  let url: URL;
  try {
    url = new URL(s.issuer);
  } catch {
    throw new OidcError("The issuer URL is not a valid address", "oidc_issuer_invalid");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new OidcError("The issuer URL must start with https:// or http://", "oidc_issuer_invalid");
  try {
    return await client.discovery(url, s.clientId, s.clientSecret, undefined, {
      timeout: TIMEOUT_S,
      execute: url.protocol === "http:" ? [client.allowInsecureRequests] : [],
    });
  } catch (e) {
    throw new OidcError(`Could not read the provider's configuration: ${reason(e, s.clientSecret)}`, "oidc_discovery_failed");
  }
}

export function configSummary(config: client.Configuration): { issuer: string; authorizationEndpoint: string | null; tokenEndpoint: string | null; pkce: boolean } {
  const m = config.serverMetadata();
  return {
    issuer: m.issuer,
    authorizationEndpoint: m.authorization_endpoint ?? null,
    tokenEndpoint: m.token_endpoint ?? null,
    pkce: m.code_challenge_methods_supported?.includes("S256") ?? true,
  };
}

/** Authorization request with PKCE (S256), state and nonce. */
export async function startAuthorization(config: client.Configuration, redirectUri: string): Promise<OidcStart> {
  const m = config.serverMetadata();
  if (!m.authorization_endpoint) throw new OidcError("The provider has no authorization endpoint", "oidc_discovery_failed");
  if (m.code_challenge_methods_supported && !m.code_challenge_methods_supported.includes("S256")) {
    throw new OidcError("The provider does not support PKCE (S256)", "oidc_no_pkce");
  }
  const verifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: "openid profile email",
    response_type: "code",
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
    nonce,
  });
  return { url: url.href, state, nonce, verifier };
}

/**
 * Exchanges the code and checks state, nonce, PKCE, issuer, audience, expiry and signature of the ID token.
 * `callbackUrl` is the redirect URI with the query string the provider sent.
 */
export async function finishAuthorization(config: client.Configuration, callbackUrl: URL, flow: { state: string; nonce: string; verifier: string }, secret: string): Promise<OidcIdentity> {
  try {
    const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: flow.verifier,
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims?.sub) throw new OidcError("The provider did not return a subject");
    return { issuer: config.serverMetadata().issuer, sub: claims.sub };
  } catch (e) {
    if (e instanceof OidcError) throw e;
    throw new OidcError(`Sign-in with the provider failed: ${reason(e, secret)}`);
  }
}
