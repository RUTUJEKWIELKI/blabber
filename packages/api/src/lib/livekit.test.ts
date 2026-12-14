import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  createLiveKitToken,
  createTurnCredentials,
  grantsForRole,
  iceServersForUser,
  liveKitRoomName,
  readLiveKitConfig,
  readTurnConfig,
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
    NOW + 12 * 60 * 60,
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

  const none = iceServersForUser("user-7", {});
  assert.equal(none.turnConfigured, false);
  assert.equal(none.iceServers.length, 1);
  assert.deepEqual(none.iceServers[0]!.urls, ["stun:stun.l.google.com:19302"]);
});
