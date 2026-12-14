import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * LiveKit join tokens and coturn REST credentials, signed with node:crypto
 * only (no livekit-server-sdk dependency).
 *
 * LiveKit accepts a standard HS256 JWT whose `video` claim carries the
 * room grants (the same shape livekit-server-sdk's AccessToken produces):
 * `iss` is the API key, `sub` the participant identity, and the token is
 * verified by the SFU against the API secret. Nothing here talks to a
 * LiveKit server; minting is local crypto, so it is fully unit-testable.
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

/** Default join-token lifetime. Only joining needs the token; an
 * established session is not cut off when it expires, but reconnects
 * re-join, so keep it comfortably longer than a network blip. */
export const LIVEKIT_TOKEN_TTL_SECONDS = 2 * 60 * 60;
export const LIVEKIT_TOKEN_MAX_TTL_SECONDS = 12 * 60 * 60;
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
 * Grant matrix per role. Listeners/viewers subscribe and may send data
 * messages (reactions/chat) but cannot publish media; speakers and
 * broadcasters publish; only the host gets roomAdmin.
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
        canPublishData: true,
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
 * single-URL alias); the legacy WEBRTC_TURN_* trio from the 1:1 call
 * code is honored as a static fallback so existing deployments keep
 * working when coturn REST credentials are introduced.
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
  return {
    configured: urls.length > 0 && Boolean(secret || (username && credential)),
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
 * credentials when a secret is configured (preferred), or the static
 * account as fallback. Returns `turnConfigured: false` when no TURN is
 * set up — calls then rely on STUN/host candidates only.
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
