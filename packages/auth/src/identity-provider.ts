import { createHmac, timingSafeEqual } from "node:crypto";
import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import type { Database } from "@blabber/db";
import { APIError, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import type { AuthConfig } from "./index";

const fields = ["client_id", "redirect_uri", "response_type", "scope", "state", "nonce", "code_challenge", "code_challenge_method", "prompt", "response_mode"];
const signedFields = new Set([...fields, "sig", "exp", "ba_iat", "ba_pl", "ba_param"]);
const protocol = new Set(["/oauth2/authorize", "/oauth2/consent", "/oauth2/continue", "/oauth2/token", "/oauth2/userinfo", "/oauth2/revoke"]);
const opaque = /^[a-zA-Z0-9._~-]{16,512}$/;
const clientFormat = /^ic_id_[A-Za-z0-9_-]{32}$/;
export function identityError(status: "BAD_REQUEST" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND", error: string): never {
  throw new APIError(status, {error});
}

export function validIdentityCallback(uri: string, local: boolean) {
  if (typeof uri !== "string" || uri.length > 2048 || /[?#*\\\s\p{Cc}]/u.test(uri)) return false;
  try {
    const url = new URL(uri);
    if (url.href !== uri || url.username || url.password) return false;
    return url.protocol === "https:" || (local && url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1"));
  } catch { return false; }
}

/** The pinned provider's consent and login continuation re-dispatch authorize
 * with the previous HTTP Request (e.g. POST /consent) and new signed query data.
 * authorizeSettings exists only on that internal dispatch, never from HTTP input. */
export function identityAuthorizeParams(ctx: {request?: Request;query?: Record<string,unknown>;authorizeSettings?:unknown}) {
  if (ctx.authorizeSettings === undefined && ctx.request) return new URL(ctx.request.url).searchParams;
  const result = new URLSearchParams();
  for (const [k,v] of Object.entries(ctx.query ?? {})) {
    if (k === "ba_param" && ctx.authorizeSettings !== undefined) continue;
    if (v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v]) result.append(k,typeof item === "string" ? item : "");
  }
  return result;
}

export function identityAuthorization(input: URLSearchParams, signed = false) {
  if (input.toString().length > 8192) return null;
  for (const k of new Set(input.keys())) {
    if (!(signed ? signedFields.has(k) : fields.includes(k)) || (k !== "ba_param" && input.getAll(k).length !== 1)) return null;
  }
  const clientId = input.get("client_id") ?? "";
  const scopes = (input.get("scope") ?? "").split(" ");
  if (!clientFormat.test(clientId) || !scopes.includes("openid") || scopes.some(s=>s !== "openid" && s !== "profile") ||
      new Set(scopes).size !== scopes.length || !input.get("redirect_uri") || input.get("response_type") !== "code" ||
      input.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(input.get("code_challenge") ?? "") ||
      !opaque.test(input.get("state") ?? "") || !opaque.test(input.get("nonce") ?? "") ||
      (input.has("response_mode") && input.get("response_mode") !== "query") ||
      (input.has("prompt") && !["consent","none","login"].includes(input.get("prompt")!))) return null;
  return {clientId, redirectUri:input.get("redirect_uri")!, scopes};
}

export async function activeIdentityAccount(db: Pick<Database,"user"|"accountState"|"accountDeletion">, id: string) {
  const [user, state, pending] = await Promise.all([
    db.user.findUnique({where:{id},select:{id:true,suspendedUntil:true}}),
    db.accountState.findUnique({where:{userId:id},select:{deactivatedAt:true}}),
    db.accountDeletion.findFirst({where:{userId:id,cancelledAt:null,completedAt:null},select:{id:true}}),
  ]);
  return !!user && !state?.deactivatedAt && !pending && (!user.suspendedUntil || user.suspendedUntil <= new Date());
}

export async function identityApp(db: Database, clientId: string) {
  if (!clientFormat.test(clientId)) return null;
  const row = await db.oauthClient.findUnique({where:{clientId},select:{clientId:true,name:true,disabled:true,userId:true,redirectUris:true}});
  return row && !row.disabled && row.userId && row.name && row.redirectUris.length === 1 &&
    await activeIdentityAccount(db, row.userId)
    ? {clientId:row.clientId,name:row.name,redirectUri:row.redirectUris[0]!} : null;
}

export async function signedIdentityRequest(db: Database, query: unknown, secret: string) {
  if (typeof query !== "string" || query.length > 8192) return null;
  const parsed = identityAuthorization(new URLSearchParams(query), true);
  if (!parsed || !await verifyOAuthQueryParams(query, secret)) return null;
  const app = await identityApp(db,parsed.clientId);
  return app && parsed.redirectUri === app.redirectUri ? {...app,scopes:parsed.scopes} : null;
}

/** Never expose a session ID. Approval is valid only for the account and exact signed request reviewed.
 * This is a domain-separated message authentication code with the server secret,
 * not a password hash: the signed authorization query contains public OIDC
 * transaction parameters, not a password. Do not substitute a password KDF for
 * the MAC. The provider separately verifies the signed request and expiration.
 */
export function identityConsentTicket(secret: string, sessionId: string, query: string) {
  return createHmac("sha256", secret).update(JSON.stringify(["incommon:identity-consent:v1",sessionId,query])).digest("base64url");
}

export function validIdentityTicket(secret: string, sessionId: string, query: string, candidate: unknown) {
  if (typeof candidate !== "string" || !/^[\w-]{43}$/.test(candidate)) return false;
  return timingSafeEqual(Buffer.from(identityConsentTicket(secret,sessionId,query)),Buffer.from(candidate));
}

type EndpointCtx = Parameters<typeof getAuthoritativeSessionFromCtx>[0];

/** Defense in depth: no native provider admin surface, arbitrary claims, external metadata, or session JWT minting. */
export async function checkIdentityRequest(ctx: EndpointCtx, db: Database, env: AuthConfig) {
  const path = ctx.path;
  if (["/token","/sign-jwt","/verify-jwt"].includes(path) || path.startsWith("/admin/oauth2/") ||
      (path.startsWith("/oauth2/") && !protocol.has(path))) return identityError("NOT_FOUND","not_found");
  if (path === "/oauth2/authorize") {
    const params = identityAuthorizeParams(ctx);
    const requested = identityAuthorization(params);
    if (!requested) return identityError("BAD_REQUEST","invalid_request");
    const app = await identityApp(db,requested.clientId);
    if (!app || app.redirectUri !== requested.redirectUri) return identityError("BAD_REQUEST","invalid_client");
    // A login continuation happens before the new Set-Cookie reaches the browser.
    // The pinned provider explicitly passes the newly-created server session here.
    // Re-reading the old HTTP cookie would erase that session and loop at login.
    // Validate the bound session row without modifying the provider's context.
    const internal = (ctx as {authorizeSettings?:unknown}).authorizeSettings !== undefined;
    const s = internal && ctx.context.session ? ctx.context.session : await getAuthoritativeSessionFromCtx(ctx);
    if (internal && s && !await db.session.findFirst({where:{id:s.session.id,userId:s.user.id,expiresAt:{gt:new Date()}},
      select:{id:true}})) return identityError("FORBIDDEN","access_denied");
    if (s && !await activeIdentityAccount(db,s.user.id)) return identityError("FORBIDDEN","access_denied");
  }
  if (path === "/oauth2/consent" || path === "/oauth2/continue") {
    const signed = ctx.body?.oauth_query;
    if (!await signedIdentityRequest(db,signed,env.BETTER_AUTH_SECRET) || ctx.body?.claims !== undefined ||
        ctx.body?.scope !== undefined) return identityError("BAD_REQUEST","invalid_request");
    const s = await getAuthoritativeSessionFromCtx(ctx);
    if (!s || !await activeIdentityAccount(db,s.user.id)) return identityError("FORBIDDEN","access_denied");
    if (path === "/oauth2/consent" && !validIdentityTicket(env.BETTER_AUTH_SECRET,s.session.id,signed,
      ctx.headers?.get("x-identity-consent"))) return identityError("FORBIDDEN","consent_changed");
  }
  if (path === "/oauth2/token") {
    const b = ctx.body;
    if (!b || b.grant_type !== "authorization_code" || typeof b.redirect_uri !== "string" ||
        typeof b.code_verifier !== "string" || !/^[a-zA-Z0-9._~-]{43,128}$/.test(b.code_verifier) ||
        typeof b.client_id !== "string" || !clientFormat.test(b.client_id) ||
        Object.keys(b).some(k=>!["grant_type","code","client_id","code_verifier","redirect_uri"].includes(k))) {
      return identityError("BAD_REQUEST","invalid_request");
    }
  }
}

/** Local loopback is an explicit test/development convenience, never a production callback. */
export function localIdentityCallbacks(mode: string | undefined, apiOrigin: string) {
  return (mode === "development" || mode === "test") &&
    ["localhost", "127.0.0.1"].includes(new URL(apiOrigin).hostname);
}

/** Tie one-time codes to the specific approval, not just the client and account.
 * Reconnecting an application creates a new approval; old pending codes must stay invalid.
 * Non-identity verification records (password recovery, email, passkeys) are untouched. */
export async function bindIdentityVerificationGrant(db: Database, value: string) {
  if (!value.startsWith("{")) return;
  let record;
  try { record = JSON.parse(value); } catch { return; }
  if (record?.type !== "authorization_code" || typeof record.query?.client_id !== "string" ||
      !clientFormat.test(record.query.client_id)) return;
  if (typeof record.userId !== "string" || typeof record.query.scope !== "string") {
    return identityError("BAD_REQUEST", "invalid_grant");
  }
  const grant = await db.oauthConsent.findFirst({where:{userId:record.userId,clientId:record.query.client_id,
    scopes:{hasEvery:record.query.scope.split(" ")}},select:{id:true}});
  if (!grant) return identityError("FORBIDDEN", "access_denied");
  return JSON.stringify({...record, incommonConsentId:grant.id});
}
async function checkGrant(db: Database, id: string | undefined, clientId: unknown, scopes: string[], consentId?: string) {
  if (!id || typeof clientId !== "string" || !clientFormat.test(clientId) ||
      !scopes.includes("openid") || scopes.some(s=>s !== "openid" && s !== "profile")) return false;
  const [user,client,grant] = await Promise.all([
    activeIdentityAccount(db,id), identityApp(db,clientId),
    db.oauthConsent.findFirst({where:{userId:id,clientId,id:consentId,scopes:{hasEvery:scopes}},select:{id:true}}),
  ]);
  return user && !!client && !!grant;
}

export function identityPlugins(db: Database, env: AuthConfig) {
  const origin = new URL(env.BETTER_AUTH_URL).origin;
  if (!validIdentityCallback(origin + "/", localIdentityCallbacks(env.NODE_ENV,origin))) throw new Error("Identity issuer requires HTTPS or a local development origin");
  const webOrigin = new URL(env.CORS_ORIGIN.split(",")[0]!.trim()).origin;
  return [
    jwt({
      disableSettingJwtHeader:true, jwt:{issuer:origin+"/api/auth"},
      jwks:{keyPairConfig:{alg:"RS256",modulusLength:2048},rotationInterval:60*60*24*30,gracePeriod:60*60*24*7},
    }),
    oauthProvider({
      loginPage:webOrigin+"/identity/login",consentPage:webOrigin+"/identity/consent",
      scopes:["openid","profile"],grantTypes:["authorization_code"],requireOpenId:true,
      allowInsecureRedirectUri:(url)=>localIdentityCallbacks(env.NODE_ENV,origin) && validIdentityCallback(url.href,true),
      allowDynamicClientRegistration:false,allowUnauthenticatedClientRegistration:false,
      codeExpiresIn:180,accessTokenExpiresIn:300,idTokenExpiresIn:300,
      prefix:{opaqueAccessToken:"ic_identity_at_"},
      advertisedMetadata:{token_endpoint_auth_methods_supported:["none"]},
      customTokenResponseFields:async ({user,verificationValue,scopes})=>{
        const consentId = (verificationValue as Record<string,unknown> | undefined)?.incommonConsentId;
        if (typeof consentId !== "string" || !await checkGrant(db,user?.id,verificationValue?.query.client_id,scopes,consentId)) return identityError("FORBIDDEN","access_denied");
        return {};
      },
      customUserInfoClaims:async ({user,jwt:payload,scopes,requestedClaims})=>{
        if (requestedClaims.length || !await checkGrant(db,user.id,payload.client_id ?? payload.azp,scopes)) return identityError("UNAUTHORIZED","invalid_token");
        return {};
      },
    }),
  ] as const;
}
