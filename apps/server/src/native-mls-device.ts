import { createPublicKey, randomBytes, randomUUID, verify, type KeyObject } from "node:crypto";
import { createSharedRateLimiter, type RedisEvalClient } from "@blabber/api/lib/rate-limit";
import { stepUpState } from "@blabber/api/lib/step-up";
import { isUniqueViolation } from "@blabber/api/lib/prisma-errors";
import type { Database } from "@blabber/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { verifiedPreviewOrigin, type NativeMlsPreviewAdmission } from "./native-mls-preview";
import { nativeMlsProductionRequestHost, nativeMlsProductionRoomAllowed } from "./native-mls-production";
import { nativeMlsProductionGroupDeviceAllowed } from "./native-mls-production-group-lifecycle";
import { nativeMlsProductionDeviceAllowed } from "./native-mls-production-lifecycle";

type Actor = { userId: string; sessionId: string };
type Tx = Omit<Database, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;
type Options = { db: Database; origin: string; session(req: FastifyRequest): Promise<Actor | null>; redis?: RedisEvalClient | null; productionTextOnly?: boolean; productionDmLifecycle?: boolean; productionGroupLifecycle?: boolean };
const DEVICE_PREFIX = "/api/secure-messages/mls/device/";
const proofLabel = "incommon:native-mls-device:v1";
const expiryMs = 120_000;
const ownerId = z.string().min(1).max(255);
const deviceId = z.string().regex(/^[0-9a-f]{16}$/);
const base64url = (n: number) => z.string().length(Math.ceil(n * 8 / 6)).regex(/^[A-Za-z0-9_-]+$/)
  .refine(value => Buffer.from(value, "base64url").toString("base64url") === value && Buffer.from(value, "base64url").length === n);
const p256 = base64url(65);
const claimedEd25519 = base64url(32);
const base = { expectedOwnerId: ownerId };
const challengeBody = z.discriminatedUnion("operation", [
  z.strictObject({ ...base, operation: z.literal("enroll"), bindingPublicKey: p256 }),
  z.strictObject({ ...base, operation: z.literal("check"), deviceId }),
]);
const completeBody = z.strictObject({ ...base, challengeId: base64url(32), signature: base64url(64), mlsPublicKey: claimedEd25519.optional() });
const listBody = z.strictObject(base);
const revokeBody = z.strictObject({ ...base, deviceId });
const actionBodies = { challenge: challengeBody, complete: completeBody, list: listBody, revoke: revokeBody };

class Fault extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
function reject(status: number, code: string): never { throw new Fault(status, code); }

/** Local/preview admission only. Production is a separate, restricted text candidate. */
export function nativeMlsDevicePilotOrigin(env: NodeJS.ProcessEnv, allowed: readonly string[], preview?: NativeMlsPreviewAdmission): string | undefined {
  if (env.VERCEL_ENV === "preview") {
    const origin = verifiedPreviewOrigin(env, preview);
    return env.E2EE_NATIVE_MLS_DEVICE_PILOT === "true" && origin && allowed.length === 1 && allowed[0] === origin ? origin : undefined;
  }
  if (env.E2EE_NATIVE_MLS_DEVICE_PILOT !== "true" || !["test", "development"].includes(env.NODE_ENV ?? "") || ["production", "preview"].includes(env.VERCEL_ENV ?? "")) return;
  const origin = env.E2EE_NATIVE_MLS_WEB_ORIGIN;
  if (!origin || !allowed.includes(origin)) return;
  try {
    const url = new URL(origin);
    if (url.origin === origin && (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) return origin;
  } catch { /* Invalid origins fail closed. */ }
}

function bindingKey(raw: string): KeyObject {
  if (!p256.safeParse(raw).success) reject(400, "invalid_request");
  const point = Buffer.from(raw, "base64url");
  if (point[0] !== 4) reject(400, "invalid_request");
  try {
    return createPublicKey({ format: "jwk", key: {
      kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url"),
    } });
  } catch { return reject(400, "invalid_request"); }
}

type Challenge = { ownerId: string; purpose: string; origin: string; id: string; deviceId: string; bindingPublicKey: string; expiresAt: Date };
/** Exact UTF-8 bytes signed with standard ECDSA P-256/SHA-256 (IEEE-P1363). */
export function nativeMlsDeviceTranscript(c: Challenge, accountUuid: string, claimedMlsPublicKey: string): string {
  return JSON.stringify([proofLabel, c.purpose, c.origin, c.ownerId, c.id, c.deviceId, accountUuid,
    c.expiresAt.toISOString(), c.bindingPublicKey, claimedMlsPublicKey]);
}

/** Serialize candidate operations per account, revalidate the session and current lifecycle state. */
async function liveAccount(tx: Tx, actor: Actor) {
  const users = await tx.$queryRaw<{ suspendedUntil: Date | null }[]>`SELECT "suspendedUntil" FROM "user" WHERE id=${actor.userId} FOR UPDATE`;
  if (!users.length || (users[0]!.suspendedUntil && users[0]!.suspendedUntil > new Date())) reject(403, "forbidden");
  const sessions = await tx.$queryRaw<{ createdAt: Date }[]>`SELECT "createdAt" FROM "session" WHERE id=${actor.sessionId}
    AND "userId"=${actor.userId} AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE`;
  if (!sessions.length) reject(401, "session_required");
  const [state, deletion] = await Promise.all([
    tx.accountState.findUnique({ where: { userId: actor.userId }, select: { deactivatedAt: true } }),
    tx.accountDeletion.findFirst({ where: { userId: actor.userId, cancelledAt: null, completedAt: null }, select: { userId: true } }),
  ]);
  if (state?.deactivatedAt || deletion) reject(403, "forbidden");
  return sessions[0]!;
}

async function confirmStepUp(actor: Actor, session: { createdAt: Date }) {
  if (!(await stepUpState({ user: { id: actor.userId }, session: { id: actor.sessionId, createdAt: session.createdAt } })).confirmed)
    reject(403, "step_up_required");
}

function candidate(accountUuid: string, device: { id: string; claimedMlsPublicKey: string }) {
  // A positive possession result is NOT a transferable authorization token, a verified peer, or a claim of E2EE.
  return { accountUuid, deviceId: device.id, mlsPublicKey: device.claimedMlsPublicKey, credentialState: "candidate",
    bindingAuthenticated: true };
}

/**
 * Candidate account/device enrollment only. No KeyPackage publishing, recipient
 * directory, sessions/tokens, group admission, messages, or ordinary-chat writes.
 * A claimed MLS signature public key must later be verified against actual MLS
 * client credentials and independently approved by peers before encryption.
 */
export function registerNativeMlsDevicePilot(app: FastifyInstance, { db, origin, session, redis, productionTextOnly = false, productionDmLifecycle = false, productionGroupLifecycle = false }: Options) {
  if((productionTextOnly&&productionDmLifecycle)||(productionGroupLifecycle&&!productionDmLifecycle))throw Error("NATIVE_MLS_PRODUCTION_MODE_CONFLICT");
  const production=productionTextOnly||productionDmLifecycle;
  const limit = (name: string, quota: number) => createSharedRateLimiter({
    name: "native-mls-candidate-" + (production ? "production-" : "") + name,
    limit: quota, windowMs: 60_000, redis, requireRedis: production,
  });
  const ingress = limit("ip", 120), account = limit("account", 30);
  for (const action of ["challenge", "complete", "list", "revoke"] as const) {
    app.post(DEVICE_PREFIX + action, { bodyLimit: 2048 }, async (req, reply) => {
      reply.header("Cache-Control", "private, no-store").header("Referrer-Policy", "no-referrer").header("X-Content-Type-Options", "nosniff");
      try {
        if (!await ingress.allow(req.ip)) reject(429, "rate_limited");
        if (req.headers.origin !== origin || (production && !nativeMlsProductionRequestHost(req.headers.host)) ||
            req.headers.authorization || !/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? ""))
          reject(403, "forbidden");
        const actor = await session(req);
        if (!actor) reject(401, "session_required");
        if (!await account.allow(actor.userId)) reject(429, "rate_limited");
        const parsed = actionBodies[action].safeParse(req.body);
        if (!parsed.success) reject(400, "invalid_request");
        if (parsed.data.expectedOwnerId !== actor.userId) reject(403, "forbidden");
        const result = await db.$transaction(async tx => {
          // Check every operation, not just enrollment or a cached session.
          // Keep the approved DM/owners locked before the account lock below.
          if (productionTextOnly && !await nativeMlsProductionRoomAllowed(tx, actor.userId)) reject(404, "not_found");
          // Check exact group scope before the account-only path takes an owner lock.
          // Simultaneous members enrolling must all lock group -> owners in the same order.
          if (productionDmLifecycle && !(productionGroupLifecycle && await nativeMlsProductionGroupDeviceAllowed(tx,actor)) &&
            !await nativeMlsProductionDeviceAllowed(tx, actor)) reject(404, "not_found");
          const authoritativeSession = await liveAccount(tx, actor);
          const owner = actor.userId;
          const [{ now }] = await tx.$queryRaw<[{ now: Date }]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
          let identity = await tx.nativeMlsIdentity.findUnique({ where: { ownerId: owner } });
          await tx.nativeMlsDeviceChallenge.deleteMany({ where: { ownerId: owner, expiresAt: { lte: now } } });
          if (action === "challenge") {
            const input = challengeBody.parse(req.body);
            if (input.operation === "enroll") await confirmStepUp(actor, authoritativeSession);
            const binding = input.operation === "enroll" ? input.bindingPublicKey :
              (await tx.nativeMlsDevice.findFirst({ where: { id: input.deviceId, ownerId: owner, revokedAt: null } }))?.bindingPublicKey;
            if (!binding) reject(404, "not_found");
            bindingKey(binding);
            if (!identity) {
              if (input.operation !== "enroll") reject(404, "not_found");
              identity = await tx.nativeMlsIdentity.create({ data: { ownerId: owner, accountUuid: randomUUID(), createdAt: now } });
            }
            if (input.operation === "enroll") {
              if (await tx.nativeMlsDevice.count({ where: { ownerId: owner, revokedAt: null } }) >= 8 ||
                  await tx.nativeMlsDevice.count({ where: { ownerId: owner } }) >= 128) reject(409, "device_limit");
              // Never revive an old or revoked signing key. The global public-key index also rejects concurrent reuse.
              if (await tx.nativeMlsDevice.findUnique({ where: { bindingPublicKey: binding }, select: { id: true } })) reject(409, "binding_invalid");
            }
            const pending = await tx.nativeMlsDeviceChallenge.count({ where: { ownerId: owner } });
            if (pending >= 8) reject(429, "rate_limited");
            const c = await tx.nativeMlsDeviceChallenge.create({ data: {
              id: randomBytes(32).toString("base64url"), ownerId: owner, sessionId: actor.sessionId,
              purpose: input.operation, deviceId: input.operation === "enroll" ? randomBytes(8).toString("hex") : input.deviceId,
              bindingPublicKey: binding, origin, createdAt: now, expiresAt: new Date(now.getTime() + expiryMs),
            } });
            return { challengeId: c.id, deviceId: c.deviceId, accountUuid: identity.accountUuid, expectedOwnerId: owner,
              expiresAt: c.expiresAt.toISOString(), origin, operation: c.purpose, bindingPublicKey: binding };
          }
          if (action === "list") {
            await confirmStepUp(actor, authoritativeSession);
            const devices = await tx.nativeMlsDevice.findMany({ where: { ownerId: owner }, orderBy: { createdAt: "desc" },
              select: { id: true, createdAt: true, revokedAt: true }, take: 128 });
            return { devices, credentialState: "candidate" };
          }
          if (action === "revoke") {
            await confirmStepUp(actor, authoritativeSession);
            const { deviceId } = revokeBody.parse(req.body);
            const changed = await tx.nativeMlsDevice.updateMany({ where: { id: deviceId, ownerId: owner, revokedAt: null }, data: { revokedAt: now } });
            if (changed.count !== 1) reject(404, "not_found");
            await tx.nativeMlsDeviceChallenge.deleteMany({ where: { ownerId: owner, deviceId } });
            return { revoked: true };
          }
          const input = completeBody.parse(req.body);
          const c = await tx.nativeMlsDeviceChallenge.findFirst({ where: {
            id: input.challengeId, ownerId: owner, sessionId: actor.sessionId, origin, expiresAt: { gt: now },
          } });
          if (!c || !identity) reject(409, "binding_invalid");
          const enrolled = c.purpose === "enroll";
          if (enrolled) await confirmStepUp(actor, authoritativeSession);
          const device = enrolled ? null :
            await tx.nativeMlsDevice.findFirst({ where: { id: c.deviceId, ownerId: owner, revokedAt: null } });
          if ((!enrolled && (!device || device.bindingPublicKey !== c.bindingPublicKey || input.mlsPublicKey !== undefined)) ||
              (enrolled && input.mlsPublicKey === undefined)) reject(409, "binding_invalid");
          const key = enrolled ? input.mlsPublicKey! : device!.claimedMlsPublicKey;
          const valid = verify("sha256", Buffer.from(nativeMlsDeviceTranscript(c, identity.accountUuid, key), "utf8"),
            { key: bindingKey(c.bindingPublicKey), dsaEncoding: "ieee-p1363" }, Buffer.from(input.signature, "base64url"));
          if (!valid) reject(409, "binding_invalid");
          // Use database-wall-clock expiry at the actual admission point, not at transaction start.
          const consumed = await tx.$executeRaw`DELETE FROM "native_mls_device_challenge"
            WHERE id=${c.id} AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
          if (consumed !== 1) reject(409, "binding_invalid");
          if (device) return candidate(identity.accountUuid, device);
          if (await tx.nativeMlsDevice.count({ where: { ownerId: owner, revokedAt: null } }) >= 8 ||
              await tx.nativeMlsDevice.count({ where: { ownerId: owner } }) >= 128) reject(409, "device_limit");
          const created = await tx.nativeMlsDevice.create({ data: {
            id: c.deviceId, ownerId: owner, bindingPublicKey: c.bindingPublicKey, claimedMlsPublicKey: key, createdAt: now,
          } });
          return candidate(identity.accountUuid, created);
        }, { maxWait: 3000, timeout: 5000 });
        return reply.send(result);
      } catch (error) {
        const fault = error instanceof Fault ? error : isUniqueViolation(error) ? new Fault(409, "binding_invalid") : new Fault(503, "unavailable");
        if (fault.status === 429) reply.header("Retry-After", "60");
        return reply.code(fault.status).send({ error: fault.code });
      }
    });
  }
}
