import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Database } from "@blabber/db";
import { createSharedRateLimiter, type RedisEvalClient } from "@blabber/api/lib/rate-limit";
import { stepUpState } from "@blabber/api/lib/step-up";

type Actor = { userId: string; sessionId: string };
type Options = { db: Database; origin: string; session(req: FastifyRequest): Promise<Actor | null>; redis?: RedisEvalClient | null };
type Row = { revision: number; ciphertext: Uint8Array | null; lastReceipt: string; lastAction: string; updatedAt: Date };
const PREFIX = "/api/secure-messages/mls/history-archive/";
const MAX_BYTES = 544 * 1024;
const prefix = Buffer.from("age-encryption.org/v1\n-> mlkem768x25519 ", "ascii");
const owner = z.string().min(1).max(255).regex(/^[A-Za-z0-9_-]+$/);
const base = { expectedOwnerId: owner };
const revision = z.number().int().min(0).max(1_000_000_000);
const receipt = z.string().uuid().refine(value => value === value.toLowerCase());
const encoded = z.string().min(56).max(Math.ceil(MAX_BYTES * 4 / 3)).regex(/^[A-Za-z0-9_-]+$/);
const bodies = {
  status: z.strictObject(base),
  read: z.strictObject(base),
  save: z.strictObject({ ...base, expectedRevision: revision, receipt, ciphertext: encoded }),
  delete: z.strictObject({ ...base, expectedRevision: revision, receipt, confirm: z.literal("delete_history_archive") }),
};
class Fault extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
function require(value: unknown, status: number, code: string): asserts value {
  if (!value) throw new Fault(status, code);
}
function decode(value: string) {
  const bytes = Buffer.from(value, "base64url");
  require(bytes.length <= MAX_BYTES && bytes.length > prefix.length && bytes.toString("base64url") === value &&
    bytes.subarray(0, prefix.length).equals(prefix), 400, "invalid_archive");
  return bytes;
}
function state(row: Row | null) {
  return { revision: row?.revision ?? 0, present: Boolean(row?.ciphertext), size: row?.ciphertext?.byteLength ?? 0,
    updatedAt: row?.updatedAt.toISOString() ?? null };
}
/** Local only. An opaque account archive grants no MLS or ordinary-chat permissions. */
export function nativeMlsHistoryArchivePilotEnabled(env: NodeJS.ProcessEnv, origin?: string): boolean {
  if (!origin || env.E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT !== "true" || env.E2EE_NATIVE_MLS_DEVICE_PILOT !== "true" ||
      env.E2EE_NATIVE_MLS_DM_PILOT !== "true" || env.E2EE_NATIVE_MLS_DM_RESTART_PILOT !== "true" ||
      !["test", "development"].includes(env.NODE_ENV ?? "") || ["production", "preview"].includes(env.VERCEL_ENV ?? "")) return false;
  try { const url = new URL(origin); return url.origin === origin && ["http:", "https:"].includes(url.protocol) && ["localhost", "127.0.0.1"].includes(url.hostname); }
  catch { return false; }
}

/** Server cannot verify archive sender authenticity or decrypt any age data.
 * Account step-up protects backup access/replacement, not the recovery key. */
export function registerNativeMlsHistoryArchive(app: FastifyInstance, { db, origin, session, redis }: Options) {
  const limit = (name: string, count: number) => createSharedRateLimiter({ name: "native-mls-history-" + name, limit: count, windowMs: 60_000, redis });
  const ip = limit("ip", 120), account = limit("account", 20), write = limit("write", 10);
  for (const action of ["status", "read", "save", "delete"] as const) {
    app.post(PREFIX + action, { bodyLimit: Math.ceil(MAX_BYTES * 4 / 3) + 2048 }, async (req, reply) => {
      reply.header("Cache-Control", "private, no-store").header("Referrer-Policy", "no-referrer").header("X-Content-Type-Options", "nosniff");
      try {
        require(await ip.allow(req.ip), 429, "rate_limited");
        require(req.headers.origin === origin && !req.headers.authorization && /^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? ""), 403, "forbidden");
        const actor = await session(req); require(actor, 401, "session_required");
        require(await account.allow(actor.userId), 429, "rate_limited");
        const input = bodies[action].safeParse(req.body);
        require(input.success, 400, "invalid_request");
        require(input.data.expectedOwnerId === actor.userId, 403, "forbidden");
        if (action === "save" || action === "delete") require(await write.allow(actor.userId), 429, "rate_limited");
        // Validate byte bounds before opening the transaction.
        const newBytes = action === "save" ? decode(bodies.save.parse(req.body).ciphertext) : null;
        const result = await db.$transaction(async tx => {
          const user = await tx.$queryRaw<{ id: string; suspendedUntil: Date | null }[]> `SELECT id,"suspendedUntil" FROM "user" WHERE id=${actor.userId} FOR NO KEY UPDATE`;
          require(user.length === 1 && (!user[0]!.suspendedUntil || user[0]!.suspendedUntil <= new Date()), 403, "forbidden");
          const live = await tx.$queryRaw<{ id: string; createdAt: Date }[]> `SELECT id,"createdAt" FROM "session" WHERE id=${actor.sessionId} AND "userId"=${actor.userId}
            AND "expiresAt">clock_timestamp() AT TIME ZONE 'UTC' FOR SHARE`;
          require(live.length === 1, 401, "session_required");
          const [deactivated, deleting] = await Promise.all([
            tx.accountState.findUnique({ where: { userId: actor.userId }, select: { deactivatedAt: true } }),
            tx.accountDeletion.findFirst({ where: { userId: actor.userId, cancelledAt: null, completedAt: null }, select: { userId: true } }),
          ]);
          require(!deactivated?.deactivatedAt && !deleting, 403, "forbidden");
          require((await stepUpState({ user: { id: actor.userId }, session: { id: actor.sessionId, createdAt: live[0]!.createdAt } })).confirmed, 403, "step_up_required");
          const current = await tx.nativeMlsHistoryArchive.findUnique({ where: { ownerId: actor.userId } });
          if (action === "status") return state(current);
          if (action === "read") {
            require(current?.ciphertext, 404, "not_found");
            return { ...state(current), ciphertext: Buffer.from(current.ciphertext).toString("base64url") };
          }
          const q = action === "save" ? bodies.save.parse(req.body) : bodies.delete.parse(req.body);
          if (current?.lastReceipt === q.receipt) {
            require(current.lastAction === action && current.revision === q.expectedRevision + 1 &&
              (action === "delete" ? current.ciphertext === null : current.ciphertext && newBytes &&
                Buffer.from(current.ciphertext).equals(newBytes)), 409, "receipt_conflict");
            return state(current);
          }
          require((current?.revision ?? 0) === q.expectedRevision && q.expectedRevision < 1_000_000_000, 409, "revision_conflict");
          if (action === "delete") require(current?.ciphertext, 404, "not_found");
          const next = { revision: q.expectedRevision + 1, ciphertext: newBytes, lastReceipt: q.receipt, lastAction: action, updatedAt: new Date() };
          const saved = current ? await tx.nativeMlsHistoryArchive.update({ where: { ownerId: actor.userId }, data: next }) :
            await tx.nativeMlsHistoryArchive.create({ data: { ownerId: actor.userId, ...next } });
          return state(saved);
        }, { maxWait: 3000, timeout: 5000 });
        return reply.send(result);
      } catch (error) {
        const fault = error instanceof Fault ? error : new Fault(503, "unavailable");
        if (fault.status === 429) reply.header("Retry-After", "60");
        return reply.code(fault.status).send({ error: fault.code });
      }
    });
  }
}
