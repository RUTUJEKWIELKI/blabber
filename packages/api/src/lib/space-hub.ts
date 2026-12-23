import type { Database } from "@blabber/db";
import { Prisma } from "@blabber/db/sql";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

type Reader = Pick<Database, "$queryRaw">;
type Tx = Pick<Database, "$queryRaw" | "$executeRaw">;
const utc = Prisma.sql`(statement_timestamp() AT TIME ZONE 'UTC')`;
const active = (user: Prisma.Sql) => Prisma.sql`
  (${user}."suspendedUntil" IS NULL OR ${user}."suspendedUntil" <= ${utc})
  AND NOT EXISTS (SELECT 1 FROM "account_state" a WHERE a."userId"=${user}.id AND a."deactivatedAt" IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId"=${user}.id AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)`;
const eligible = Prisma.sql`
  ${active(Prisma.sql`o`)} AND ${active(Prisma.sql`v`)}
  AND NOT EXISTS (SELECT 1 FROM "blocked_user" b WHERE (b."blockerId",b."blockedId") IN ((o.id,v.id),(v.id,o.id)))
  AND NOT EXISTS (SELECT 1 FROM "muted_user" m WHERE m."muterId"=v.id AND m."mutedId"=o.id)`;
const accepts = Prisma.sql`(v."chatWhoCanInvite"='everyone' OR (v."chatWhoCanInvite"='mutuals'
  AND EXISTS (SELECT 1 FROM "follow" f WHERE (f."followerId",f."followingId")=(v.id,o.id))
  AND EXISTS (SELECT 1 FROM "follow" f WHERE (f."followerId",f."followingId")=(o.id,v.id))))`;
const sources = (me: string) =>
  Prisma.sql`FROM "space" s JOIN "user" o ON o.id=s."ownerId" JOIN "user" v ON v.id=${me}`;
export const spaceId = z
  .string()
  .min(1)
  .max(128)
  .refine((v) => !v.includes("\0"));
export const directorySchema = z
  .strictObject({
    query: z
      .string()
      .trim()
      .max(200)
      .refine((v) => !v.includes("\0"))
      .optional(),
    yours: z.boolean().optional(),
    discoverableOnly: z.boolean().optional(),
    cursor: z
      .strictObject({ at: z.string().datetime(), id: spaceId })
      .optional(),
  })
  .optional();

type SpaceRow = {
  id: string;
  name: string;
  description: string | null;
  ownerId: string;
  createdAt: Date;
  hasAvatar: boolean;
  hasPublicChannel: boolean;
  joined: boolean;
};
export async function directoryRows(
  db: Reader,
  me: string,
  input: z.infer<typeof directorySchema>,
) {
  const tokens = (input?.query ?? "")
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 12);
  const ownOrJoined = Prisma.sql`(s."ownerId"=v.id OR EXISTS (SELECT 1 FROM "space_membership" sm
    WHERE sm."spaceId"=s.id AND sm."userId"=v.id AND sm.status='active'))`;
  const discoverable = Prisma.sql`EXISTS(SELECT 1 FROM "conversation" c WHERE c."spaceId"=s.id AND c.type='channel' AND c."isPublic")`;
  return db.$queryRaw<
    SpaceRow[]
  >`SELECT s.id,s.name,s.description,s."ownerId",s."createdAt",
    EXISTS(SELECT 1 FROM "space_artwork" a WHERE a."spaceId"=s.id AND a.kind='avatar') AS "hasAvatar",
    ${discoverable} AS "hasPublicChannel",
    ${ownOrJoined} AS joined ${sources(me)} WHERE ${eligible}
    ${input?.discoverableOnly ? Prisma.sql`AND ${discoverable} AND NOT ${ownOrJoined}` : Prisma.empty}
    ${input?.yours ? Prisma.sql`AND ${ownOrJoined}` : Prisma.empty}
    ${
      tokens.length
        ? Prisma.sql`AND ${Prisma.join(
            tokens.map(
              (token) =>
                Prisma.sql`strpos(regexp_replace(lower(normalize(translate(concat_ws(' ',s.name,s.description,o.name,o.username),'Łł','Ll'),NFD)),'[̀-ͯ]','','g'),lower(${token
                  .replace(/[Łł]/gu, "l")
                  .normalize("NFD")
                  .replace(/[\u0300-\u036f]/gu, "")}::text))>0`,
            ),
            " AND ",
          )}`
        : Prisma.empty
    }
    ${input?.cursor ? Prisma.sql`AND (s."createdAt",s.id)<(${new Date(input.cursor.at)}::timestamp,${input.cursor.id}::text)` : Prisma.empty}
    ORDER BY s."createdAt" DESC,s.id DESC LIMIT 51`;
}

export async function scope(db: Reader, me: string, id: string) {
  const rows = await db.$queryRaw<
    { role: "owner" | "moderator" | "member" | null }[]
  >`
    SELECT CASE WHEN s."ownerId"=v.id THEN 'owner' ELSE
      (SELECT sm.role FROM "space_membership" sm WHERE sm."spaceId"=s.id AND sm."userId"=v.id AND sm.status='active') END AS role
      ${sources(me)} WHERE s.id=${id} AND ${eligible}`;
  if (!rows[0]) throw new TRPCError({ code: "NOT_FOUND" });
  return rows[0].role;
}

// All owner/member changes lock the same Space row so a role downgrade or
// removal cannot race a later moderator edit. No conversation ACL is touched.
export async function lockManagedSpace(
  tx: Reader,
  id: string,
  me: string,
  allowModerator = false,
) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT s.id FROM "space" s WHERE s.id=${id} AND (s."ownerId"=${me}
    ${allowModerator ? Prisma.sql`OR EXISTS (SELECT 1 FROM "space_membership" m WHERE m."spaceId"=s.id AND m."userId"=${me} AND m.status='active' AND m.role='moderator')` : Prisma.empty}) FOR UPDATE OF s`;
  if (!rows.length) throw new TRPCError({ code: "FORBIDDEN" });
}

export async function issueSpaceInvitation(
  tx: Tx,
  me: string,
  id: string,
  username: string,
) {
  await lockManagedSpace(tx, id, me);
  if ((await scope(tx, me, id)) !== "owner")
    throw new TRPCError({ code: "FORBIDDEN" });
  // Consistent ordering also serializes a recipient's inbox cap across different owners.
  await tx.$queryRaw`SELECT id FROM "user" WHERE id=${me} OR username=${username} ORDER BY id FOR NO KEY UPDATE`;
  await tx.$executeRaw`INSERT INTO "space_membership" ("spaceId","userId",status,role,"createdAt","updatedAt","expiresAt")
    SELECT s.id,v.id,'pending','member',${utc},${utc},${utc}+INTERVAL '7 days'
    FROM "space" s JOIN "user" o ON o.id=s."ownerId" JOIN "user" v ON v.username=${username}
    WHERE s.id=${id} AND o.id=${me} AND v.id<>o.id AND ${eligible} AND ${accepts}
      AND (SELECT count(*) FROM "space_membership" p WHERE p."userId"=v.id AND p.status='pending' AND p."expiresAt"> ${utc})<20
      AND (SELECT count(*) FROM "space_membership" p JOIN "space" ps ON ps.id=p."spaceId" WHERE ps."ownerId"=o.id
        AND p."createdAt"> ${utc}-INTERVAL '24 hours')<20
    ON CONFLICT ("spaceId","userId") DO UPDATE SET status='pending',role='member',
      "createdAt"=excluded."createdAt","updatedAt"=excluded."updatedAt","expiresAt"=excluded."expiresAt"
    WHERE "space_membership".status<>'active' AND "space_membership"."updatedAt"< ${utc}-INTERVAL '30 days'`;
  // Unknown, blocked, opted out, duplicate and budget-full look identical.
  return { ok: true };
}

export async function readSpaceInvitations(db: Reader, me: string) {
  return db.$queryRaw<{ id: string; name: string; ownerName: string }[]>`
    SELECT s.id,s.name,o.name AS "ownerName" ${sources(me)} JOIN "space_membership" sm ON sm."spaceId"=s.id AND sm."userId"=v.id
    WHERE sm.status='pending' AND sm."expiresAt"> ${utc} AND ${eligible} AND ${accepts}
    ORDER BY sm."createdAt" DESC, s.id LIMIT 20`;
}

export async function respondSpace(
  tx: Tx,
  me: string,
  id: string,
  action: "accept" | "decline" | "leave",
) {
  // Unknown IDs and unrelated users should not acquire a lock on another
  // Space. Serialize against removal/role edits only for an existing request.
  const relevant = await tx.$queryRaw<
    { id: string }[]
  >`SELECT s.id FROM "space" s WHERE s.id=${id} AND EXISTS (
    SELECT 1 FROM "space_membership" m WHERE m."spaceId"=s.id AND m."userId"=${me} AND m.status=${action === "leave" ? "active" : "pending"}
  ) FOR UPDATE OF s`;
  if (!relevant.length) {
    if (action === "accept") throw new TRPCError({ code: "NOT_FOUND" });
    return { ok: true };
  }
  if (action !== "accept") {
    await tx.$executeRaw`UPDATE "space_membership" SET status='closed',role='member',"updatedAt"=${utc}
      WHERE "spaceId"=${id} AND "userId"=${me} AND status=${action === "leave" ? "active" : "pending"}`;
    return { ok: true };
  }
  await tx.$queryRaw`SELECT id FROM "user" WHERE id=${me} FOR NO KEY UPDATE`;
  const changed =
    await tx.$executeRaw`UPDATE "space_membership" sm SET status='active',role='member',"updatedAt"=${utc}
    ${sources(me)} WHERE s.id=${id} AND sm."spaceId"=s.id AND sm."userId"=v.id AND sm.status='pending'
      AND sm."expiresAt"> ${utc} AND ${eligible} AND ${accepts}`;
  if (!changed) throw new TRPCError({ code: "NOT_FOUND" });
  return { ok: true };
}

export async function activeRoster(
  db: Reader,
  ownerId: string,
  id: string,
  after?: string,
) {
  const rows = await db.$queryRaw<
    { userId: string; role: string; name: string; username: string | null }[]
  >`
    SELECT m."userId",m.role,v.name,v.username FROM "space_membership" m
    JOIN "space" s ON s.id=m."spaceId" JOIN "user" o ON o.id=s."ownerId" JOIN "user" v ON v.id=m."userId"
    WHERE s.id=${id} AND o.id=${ownerId} AND m.status='active' AND ${eligible}
      AND NOT EXISTS (SELECT 1 FROM "muted_user" mu WHERE mu."muterId"=o.id AND mu."mutedId"=v.id)
      ${after ? Prisma.sql`AND m."userId"> ${after}` : Prisma.empty} ORDER BY m."userId" LIMIT 31`;
  return {
    members: rows.slice(0, 30).map(({ userId, role, name, username }) => ({
      userId,
      role,
      user: { name, username },
    })),
    next: rows.length > 30 ? rows[29]!.userId : null,
  };
}
