import type { BotScope } from "./client.js";
import { IncommonError, isBotToken, retryAfterSeconds, timeoutMs, trustedOrigin } from "./transport.js";

export interface OAuthConfig {
  /** A fixed, trusted API origin, not a value from the callback. */
  origin: string;
  clientId: string;
  /** Exact registered URL, with no query or fragment. */
  redirectUri: string;
  scopes: readonly BotScope[];
}

export interface OAuthRequest {
  authorizationUrl: string;
  state: string;
  /** Secret: keep in the initiating browser's server-side session. */
  codeVerifier: string;
}

export interface OAuthExchangeOptions extends OAuthConfig {
  /** Values saved before redirecting the user, never read from the callback. */
  state: string;
  codeVerifier: string;
  /** Complete URL returned by the browser to the registered callback. */
  callbackUrl: string;
  timeoutMs?: number;
}

export interface OAuthToken {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  scopes: BotScope[];
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function checkConfig(config: OAuthConfig): string {
  const { clientId, redirectUri, scopes } = config;
  let redirect: URL;
  try {
    redirect = new URL(redirectUri);
  } catch {
    throw new IncommonError("invalid_oauth_request");
  }
  const local = redirect.protocol === "http:" &&
    (redirect.hostname === "localhost" || redirect.hostname === "127.0.0.1");
  if (typeof clientId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(clientId) ||
      redirect.href !== redirectUri || /[?#*]/.test(redirectUri) || redirect.username || redirect.password ||
      (redirect.protocol !== "https:" && !local)) {
    throw new IncommonError("invalid_oauth_request");
  }
  if (!Array.isArray(scopes) || scopes.length < 1 || scopes.length > 2 ||
      new Set(scopes).size !== scopes.length ||
      !Array.from(scopes).every((scope) => scope === "posts:read" || scope === "posts:write")) {
    throw new IncommonError("invalid_scope");
  }
  return trustedOrigin(config.origin);
}

/** Start a fresh public-client authorization code flow with S256 PKCE. */
export async function createOAuthRequest(config: OAuthConfig): Promise<OAuthRequest> {
  const url = new URL("/api/oauth/authorize", checkConfig(config));
  const { clientId, redirectUri } = config;
  const scope = config.scopes.join(" ");
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const codeVerifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state,
    code_challenge_method: "S256",
    code_challenge: base64url(new Uint8Array(digest)),
  }).toString();
  return { authorizationUrl: url.href, state, codeVerifier };
}

function readCode({ callbackUrl, redirectUri, state, codeVerifier }: OAuthExchangeOptions): string {
  if (typeof codeVerifier !== "string" || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
    throw new IncommonError("invalid_oauth_request");
  }
  if (typeof callbackUrl !== "string" || !callbackUrl.startsWith(redirectUri + "?") ||
      callbackUrl.includes("#") || callbackUrl.length > 8192) {
    throw new IncommonError("invalid_oauth_callback");
  }
  const params = new URLSearchParams(callbackUrl.slice(redirectUri.length + 1));
  if (typeof state !== "string" || !/^[A-Za-z0-9._~-]{16,256}$/.test(state) ||
      params.getAll("state").length !== 1 || params.get("state") !== state) {
    throw new IncommonError("invalid_state");
  }
  if (params.size !== 2) throw new IncommonError("invalid_oauth_callback");
  if (params.get("error") === "access_denied") throw new IncommonError("access_denied");
  const code = params.get("code");
  if (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new IncommonError("invalid_oauth_callback");
  return code;
}

/** Consume the saved session state once before calling. Do not retry a failed exchange. */
export async function exchangeOAuthCode(options: OAuthExchangeOptions): Promise<OAuthToken> {
  const origin = checkConfig(options);
  const scopeList = [...options.scopes];
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    code: readCode(options),
    code_verifier: options.codeVerifier,
  });
  const signal = AbortSignal.timeout(timeoutMs(options.timeoutMs));
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(origin + "/api/oauth/token", {
      method: "POST",
      body,
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal,
    });
    data = await response.json().catch(() => null);
    signal.throwIfAborted();
  } catch {
    // Network failures and upstream errors can contain private URL or body data.
    throw new IncommonError(signal.aborted ? "timeout" : "network_error");
  }
  const obj = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (response.status === 429) {
    throw new IncommonError("rate_limited", 429, retryAfterSeconds(response.headers));
  }
  if (response.status !== 200) {
    const err = obj.error;
    if (err === "invalid_grant" || err === "invalid_scope" || err === "invalid_request" || err === "invalid_client") {
      throw new IncommonError(err, response.status);
    }
    throw new IncommonError("http_error", response.status);
  }
  const granted = typeof obj.scope === "string" ? obj.scope.split(" ") : [];
  if (!isBotToken(obj.access_token) || obj.token_type !== "Bearer" ||
      typeof obj.expires_in !== "number" || !Number.isSafeInteger(obj.expires_in) || obj.expires_in <= 0 ||
      granted.length !== scopeList.length || !scopeList.every((scope) => granted.includes(scope))) {
    throw new IncommonError("invalid_response", response.status);
  }
  return { accessToken: obj.access_token, tokenType: "Bearer", scopes: scopeList, expiresIn: obj.expires_in };
}
