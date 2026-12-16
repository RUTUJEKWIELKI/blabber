import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { FOR_YOU_SOURCE_LIMITS, type RankedForYou } from "./for-you-offline";

const MAX_ROWS = Object.values(FOR_YOU_SOURCE_LIMITS).reduce((sum, limit) => sum + limit, 0);
const TTL_MS = 10 * 60_000;
const PREFIX = "fy1.";
const PAGE_SIZE = 20;
const sessionId = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const position = z.object({
  sid: sessionId, offset: z.number().int().positive().lt(MAX_ROWS),
}).strict();
const entry = z.object({
  id: z.string().min(1).max(128),
  sources: z.array(z.enum(["graph", "interests", "fresh", "underexposed"])).min(1).max(4),
  direct: z.boolean(),
  discovery: z.boolean(),
}).strict();
const schema = z.object({
  expiresAt: z.number().int().positive(),
  revision: z.string().min(1).max(128),
  rows: z.array(entry).max(MAX_ROWS),
}).strict();

export type SnapshotRow = z.infer<typeof entry>;
export type SnapshotSeed = {
  ranked: readonly RankedForYou[];
  direct: ReadonlySet<string>;
  publicDiscovery: ReadonlySet<string>;
  revision: string;
};

// Inject a shared, time-bounded Redis client. The adapter only ever sees
// random keys and authenticated ciphertext. Reads do not refresh expiry.
export type SnapshotStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiry: "PX", ttl: number, mode: "NX"): Promise<"OK" | null>;
};

export function invalidSnapshot(): never {
  throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid feed cursor" });
}

// Also configure the Redis driver's command timeout. This bound is for
// the request itself; an abandoned SET has a random key and a fixed TTL.
async function cache<T>(operation: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new TRPCError({ code: "SERVICE_UNAVAILABLE" })), 250);
      }),
    ]);
  } catch {
    throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  } finally {
    clearTimeout(timeout);
  }
}

/** A snapshot fixes order, never permission. Only fresh delivery can produce cards. */
export function createSnapshotPager(store: SnapshotStore, secret: Buffer, clock = Date.now) {
  if (secret.length < 32) throw new RangeError("Missing snapshot key");
  const key = createHmac("sha256", secret).update("incommon.for-you.session.v1").digest();

  function seal(data: unknown, aad: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(aad));
    return Buffer.concat([nonce, cipher.update(JSON.stringify(data), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
  }
  function open<T>(input: string, schema: z.ZodType<T>, aad: string): T {
    try {
      const bytes = Buffer.from(input, "base64url");
      if (bytes.length < 29 || bytes.toString("base64url") !== input) return invalidSnapshot();
      const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      cipher.setAAD(Buffer.from(aad));
      cipher.setAuthTag(bytes.subarray(-16));
      return schema.parse(JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString("utf8")));
    } catch {
      return invalidSnapshot();
    }
  }

  return async function page<T extends { id: string }>(
    viewerId: string,
    cursor: string | null | undefined,
    rank: () => Promise<SnapshotSeed>,
    deliver: (rows: readonly SnapshotRow[], revision: string) => Promise<readonly T[]>,
  ) {
    if (!viewerId) return invalidSnapshot();
    const cursorScope = JSON.stringify(["for-you", viewerId, PAGE_SIZE]);
    const start = cursor == null;
    if (!start && (!cursor.startsWith(PREFIX) || cursor.length > 256)) return invalidSnapshot();
    const { sid, offset } = start
      ? { sid: randomBytes(24).toString("base64url"), offset: 0 }
      : open(cursor.slice(PREFIX.length), position, cursorScope);
    const cacheKey = "incommon:fy1:" + sid;
    const cacheScope = JSON.stringify(["snapshot", viewerId, sid]);
    let snapshot: z.infer<typeof schema>;
    if (start) {
      const { ranked, direct, publicDiscovery, revision } = await rank();
      const rows = ranked.map(({ id, sources }) => ({
        id, sources, direct: direct.has(id), discovery: publicDiscovery.has(id),
      }));
      if (new Set(rows.map(({ id }) => id)).size !== rows.length) return invalidSnapshot();
      snapshot = schema.parse({ expiresAt: clock() + TTL_MS, rows, revision });
    } else {
      const data = await cache(store.get(cacheKey));
      if (!data || data.length > 128_000) return invalidSnapshot();
      snapshot = open(data, schema, cacheScope);
      if (clock() >= snapshot.expiresAt || offset >= snapshot.rows.length || offset % PAGE_SIZE !== 0) return invalidSnapshot();
    }

    // Consume every slot in the requested window even if policy removed
    // some posts. A retry or another instance cannot shift later windows.
    const window = snapshot.rows.slice(offset, offset + PAGE_SIZE);
    const safe = await deliver(window, snapshot.revision);
    const byId = new Map(safe.map((item) => [item.id, item]));
    const items = window.flatMap(({ id }) => {
      const current = byId.get(id);
      return current ? [current] : [];
    });
    const ttl = snapshot.expiresAt - clock();
    if (ttl <= 0) return invalidSnapshot();
    const next = offset + window.length;
    if (next >= snapshot.rows.length) return { items, nextCursor: null };
    if (start && await cache(store.set(cacheKey, seal(snapshot, cacheScope), "PX", ttl, "NX")) !== "OK") {
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
    }
    return { items, nextCursor: PREFIX + seal({ sid, offset: next }, cursorScope) };
  };
}
