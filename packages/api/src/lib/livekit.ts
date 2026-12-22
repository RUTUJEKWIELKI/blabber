import { createHmac, timingSafeEqual } from "node:crypto";

import { safeErrorSummary } from "./error-sanitize";

/**
 * LiveKit join tokens and coturn REST credentials, signed with node:crypto
 * only (no livekit-server-sdk dependency).
 *
 * LiveKit accepts a standard HS256 JWT whose `video` claim carries the
 * room grants (the same shape livekit-server-sdk's AccessToken produces):
 * `iss` is the API key, `sub` the participant identity, and the token is
 * verified by the SFU against the API secret. Minting is local crypto, so
 * it is fully unit-testable.
 *
 * Revocation talks to the SFU's Twirp HTTP API directly (the same
 * endpoints livekit-server-sdk's RoomServiceClient calls):
 * RemoveParticipant kicks a participant, UpdateParticipant rewrites a
 * live participant's permission in place (demotion/promotion), and
 * DeleteRoom ends a room for everyone. These helpers are best-effort by
 * design: they never throw, so a missing/unreachable SFU cannot break
 * the database operation that triggered the revocation; failures are
 * logged (value-free) for the operator instead.
 *
 * TURN credentials follow coturn's REST scheme (`use-auth-secret`): the
 * username is `<unix-expiry>:<userId>` and the credential is
 * base64(HMAC-SHA1(static-auth-secret, username)). coturn recomputes the
 * HMAC and rejects expired usernames, so no per-user TURN account exists.
 *
 * Configuration is read from `process.env` on every call (same convention
 * as lib/s3.ts) so LiveKit/TURN stay optional: without keys the API
 * reports `configured: false` and the rest of the app works unchanged.
 * See docs/production.md for the deployment side.
 */

/** Roles the live router maps onto LiveKit grants. */
export type LiveRole = "host" | "speaker" | "listener" | "broadcaster" | "viewer";

/**
 * Default join-token lifetime: 30 minutes. Only joining (and a full
 * re-join after a dropped connection) needs the token; an established
 * session is not cut off when it expires, and the web client does not
 * refresh tokens mid-call, so the TTL must comfortably outlast the
 * join handshake plus a network blip without leaving a leaked token
 * usable for hours. A participant removed or demoted in the meantime
 * is revoked on the SFU immediately (see the Twirp helpers below), and
 * re-joining always re-checks membership/role before minting.
 */
export const LIVEKIT_TOKEN_TTL_SECONDS = 30 * 60;
export const LIVEKIT_TOKEN_MAX_TTL_SECONDS = 60 * 60;
/** Default lifetime of ephemeral TURN credentials. */
export const TURN_CREDENTIAL_TTL_SECONDS = 60 * 60;

export type LiveKitGrants = {
  roomJoin: true;
  room: string;
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishData: boolean;
  /** Restricts publishable track sources; omitted = all sources. */
  canPublishSources?: string[];
  /** Hosts may use the LiveKit admin API for their room (mute/remove). */
  roomAdmin?: boolean;
};

/**
 * Grant matrix per role. Listeners/viewers only subscribe: they cannot
 * publish media and cannot publish data either — the web client never
 * uses the LiveKit data channel (reactions/chat go through tRPC +
 * realtime SSE), so granting it would only give a passive participant
 * a broadcast channel nobody reads. Speakers and broadcasters publish;
 * only the host gets roomAdmin.
 */
export function grantsForRole(role: LiveRole, room: string): LiveKitGrants {
  switch (role) {
    case "host":
      return {
        roomJoin: true,
        room,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        roomAdmin: true,
      };
    case "speaker":
    case "broadcaster":
      return {
        roomJoin: true,
        room,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
      };
    case "listener":
    case "viewer":
      return {
        roomJoin: true,
        room,
        canPublish: false,
        canSubscribe: true,
        canPublishData: false,
      };
  }
}

/** Deterministic LiveKit room names, one namespace per surface. */
export function liveKitRoomName(kind: "live" | "broadcast" | "group_call", id: string): string {
  const prefix = kind === "group_call" ? "call" : kind;
  return `${prefix}-${id}`;
}

export type LiveKitConfig = {
  configured: boolean;
  /** Public ws(s):// URL the browser connects to. */
  url?: string;
  apiKey?: string;
  apiSecret?: string;
};

/**
 * Read LiveKit config from env. All three of LIVEKIT_URL (or
 * LIVEKIT_WS_URL), LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set
 * for `configured: true`; partial config counts as not configured so a
 * half-filled .env never mints tokens for an unreachable SFU.
 */
export function readLiveKitConfig(env: Record<string, string | undefined> = process.env): LiveKitConfig {
  const url = (env.LIVEKIT_URL ?? env.LIVEKIT_WS_URL)?.trim() || undefined;
  const apiKey = env.LIVEKIT_API_KEY?.trim() || undefined;
  const apiSecret = env.LIVEKIT_API_SECRET?.trim() || undefined;
  return { configured: Boolean(url && apiKey && apiSecret), url, apiKey, apiSecret };
}

function base64Url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

export type CreateLiveKitTokenInput = {
  apiKey: string;
  apiSecret: string;
  /** Participant identity; use the user id so SFU events map 1:1. */
  identity: string;
  /** Display name shown to other participants. */
  name?: string;
  room: string;
  role: LiveRole;
  ttlSeconds?: number;
  /** Opaque string attached to the participant (JSON by convention). */
  metadata?: string;
  /** Injectable clock for tests (unix seconds). */
  nowSeconds?: number;
};

export type LiveKitToken = {
  token: string;
  identity: string;
  room: string;
  role: LiveRole;
  grants: LiveKitGrants;
  expiresAt: string;
};

/** Mint an HS256 LiveKit join token. Throws on empty key/identity/room. */
export function createLiveKitToken(input: CreateLiveKitTokenInput): LiveKitToken {
  if (!input.apiKey || !input.apiSecret) throw new Error("LiveKit API key/secret are required");
  if (!input.identity) throw new Error("LiveKit identity is required");
  if (!input.room) throw new Error("LiveKit room is required");

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.min(
    Math.max(Math.floor(input.ttlSeconds ?? LIVEKIT_TOKEN_TTL_SECONDS), 60),
    LIVEKIT_TOKEN_MAX_TTL_SECONDS,
  );
  const grants = grantsForRole(input.role, input.room);
  const header = { alg: "HS256", typ: "JWT" };
  const payload: Record<string, unknown> = {
    iss: input.apiKey,
    sub: input.identity,
    jti: input.identity,
    iat: now,
    nbf: now,
    exp: now + ttl,
    video: grants,
  };
  if (input.name) payload.name = input.name;
  if (input.metadata) payload.metadata = input.metadata;

  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  // HS256 JWT signing for LiveKit;
  // apiKey is the issuer id, not a password being hashed.
  // codeql[js/insufficient-password-hash]
  const signature = createHmac("sha256", input.apiSecret).update(signingInput).digest();
  return {
    token: `${signingInput}.${base64Url(signature)}`,
    identity: input.identity,
    room: input.room,
    role: input.role,
    grants,
    expiresAt: new Date((now + ttl) * 1000).toISOString(),
  };
}

export type VerifiedLiveKitToken = {
  identity: string;
  name?: string;
  metadata?: string;
  grants: LiveKitGrants;
  expiresAt: string;
};

/**
 * Verify a token minted above (signature, alg, expiry). Used by tests
 * and available to the server for webhook/debug checks; the SFU does
 * its own verification on join. Returns null instead of throwing so
 * callers can treat any malformed input uniformly.
 */
export function verifyLiveKitToken(
  token: string,
  apiSecret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifiedLiveKitToken | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !apiSecret) return null;
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  let header: { alg?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (header.alg !== "HS256") return null;
  const expected = createHmac("sha256", apiSecret).update(`${headerPart}.${payloadPart}`).digest();
  const actual = Buffer.from(signaturePart, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  const exp = typeof payload.exp === "number" ? payload.exp : 0;
  if (exp <= nowSeconds) return null;
  const video = payload.video as LiveKitGrants | undefined;
  if (!video || video.roomJoin !== true || typeof payload.sub !== "string") return null;
  return {
    identity: payload.sub,
    name: typeof payload.name === "string" ? payload.name : undefined,
    metadata: typeof payload.metadata === "string" ? payload.metadata : undefined,
    grants: video,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Revocation via the LiveKit Twirp HTTP API (RoomService)
// ---------------------------------------------------------------------------

/** HTTP(S) base for Twirp calls, derived from the ws(s) signaling URL. */
export function liveKitApiBaseUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "wss:") parsed.protocol = "https:";
    else if (parsed.protocol === "ws:") parsed.protocol = "http:";
    else if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    parsed.pathname = parsed.pathname.replace(/\/+$/, "");
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/**
 * Short-lived admin token for RoomService calls, the same shape
 * livekit-server-sdk mints: `roomAdmin` grant scoped to one room, no
 * participant identity. Never hand this to a client.
 */
export function createLiveKitAdminToken(input: {
  apiKey: string;
  apiSecret: string;
  room: string;
  nowSeconds?: number;
}): string {
  if (!input.apiKey || !input.apiSecret) throw new Error("LiveKit API key/secret are required");
  if (!input.room) throw new Error("LiveKit room is required");
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const header = { alg: "HS256", typ: "JWT" };
  const payload = {
    iss: input.apiKey,
    iat: now,
    nbf: now,
    exp: now + 10 * 60,
    video: { roomAdmin: true, room: input.room },
  };
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(payload))}`;
  // HS256 JWT signing for LiveKit;
  // apiKey is the issuer id, not a password being hashed.
  // codeql[js/insufficient-password-hash]
  const signature = createHmac("sha256", input.apiSecret).update(signingInput).digest();
  return `${signingInput}.${base64Url(signature)}`;
}

export type LiveKitAdminResult =
  | { ok: true }
  | { ok: false; skipped: true; reason: "not-configured" }
  | { ok: false; skipped: false; status?: number };

export type LiveKitAdminDeps = {
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

/**
 * One Twirp RoomService call. Best-effort: unconfigured LiveKit is a
 * silent skip, HTTP/network failures are logged value-free (method,
 * room and status/error class only — never the token or secret) and
 * reported in the result instead of throwing.
 */
async function liveKitRoomService(
  method: "RemoveParticipant" | "UpdateParticipant" | "DeleteRoom",
  room: string,
  body: Record<string, unknown>,
  deps: LiveKitAdminDeps,
): Promise<LiveKitAdminResult> {
  const config = readLiveKitConfig(deps.env);
  if (!config.configured || !config.url || !config.apiKey || !config.apiSecret) {
    return { ok: false, skipped: true, reason: "not-configured" };
  }
  const base = liveKitApiBaseUrl(config.url);
  if (!base) {
    console.error(`[livekit] ${method} skipped: LIVEKIT_URL is not a ws(s)/http(s) URL`);
    return { ok: false, skipped: false };
  }
  try {
    const response = await (deps.fetchFn ?? fetch)(
      `${base}/twirp/livekit.RoomService/${method}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${createLiveKitAdminToken({
            apiKey: config.apiKey,
            apiSecret: config.apiSecret,
            room,
          })}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(deps.timeoutMs ?? 5_000),
      },
    );
    if (response.ok) return { ok: true };
    // Drain the body so the connection can be reused; the Twirp error
    // text is not logged (it can echo request fields).
    const errorBody = await response.text().catch(() => "");
    // "Participant/room not found" means the desired end state already
    // holds (they never connected, or already left) — that is success
    // for a revocation, not an operator-visible failure.
    if (response.status === 404 || /not[_ ]?found/i.test(errorBody)) return { ok: true };
    console.error(`[livekit] ${method} for room ${room} failed with HTTP ${response.status}`);
    return { ok: false, skipped: false, status: response.status };
  } catch (error) {
    console.error(`[livekit] ${method} for room ${room} failed: ${safeErrorSummary(error)}`);
    return { ok: false, skipped: false };
  }
}

/**
 * Kick one participant from a room (member removed, waiting-room
 * rejection, …). Their join token stays cryptographically valid until
 * expiry, but re-joining re-checks membership before minting, and the
 * SFU drops the live session now. A participant who is not connected
 * is a no-op success on the SFU side (Twirp may answer not-found,
 * which is logged but harmless).
 */
export function removeLiveKitParticipant(
  room: string,
  identity: string,
  deps: LiveKitAdminDeps = {},
): Promise<LiveKitAdminResult> {
  return liveKitRoomService("RemoveParticipant", room, { room, identity }, deps);
}

/**
 * Rewrite a connected participant's permission to match a new role,
 * in place: demoting a speaker to listener stops their publishing
 * (and data) without dropping them from the room, promoting does the
 * reverse. Without this the old token's grants would hold until the
 * participant happened to re-join.
 */
export function updateLiveKitParticipantRole(
  room: string,
  identity: string,
  role: LiveRole,
  deps: LiveKitAdminDeps = {},
): Promise<LiveKitAdminResult> {
  const grants = grantsForRole(role, room);
  return liveKitRoomService(
    "UpdateParticipant",
    room,
    {
      room,
      identity,
      permission: {
        can_subscribe: grants.canSubscribe,
        can_publish: grants.canPublish,
        can_publish_data: grants.canPublishData,
        can_publish_sources: grants.canPublishSources ?? [],
      },
    },
    deps,
  );
}

/** End a room for everyone (live room / broadcast stopped by host). */
export function deleteLiveKitRoom(
  room: string,
  deps: LiveKitAdminDeps = {},
): Promise<LiveKitAdminResult> {
  return liveKitRoomService("DeleteRoom", room, { room }, deps);
}

// ---------------------------------------------------------------------------
// coturn REST credentials
// ---------------------------------------------------------------------------

export type TurnConfig = {
  configured: boolean;
  /** turn:/turns: URLs handed to RTCPeerConnection / LiveKit clients. */
  urls: string[];
  /** coturn `static-auth-secret`; enables ephemeral credentials. */
  secret?: string;
  /** Static fallback account (legacy WEBRTC_TURN_* or TURN_USERNAME). */
  username?: string;
  credential?: string;
  realm?: string;
};

/**
 * Read TURN config. TURN_URLS is a comma-separated list (TURN_URL is a
 * single-URL alias). Ephemeral coturn REST credentials (from
 * TURN_STATIC_AUTH_SECRET) are the supported production path: a static
 * TURN account handed to every signed-in client is a permanent,
 * unrevocable relay credential, so the legacy WEBRTC_TURN_* /
 * TURN_USERNAME+TURN_PASSWORD fallback only counts as configured
 * outside production (local dev against a hand-run coturn).
 */
export function readTurnConfig(env: Record<string, string | undefined> = process.env): TurnConfig {
  const rawUrls = env.TURN_URLS ?? env.TURN_URL ?? env.WEBRTC_TURN_URL ?? "";
  const urls = rawUrls
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
  const secret = (env.TURN_STATIC_AUTH_SECRET ?? env.TURN_SECRET)?.trim() || undefined;
  const username = (env.TURN_USERNAME ?? env.WEBRTC_TURN_USERNAME)?.trim() || undefined;
  const credential = (env.TURN_PASSWORD ?? env.WEBRTC_TURN_CREDENTIAL)?.trim() || undefined;
  const realm = env.TURN_REALM?.trim() || undefined;
  const staticAllowed = env.NODE_ENV !== "production" && Boolean(username && credential);
  return {
    configured: urls.length > 0 && Boolean(secret || staticAllowed),
    urls,
    secret,
    username,
    credential,
    realm,
  };
}

export type TurnCredentials = {
  username: string;
  credential: string;
  expiresAt: string;
};

/**
 * Ephemeral coturn credentials for one user. coturn must run with
 * `use-auth-secret` and the same `static-auth-secret`; it accepts the
 * username until the embedded expiry and verifies the HMAC-SHA1.
 */
export function createTurnCredentials(input: {
  secret: string;
  userId: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}): TurnCredentials {
  if (!input.secret) throw new Error("TURN static auth secret is required");
  if (!input.userId) throw new Error("TURN user id is required");
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(Math.floor(input.ttlSeconds ?? TURN_CREDENTIAL_TTL_SECONDS), 60);
  const expiry = now + ttl;
  // coturn splits on the first colon, so user ids containing colons are
  // still fine, but keep the username a single opaque token anyway.
  const username = `${expiry}:${input.userId}`;
  const credential = createHmac("sha1", input.secret).update(username).digest("base64");
  return { username, credential, expiresAt: new Date(expiry * 1000).toISOString() };
}

export type IceServer = { urls: string[]; username?: string; credential?: string };

/**
 * ICE servers for a user: public STUN always, plus TURN with ephemeral
 * per-user credentials (TTL TURN_CREDENTIAL_TTL_SECONDS) when a secret
 * is configured. The static account is only ever returned outside
 * production (see readTurnConfig); in production without a secret the
 * result is STUN-only with `turnConfigured: false` rather than leaking
 * a permanent relay password to clients.
 */
export function iceServersForUser(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): { iceServers: IceServer[]; turnConfigured: boolean; expiresAt: string | null } {
  const iceServers: IceServer[] = [{ urls: ["stun:stun.l.google.com:19302"] }];
  const turn = readTurnConfig(env);
  if (!turn.configured) return { iceServers, turnConfigured: false, expiresAt: null };
  if (turn.secret) {
    const credentials = createTurnCredentials({ secret: turn.secret, userId });
    iceServers.push({ urls: turn.urls, username: credentials.username, credential: credentials.credential });
    return { iceServers, turnConfigured: true, expiresAt: credentials.expiresAt };
  }
  iceServers.push({ urls: turn.urls, username: turn.username, credential: turn.credential });
  return { iceServers, turnConfigured: true, expiresAt: null };
}
