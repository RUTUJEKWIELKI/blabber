import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  createLiveKitAdminToken,
  createLiveKitToken,
  createTurnCredentials,
  deleteLiveKitRoom,
  grantsForRole,
  iceServersForUser,
  LIVEKIT_TOKEN_TTL_SECONDS,
  liveKitApiBaseUrl,
  liveKitRoomName,
  readLiveKitConfig,
  readTurnConfig,
  removeLiveKitParticipant,
  updateLiveKitParticipantRole,
  verifyLiveKitToken,
} from "./livekit";

// Run with: ../../apps/server/node_modules/.bin/tsx --test src/lib/livekit.test.ts
// (packages/api has no test runner of its own; signing is local crypto,
// no LiveKit/coturn server is contacted.)

const NOW = 1_800_000_000;

function decodePart(token: string, index: number) {
  return JSON.parse(Buffer.from(token.split(".")[index]!, "base64url").toString("utf8"));
}

test("createLiveKitToken mints an HS256 JWT with LiveKit claims", () => {
  const { token, expiresAt } = createLiveKitToken({
    apiKey: "devkey",
    apiSecret: "devsecret-devsecret-devsecret-0123456789",
    identity: "user-1",
    name: "Ada",
    room: "live-room-1",
    role: "speaker",
    ttlSeconds: 3600,
    nowSeconds: NOW,
  });
  assert.deepEqual(decodePart(token, 0), { alg: "HS256", typ: "JWT" });
  const payload = decodePart(token, 1);
  assert.equal(payload.iss, "devkey");
  assert.equal(payload.sub, "user-1");
  assert.equal(payload.name, "Ada");
  assert.equal(payload.iat, NOW);
  assert.equal(payload.nbf, NOW);
  assert.equal(payload.exp, NOW + 3600);
  assert.equal(expiresAt, new Date((NOW + 3600) * 1000).toISOString());
  assert.deepEqual(payload.video, {
    roomJoin: true,
    room: "live-room-1",
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: ["camera", "microphone", "screen_share", "screen_share_audio"],
  });
  // Signature is HMAC-SHA256 over header.payload, base64url-encoded.
  const [header, body, signature] = token.split(".");
  const expected = createHmac("sha256", "devsecret-devsecret-devsecret-0123456789")
    .update(`${header}.${body}`)
    .digest("base64url");
  assert.equal(signature, expected);
});

test("grantsForRole: host administers, listener/viewer cannot publish", () => {
  const host = grantsForRole("host", "r");
  assert.equal(host.canPublish, true);
  assert.equal(host.roomAdmin, true);

  for (const role of ["listener", "viewer"] as const) {
    const grants = grantsForRole(role, "r");
    assert.equal(grants.canPublish, false, role);
    assert.equal(grants.canSubscribe, true, role);
    // The client never uses the data channel; passive roles must not
    // get a broadcast channel nobody reads.
    assert.equal(grants.canPublishData, false, role);
    assert.equal(grants.roomAdmin, undefined, role);
  }
  const broadcaster = grantsForRole("broadcaster", "r");
  assert.equal(broadcaster.canPublish, true);
  assert.equal(broadcaster.roomAdmin, undefined);
});

test("verifyLiveKitToken accepts own tokens and rejects tampering/expiry", () => {
  const secret = "s3cret-s3cret-s3cret-s3cret-s3cret-0123";
  const { token } = createLiveKitToken({
    apiKey: "key",
    apiSecret: secret,
    identity: "user-2",
    room: "broadcast-9",
    role: "viewer",
    ttlSeconds: 600,
    nowSeconds: NOW,
  });
  const verified = verifyLiveKitToken(token, secret, NOW + 60);
  assert.equal(verified?.identity, "user-2");
  assert.equal(verified?.grants.room, "broadcast-9");
  assert.equal(verified?.grants.canPublish, false);

  assert.equal(verifyLiveKitToken(token, "wrong-secret", NOW + 60), null);
  assert.equal(verifyLiveKitToken(token, secret, NOW + 601), null, "expired");
  const [header, , signature] = token.split(".");
  const forgedPayload = Buffer.from(
    JSON.stringify({ sub: "admin", exp: NOW + 9999, video: { roomJoin: true, room: "broadcast-9", canPublish: true } }),
  ).toString("base64url");
  assert.equal(verifyLiveKitToken(`${header}.${forgedPayload}.${signature}`, secret, NOW), null);
  assert.equal(verifyLiveKitToken("not-a-jwt", secret, NOW), null);
});

test("createLiveKitToken clamps TTL and validates required fields", () => {
  const base = { apiKey: "k", apiSecret: "s", identity: "u", room: "r", role: "host" as const, nowSeconds: NOW };
  assert.equal(decodePart(createLiveKitToken({ ...base, ttlSeconds: 10 }).token, 1).exp, NOW + 60);
  assert.equal(
    decodePart(createLiveKitToken({ ...base, ttlSeconds: 999_999 }).token, 1).exp,
    NOW + 60 * 60,
  );
  assert.throws(() => createLiveKitToken({ ...base, identity: "" }));
  assert.throws(() => createLiveKitToken({ ...base, room: "" }));
  assert.throws(() => createLiveKitToken({ ...base, apiSecret: "" }));
});

test("readLiveKitConfig requires url, key and secret together", () => {
  assert.equal(readLiveKitConfig({}).configured, false);
  assert.equal(readLiveKitConfig({ LIVEKIT_URL: "ws://localhost:7880" }).configured, false);
  const full = readLiveKitConfig({
    LIVEKIT_WS_URL: "wss://live.example.com",
    LIVEKIT_API_KEY: "key",
    LIVEKIT_API_SECRET: "secret",
  });
  assert.deepEqual(full, { configured: true, url: "wss://live.example.com", apiKey: "key", apiSecret: "secret" });
});

test("liveKitRoomName namespaces rooms per surface", () => {
  assert.equal(liveKitRoomName("live", "abc"), "live-abc");
  assert.equal(liveKitRoomName("broadcast", "abc"), "broadcast-abc");
  assert.equal(liveKitRoomName("group_call", "abc"), "call-abc");
});

test("createTurnCredentials follows the coturn REST scheme", () => {
  const credentials = createTurnCredentials({
    secret: "turn-secret",
    userId: "user-1",
    ttlSeconds: 3600,
    nowSeconds: NOW,
  });
  assert.equal(credentials.username, `${NOW + 3600}:user-1`);
  // coturn: credential = base64(HMAC-SHA1(static-auth-secret, username))
  const expected = createHmac("sha1", "turn-secret").update(`${NOW + 3600}:user-1`).digest("base64");
  assert.equal(credentials.credential, expected);
  assert.equal(credentials.expiresAt, new Date((NOW + 3600) * 1000).toISOString());
  assert.throws(() => createTurnCredentials({ secret: "", userId: "u" }));
});

test("readTurnConfig parses URL lists and honors legacy WEBRTC_TURN_*", () => {
  const rest = readTurnConfig({
    TURN_URLS: "turn:turn.example.com:3478?transport=udp, turns:turn.example.com:5349",
    TURN_STATIC_AUTH_SECRET: "secret",
    TURN_REALM: "example.com",
  });
  assert.equal(rest.configured, true);
  assert.deepEqual(rest.urls, ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"]);
  assert.equal(rest.realm, "example.com");

  const legacy = readTurnConfig({
    WEBRTC_TURN_URL: "turn:old.example.com:3478",
    WEBRTC_TURN_USERNAME: "u",
    WEBRTC_TURN_CREDENTIAL: "p",
  });
  assert.equal(legacy.configured, true);
  assert.equal(legacy.username, "u");

  assert.equal(readTurnConfig({ TURN_URLS: "turn:x:3478" }).configured, false, "no secret/account");
  assert.equal(readTurnConfig({}).configured, false);
});

test("iceServersForUser prefers ephemeral TURN credentials over static", () => {
  const ephemeral = iceServersForUser("user-7", {
    TURN_URLS: "turn:turn.example.com:3478",
    TURN_STATIC_AUTH_SECRET: "secret",
    TURN_USERNAME: "static",
    TURN_PASSWORD: "static-pass",
  });
  assert.equal(ephemeral.turnConfigured, true);
  assert.equal(ephemeral.iceServers.length, 2);
  assert.match(ephemeral.iceServers[1]!.username!, /^\d+:user-7$/);
  assert.ok(ephemeral.expiresAt);

  // Production never returns the static account: without a secret the
  // result is STUN-only instead of a permanent relay password.
  const prodStatic = iceServersForUser("user-7", {
    NODE_ENV: "production",
    TURN_URLS: "turn:turn.example.com:3478",
    TURN_USERNAME: "static",
    TURN_PASSWORD: "static-password",
  });
  assert.equal(prodStatic.turnConfigured, false);
  assert.equal(prodStatic.iceServers.length, 1);
  assert.equal(JSON.stringify(prodStatic).includes("static-password"), false);

  const none = iceServersForUser("user-7", {});
  assert.equal(none.turnConfigured, false);
  assert.equal(none.iceServers.length, 1);
  assert.deepEqual(none.iceServers[0]!.urls, ["stun:stun.l.google.com:19302"]);
});

test("default join-token TTL is 30 minutes", () => {
  assert.equal(LIVEKIT_TOKEN_TTL_SECONDS, 30 * 60);
  const { token } = createLiveKitToken({
    apiKey: "k",
    apiSecret: "s",
    identity: "u",
    room: "r",
    role: "viewer",
    nowSeconds: NOW,
  });
  assert.equal(decodePart(token, 1).exp, NOW + 30 * 60);
});

test("liveKitApiBaseUrl maps ws(s) signaling URLs to http(s)", () => {
  assert.equal(liveKitApiBaseUrl("wss://live.example.com"), "https://live.example.com");
  assert.equal(liveKitApiBaseUrl("ws://localhost:7880/"), "http://localhost:7880");
  assert.equal(liveKitApiBaseUrl("https://live.example.com"), "https://live.example.com");
  assert.equal(liveKitApiBaseUrl("ftp://live.example.com"), null);
  assert.equal(liveKitApiBaseUrl("not a url"), null);
});

test("createLiveKitAdminToken is a short-lived roomAdmin grant for one room", () => {
  const token = createLiveKitAdminToken({
    apiKey: "key",
    apiSecret: "example-secret-example-secret-0123",
    room: "live-room-1",
    nowSeconds: NOW,
  });
  const payload = decodePart(token, 1);
  assert.equal(payload.iss, "key");
  assert.equal(payload.sub, undefined);
  assert.equal(payload.exp, NOW + 10 * 60);
  assert.deepEqual(payload.video, { roomAdmin: true, room: "live-room-1" });
  const [header, body, signature] = token.split(".");
  // expected HS256 JWT signature.
  // codeql[js/insufficient-password-hash]
  const expected = createHmac("sha256", "example-secret-example-secret-0123")
    .update(`${header}.${body}`)
    .digest("base64url");
  assert.equal(signature, expected);
});

const ADMIN_ENV = {
  LIVEKIT_URL: "wss://live.example.com",
  LIVEKIT_API_KEY: "key",
  LIVEKIT_API_SECRET: "example-secret-example-secret-0123",
};

function recordingFetch(response: Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: unknown, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return response;
  }) as typeof fetch;
  return { calls, fetchFn };
}

test("removeLiveKitParticipant calls Twirp RemoveParticipant with an admin token", async () => {
  const { calls, fetchFn } = recordingFetch(new Response("{}", { status: 200 }));
  const result = await removeLiveKitParticipant("call-1", "user-9", { env: ADMIN_ENV, fetchFn });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://live.example.com/twirp/livekit.RoomService/RemoveParticipant");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { room: "call-1", identity: "user-9" });
  const auth = (calls[0]!.init.headers as Record<string, string>).authorization!;
  assert.match(auth, /^Bearer [^.]+\.[^.]+\.[^.]+$/);
  assert.deepEqual(decodePart(auth.slice("Bearer ".length), 1).video, {
    roomAdmin: true,
    room: "call-1",
  });
});

test("updateLiveKitParticipantRole rewrites permission to the new role", async () => {
  const { calls, fetchFn } = recordingFetch(new Response("{}", { status: 200 }));
  const demoted = await updateLiveKitParticipantRole("live-1", "user-2", "listener", {
    env: ADMIN_ENV,
    fetchFn,
  });
  assert.deepEqual(demoted, { ok: true });
  assert.equal(calls[0]!.url, "https://live.example.com/twirp/livekit.RoomService/UpdateParticipant");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), {
    room: "live-1",
    identity: "user-2",
    permission: {
      can_subscribe: true,
      can_publish: false,
      can_publish_data: false,
      can_publish_sources: [],
    },
  });

  const promoted = recordingFetch(new Response("{}", { status: 200 }));
  await updateLiveKitParticipantRole("live-1", "user-2", "speaker", {
    env: ADMIN_ENV,
    fetchFn: promoted.fetchFn,
  });
  const permission = JSON.parse(String(promoted.calls[0]!.init.body)).permission;
  assert.equal(permission.can_publish, true);
  assert.equal(permission.can_publish_data, true);
  assert.deepEqual(permission.can_publish_sources, [
    "camera",
    "microphone",
    "screen_share",
    "screen_share_audio",
  ]);
});

test("deleteLiveKitRoom calls Twirp DeleteRoom", async () => {
  const { calls, fetchFn } = recordingFetch(new Response("{}", { status: 200 }));
  assert.deepEqual(await deleteLiveKitRoom("broadcast-1", { env: ADMIN_ENV, fetchFn }), { ok: true });
  assert.equal(calls[0]!.url, "https://live.example.com/twirp/livekit.RoomService/DeleteRoom");
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), { room: "broadcast-1" });
});

test("revocation is a silent skip when LiveKit is not configured", async () => {
  const { calls, fetchFn } = recordingFetch(new Response("{}", { status: 200 }));
  const result = await removeLiveKitParticipant("call-1", "user-9", { env: {}, fetchFn });
  assert.deepEqual(result, { ok: false, skipped: true, reason: "not-configured" });
  assert.equal(calls.length, 0);
});

test("revocation never throws: HTTP failure and network error are reported, not raised", async () => {
  const httpFail = recordingFetch(new Response('{"code":"internal"}', { status: 500 }));
  assert.deepEqual(
    await removeLiveKitParticipant("call-1", "user-9", { env: ADMIN_ENV, fetchFn: httpFail.fetchFn }),
    { ok: false, skipped: false, status: 500 },
  );

  const networkFail = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  assert.deepEqual(
    await deleteLiveKitRoom("call-1", { env: ADMIN_ENV, fetchFn: networkFail }),
    { ok: false, skipped: false },
  );
});

test("revocation treats not-found as success (participant never connected)", async () => {
  const { fetchFn } = recordingFetch(
    new Response('{"code":"not_found","msg":"participant not found"}', { status: 404 }),
  );
  assert.deepEqual(
    await removeLiveKitParticipant("call-1", "ghost", { env: ADMIN_ENV, fetchFn }),
    { ok: true },
  );
});
