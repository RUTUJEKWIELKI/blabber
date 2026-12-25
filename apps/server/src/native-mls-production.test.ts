import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { nativeMlsDevicePilotOrigin, registerNativeMlsDevicePilot } from "./native-mls-device";
import { nativeMlsDmV3PilotEnabled, registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";
import { nativeMlsProductionPilotOrigin, nativeMlsProductionRoomAllowed } from "./native-mls-production";

const origin = "https://www.incommon.rocks";
const config: NodeJS.ProcessEnv = {
  NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", VERCEL_TARGET_ENV: "production",
  VERCEL_URL: "synthetic-production-build.vercel.app",
  E2EE_NATIVE_MLS_WEB_ORIGIN: origin, E2EE_NATIVE_MLS_PRODUCTION_PILOT: "true",
  E2EE_NATIVE_MLS_DEVICE_PILOT: "true", E2EE_NATIVE_MLS_DM_PILOT: "true",
  E2EE_NATIVE_MLS_DM_RESTART_PILOT: "true", E2EE_NATIVE_MLS_GROUP_PILOT: "true",
};

test("production text ingress is an explicit canonical Vercel-only candidate, not an expansion of other gates", () => {
  assert.equal(nativeMlsProductionPilotOrigin(config, [origin], origin), origin);
  assert.equal(nativeMlsProductionPilotOrigin({}, [origin], origin), undefined);
  assert.equal(nativeMlsProductionPilotOrigin(config, [origin], "https://incommon.rocks"), undefined);
  assert.equal(nativeMlsProductionPilotOrigin(config, ["https://incommon.rocks"], origin), undefined);
  assert.equal(nativeMlsDevicePilotOrigin(config, [origin]), undefined);
  assert.equal(nativeMlsDmV3PilotEnabled(config, origin), false);
  for (const extra of [
    { VERCEL: undefined }, { VERCEL_URL: undefined }, { VERCEL_URL: "fake.vercel.app.evil.test" },
    { VERCEL_ENV: "preview" }, { NODE_ENV: "development" }, { VERCEL_TARGET_ENV: "preview" },
    { E2EE_NATIVE_MLS_WEB_ORIGIN: origin + "/" }, { E2EE_NATIVE_MLS_WEB_ORIGIN: "https://incommon.rocks" },
    { E2EE_NATIVE_MLS_PREVIEW_DB_ID: "a".repeat(32) }, { E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET: "synthetic" },
    { E2EE_MATRIX_BOUND_ENABLED: "true" }, { E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED: "true" },
    ...["PRODUCTION_PILOT", "DEVICE_PILOT", "DM_PILOT", "DM_RESTART_PILOT", "GROUP_PILOT"].map(
      flag => ({ ["E2EE_NATIVE_MLS_" + flag]: "false" }),
    ),
    ...["PREVIEW_PILOT", "HISTORY_ARCHIVE_PILOT", "MEDIA_PILOT", "GROUP_MEDIA_PILOT", "CUTOVER_PILOT", "REQUIRED_PILOT",
      "EXISTING_POLICY_PILOT", "V3_CAPACITY_16_PILOT"].map(flag => ({ ["E2EE_NATIVE_MLS_" + flag]: "true" })),
  ]) assert.equal(nativeMlsProductionPilotOrigin({ ...config, ...extra }, [origin], origin), undefined, JSON.stringify(extra));
});

test("strict candidate limiters never fall back to per-instance memory, ordinary limiters unchanged", async () => {
  const options = { name: "production-mls-test", limit: 1, windowMs: 60_000 };
  assert.equal(await createSharedRateLimiter({ ...options, redis: null, requireRedis: true }).allow("account"), false);
  const broken = { eval: async () => { throw Error("synthetic out"); } };
  assert.equal(await createSharedRateLimiter({ ...options, redis: broken, requireRedis: true }).allow("account"), false);
  const unexpected = { eval: async () => null };
  assert.equal(await createSharedRateLimiter({ ...options, redis: unexpected, requireRedis: true }).allow("account"), false);
  let count = 0;
  const shared = { eval: async () => ++count };
  const instances = [1, 2].map(() => createSharedRateLimiter({ ...options, redis: shared, requireRedis: true }));
  assert.equal(await instances[0]!.allow("account"), true);
  assert.equal(await instances[1]!.allow("account"), false);
  assert.equal(await createSharedRateLimiter({ ...options, redis: broken }).allow("account"), true);
});

test("device cohort lookup is not authority: the exact room/caller must pass the locked SQL predicate", async () => {
  const calls: unknown[][] = [];
  const fake = { $queryRaw: async (_query: TemplateStringsArray, ...params: unknown[]) => {
    calls.push(params);
    return calls.length === 1 ? [{ conversationId: "approved-room" }] : [{ allowed: false }];
  } } as never;
  assert.equal(await nativeMlsProductionRoomAllowed(fake, "owner-a"), false);
  assert.deepEqual(calls, [["owner-a", "owner-a"], ["approved-room", "owner-a"]]);
});

test("production device and V3 ingress consult the live cohort inside every transaction before writing", async () => {
  const app = Fastify();
  let queries = 0, transactions = 0, allowRoom = false;
  const db = { $transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
    transactions++;
    // No entity, device or application-write methods are present in this
    // fake. Any premature admission/write would fail rather than pass a test.
    return callback({ $queryRaw: async (query: TemplateStringsArray) => {
      queries++;
      return String(query).includes("native_mls_production_text_cohort") ? [{ conversationId: "approved-room" }] : [{ allowed: allowRoom }];
    } });
  } } as never;
  const auth = { userId: "owner-a", sessionId: "session-a" };
  const options = { db, origin, productionTextOnly: true, session: async () => auth, redis: { eval: async () => 1 } };
  registerNativeMlsDevicePilot(app, options);
  registerNativeMlsDmV3Pilot(app, options);
  const deviceId = "0123456789abcdef";
  const token = (size: number) => Buffer.alloc(size, 1).toString("base64url");
  const header: Record<string, string> = { origin, host: "www.incommon.rocks", "content-type": "application/json" };
  const ingress = (url: string, payload: Record<string, unknown>, headers = header) =>
    app.inject({ method: "POST", url: "/api/secure-messages/mls/" + url, headers, payload });
  const actor = { expectedOwnerId: auth.userId };
  const groupAction = { ...actor, deviceId, conversationId: "approved-room", action: "status", payloadDigest: token(32) };
  try {
    for (const [action, payload] of [
      ["challenge", { ...actor, operation: "enroll", bindingPublicKey: token(65) }],
      ["challenge", { ...actor, operation: "check", deviceId }],
      ["complete", { ...actor, challengeId: token(32), signature: token(64), mlsPublicKey: token(32) }],
      ["list", actor], ["revoke", { ...actor, deviceId }],
    ] as const) {
      const response = await ingress("device/" + action, payload);
      assert.equal(response.statusCode, 404, response.body);
      assert.deepEqual(response.json(), { error: "not_found" });
    }
    assert.equal((await ingress("conversation-v3/challenge", groupAction)).statusCode, 404);
    assert.equal((await ingress("conversation-v3/execute", { ...groupAction, challengeId: token(32), signature: token(64), payload: "{}" })).statusCode, 404);
    assert.equal(transactions, 7);
    assert.equal(queries, 12);
    const wrongOrigin = await ingress("device/list", actor, { ...header, origin: "https://incommon.rocks" });
    assert.equal(wrongOrigin.statusCode, 403);
    for (const host of ["incommon.rocks", "synthetic-production-build.vercel.app", "www.incommon.rocks:443", "evil.example.test"]) {
      const spoofed = { ...header, host, "x-forwarded-host": "www.incommon.rocks" };
      assert.equal((await ingress("device/list", actor, spoofed)).statusCode, 403);
      assert.equal((await ingress("conversation-v3/challenge", groupAction, spoofed)).statusCode, 403);
    }
    assert.equal((await ingress("device/list", { expectedOwnerId: "other-account" })).statusCode, 403);
    assert.equal(transactions, 7);
    allowRoom = true;
    const cutover = await ingress("conversation-v3/challenge", { ...groupAction, action: "approveCutover" });
    assert.equal(cutover.statusCode, 403);
    assert.deepEqual(cutover.json(), { error: "cutover_disabled" });
    assert.equal(transactions, 8);
    allowRoom = false;
    assert.equal((await ingress("device/list", actor)).statusCode, 404);
  } finally { await app.close(); }
});

test("production V3 registration rejects enabling a broader transport", async () => {
  const app = Fastify();
  try {
    const options = { db: {} as never, origin, productionTextOnly: true, session: async () => null };
    for (const flag of ["mediaEnabled", "cutoverEnabled", "wide16Enabled"]) {
      assert.throws(() => registerNativeMlsDmV3Pilot(app, { ...options, [flag]: true }), /TEXT_ONLY/);
    }
  } finally { await app.close(); }
});
