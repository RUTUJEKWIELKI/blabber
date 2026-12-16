import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

import { TRPCError } from "@trpc/server";

import { readablePostIds } from "./social";

// A filtered page still has to advance, but its last raw ID may belong
// to an inaccessible post. Bind encrypted scan positions to one viewer.
// Local runs without Better Auth configured use an ephemeral key.
const key = createHmac("sha256", process.env.BETTER_AUTH_SECRET || randomBytes(32))
  .update("incommon.post-cursor.v1").digest();

export function postCursor(
  viewerId: string,
  id: string | null,
  returned: readonly { id: string }[],
): string | null {
  if (!id || returned.some((post) => post.id === id)) return id;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(viewerId));
  const body = Buffer.concat([nonce, cipher.update(id, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return "v1." + body.toString("base64url");
}

export async function readPostCursor(
  db: any, viewerId: string, cursor?: string | null, scheduledOnly = false,
): Promise<string | undefined> {
  if (!cursor) return undefined;
  // A snapshot continuation is never a raw legacy ID or a fresh page.
  if (cursor.startsWith("fy1.")) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid feed cursor" });
  if (!cursor.startsWith("v1.")) {
    // Raw legacy anchors are accepted only while readable. An inaccessible
    // and an unknown anchor get exactly the same response.
    const options = scheduledOnly ? { scheduledOwnerIds: new Set([cursor]) } : {};
    if (!(await readablePostIds(db, viewerId, [cursor], options)).has(cursor)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid feed cursor" });
    }
    return cursor;
  }
  try {
    if (cursor.length > 512) throw new RangeError();
    const data = Buffer.from(cursor.slice(3), "base64url");
    if (data.length < 29 || data.toString("base64url") !== cursor.slice(3)) throw new RangeError();
    const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    cipher.setAAD(Buffer.from(viewerId));
    cipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString("utf8");
  } catch {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid feed cursor" });
  }
}
