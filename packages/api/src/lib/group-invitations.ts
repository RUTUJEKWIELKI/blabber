import type { Database } from "@blabber/db";
import { Prisma } from "@blabber/db/sql";
import type { ChatTransport } from "./native-private-chat";

type Query = Pick<Database, "$queryRaw" | "$executeRaw">;
type Candidate = { id: string; name: string | null; type: "group" | "channel"; inviterName: string; inviterUsername: string | null; expiresAt: Date; transport: ChatTransport; nativePolicyConverted: boolean };
const utcNow = Prisma.sql`(statement_timestamp() AT TIME ZONE 'UTC')`;

// Used at issuance, inbox read, and again in the membership INSERT itself.
// b is a bounded set of (conversationId, inviterId, recipientId) tuples.
const eligibleJoins = Prisma.sql`
  JOIN "conversation" c ON c.id=b."conversationId" AND c.type IN ('group','channel')
  JOIN "user" i ON i.id=b."inviterId"
  JOIN "user" r ON r.id=b."recipientId" AND r.id<>i.id
  JOIN "conversation_participant" m ON m."conversationId"=c.id
    AND m."userId"=i.id AND m.status='active' AND m.role IN ('owner','admin','moderator')
`;
const eligible = Prisma.sql`
  (r."chatWhoCanInvite"='everyone' OR (r."chatWhoCanInvite"='mutuals'
     AND EXISTS (SELECT 1 FROM "follow" f WHERE f."followerId"=r.id AND f."followingId"=i.id)
     AND EXISTS (SELECT 1 FROM "follow" f WHERE f."followerId"=i.id AND f."followingId"=r.id)))
  AND (i."suspendedUntil" IS NULL OR i."suspendedUntil" <= ${utcNow})
  AND (r."suspendedUntil" IS NULL OR r."suspendedUntil" <= ${utcNow})
  AND NOT EXISTS (SELECT 1 FROM "account_state" s WHERE s."userId" IN (i.id,r.id) AND s."deactivatedAt" IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId" IN (i.id,r.id) AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "project" p WHERE p."conversationId"=c.id)
  AND NOT EXISTS (SELECT 1 FROM "conversation_participant" prior WHERE prior."conversationId"=c.id AND prior."userId"=r.id)
  AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT x."blockedId" AS peer FROM "blocked_user" x WHERE x."blockerId"=r.id
      UNION ALL SELECT x."blockerId" FROM "blocked_user" x WHERE x."blockedId"=r.id
    ) blocks
    WHERE blocks.peer=c."createdById" OR EXISTS (
      SELECT 1 FROM "conversation_participant" peer
      WHERE peer."conversationId"=c.id AND peer."userId"=blocks.peer AND peer.status='active'
    )
  )
`;

export async function queueGroupInvitations(tx: Query, conversationId: string, inviterId: string, recipientIds: string[], wide16 = false) {
  const ids = [...new Set(recipientIds)].filter(id => id !== inviterId).sort().slice(0, 100);
  if (!ids.length) return;
  // Serialize sender budget, recipient capacity, and preference changes. Stable
  // ordering avoids inverse lock order; NO KEY UPDATE coexists with FK checks.
  await tx.$queryRaw`SELECT id FROM "user" WHERE id IN (${Prisma.join([...ids, inviterId])}) ORDER BY id FOR NO KEY UPDATE`;
  // Reserve native-required group seats under its parent row after the
  // established recipient locks. This retains ordinary privacy opt-out lock
  // ordering; the existing membership/fence triggers remain authoritative.
  await tx.$queryRaw`SELECT c.id FROM "conversation" c WHERE c.id=${conversationId} AND (
    EXISTS (SELECT 1 FROM "native_mls_required" r WHERE r."conversationId"=c.id) OR
    EXISTS (SELECT 1 FROM "native_mls_existing_required" r WHERE r."conversationId"=c.id)) FOR UPDATE OF c`;
  await tx.$executeRaw`
    WITH b AS (
      SELECT ${conversationId}::text AS "conversationId", ${inviterId}::text AS "inviterId", id AS "recipientId"
      FROM "user" WHERE id IN (${Prisma.join(ids)})
    )
    INSERT INTO "conversation_join_request" AS req
      (id,"conversationId","inviterId","recipientId",status,"createdAt","updatedAt","expiresAt")
    SELECT gen_random_uuid()::text,c.id,i.id,r.id,'pending',${utcNow},${utcNow},${utcNow}+INTERVAL '7 days'
    FROM b ${eligibleJoins}
    WHERE ${eligible}
      AND (NOT incommon_native_existing_frozen(c.id) OR EXISTS (SELECT 1 FROM "native_mls_existing_required" n WHERE n."conversationId"=c.id))
      AND NOT EXISTS (SELECT 1 FROM "conversation_join_request" old WHERE old."conversationId"=c.id AND old."recipientId"=r.id
        AND (old."updatedAt" >= ${utcNow}-INTERVAL '30 days' OR old."expiresAt" > ${utcNow}))
      AND (SELECT count(*) FROM "conversation_join_request" inbox WHERE inbox."recipientId"=r.id
        AND inbox.status='pending' AND inbox."expiresAt" > ${utcNow}) < 20
    ORDER BY r.id
    LIMIT LEAST(
      (SELECT greatest(0,20-count(*)) FROM "conversation_join_request"
        WHERE "inviterId"=${inviterId} AND "createdAt" > ${utcNow}-INTERVAL '24 hours'),
      COALESCE((SELECT greatest(0,(CASE WHEN ${wide16} THEN incommon_native_v3_owner_limit(r."conversationId") ELSE 4 END)-
        (SELECT count(*) FROM "conversation_participant" p WHERE p."conversationId"=r."conversationId" AND p.status='active')-
        (SELECT count(*) FROM "conversation_join_request" q WHERE q."conversationId"=r."conversationId" AND q.status='pending' AND q."expiresAt">${utcNow}))
        FROM (SELECT "conversationId" FROM "native_mls_required" UNION ALL SELECT "conversationId" FROM "native_mls_existing_required") r
        WHERE r."conversationId"=${conversationId}),100)
    )
    ON CONFLICT ("conversationId","recipientId") DO UPDATE SET
      id=EXCLUDED.id,"inviterId"=EXCLUDED."inviterId",status='pending',"createdAt"=EXCLUDED."createdAt",
      "updatedAt"=EXCLUDED."updatedAt","expiresAt"=EXCLUDED."expiresAt"
    WHERE req."updatedAt" < ${utcNow}-INTERVAL '30 days' AND req."expiresAt" <= ${utcNow}
  `;
}

export async function listGroupInvitations(db: Query, recipientId: string) {
  const rows = await db.$queryRaw<Candidate[]>`
    SELECT b.id,c.name,c.type,i.name AS "inviterName",i.username AS "inviterUsername",b."expiresAt",
      CASE
        WHEN incommon_native_existing_frozen(c.id) THEN 'native-policy-required'
        WHEN EXISTS (SELECT 1 FROM "native_mls_required" r WHERE r."conversationId"=c.id) THEN 'native-required'
        WHEN EXISTS (SELECT 1 FROM "native_mls_cutover" n WHERE n."conversationId"=c.id) THEN 'native'
        WHEN c."plaintextWritesClosed" THEN 'matrix' ELSE 'legacy'
      END AS transport,
      EXISTS (SELECT 1 FROM "native_mls_existing_required" n WHERE n."conversationId"=c.id) AS "nativePolicyConverted"
    FROM "conversation_join_request" b ${eligibleJoins}
    WHERE b."recipientId"=${recipientId} AND b.status='pending' AND b."expiresAt" > ${utcNow} AND ${eligible}
    ORDER BY b."createdAt" DESC,b.id LIMIT 20
  `;
  return rows.map(row => ({ ...row, expiresAt: row.expiresAt.toISOString() }));
}

export async function respondToGroupInvitation(tx: Query, recipientId: string, id: string, action: "accept" | "decline", wide16 = false) {
  await tx.$queryRaw`SELECT id FROM "user" WHERE id=${recipientId} FOR NO KEY UPDATE`;
  // Every terminal case (decline, expired, unavailable, already consumed,
  // wrong recipient) has the same response and never grants membership.
  if (action === "decline") {
    await tx.$executeRaw`UPDATE "conversation_join_request" SET status='closed',"updatedAt"=${utcNow}
      WHERE id=${id} AND "recipientId"=${recipientId} AND status='pending'`;
    return { conversationId: null };
  }
  await tx.$queryRaw`
    SELECT c.id FROM "conversation" c JOIN "conversation_join_request" q ON q."conversationId"=c.id
    WHERE q.id=${id} AND q."recipientId"=${recipientId} AND q.status='pending'
      AND (EXISTS (SELECT 1 FROM "native_mls_required" n WHERE n."conversationId"=c.id)
        OR EXISTS (SELECT 1 FROM "native_mls_existing_required" n WHERE n."conversationId"=c.id))
    FOR UPDATE OF c
  `;
  const rows = await tx.$queryRaw<{ conversationId: string }[]>`
    WITH added AS (
      INSERT INTO "conversation_participant" ("conversationId","userId",role,status,"joinedAt")
      SELECT c.id,r.id,CASE WHEN c.type='channel' THEN 'subscriber' ELSE 'member' END,'active',${utcNow}
      FROM "conversation_join_request" b ${eligibleJoins}
      WHERE b.id=${id} AND b."recipientId"=${recipientId} AND b.status='pending'
        AND b."expiresAt" > ${utcNow} AND ${eligible}
        AND (NOT incommon_native_existing_frozen(c.id) OR EXISTS (SELECT 1 FROM "native_mls_existing_required" n WHERE n."conversationId"=c.id))
        AND ((NOT EXISTS (SELECT 1 FROM "native_mls_required" n WHERE n."conversationId"=c.id)
          AND NOT EXISTS (SELECT 1 FROM "native_mls_existing_required" n WHERE n."conversationId"=c.id))
          OR (SELECT count(*) FROM "conversation_participant" p WHERE p."conversationId"=c.id AND p.status='active') < CASE WHEN ${wide16} THEN incommon_native_v3_owner_limit(c.id) ELSE 4 END)
      ON CONFLICT ("conversationId","userId") DO NOTHING RETURNING "conversationId"
    ), consumed AS (
      UPDATE "conversation_join_request" q SET status='closed',"updatedAt"=${utcNow}
      WHERE q.id=${id} AND q."recipientId"=${recipientId} AND q.status='pending'
        AND (NOT incommon_native_existing_frozen(q."conversationId") OR EXISTS (SELECT 1 FROM "native_mls_existing_required" n WHERE n."conversationId"=q."conversationId"))
      RETURNING q."conversationId"
    )
    SELECT added."conversationId" FROM added JOIN consumed USING ("conversationId")
  `;
  return { conversationId: rows[0]?.conversationId ?? null };
}
