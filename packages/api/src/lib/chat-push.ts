import { violatesContentPolicy } from "@blabber/auth/content-policy";
import type { Database } from "@blabber/db";
import { Prisma } from "@blabber/db/sql";

/**
 * One database snapshot for both the live message and the eligible subset of
 * the original audience. Select the text once, only for the existing content
 * filter. Never return it to the caller, a retry, a log, or a device.
 */
export async function readChatPushRecipients(db: Pick<Database, "$queryRaw">, id: string, recipients: string[], now: Date) {
  if (!recipients.length) return [];
  const at = Prisma.sql`${now.toISOString()}::timestamptz AT TIME ZONE 'UTC'`;
  const available = (u: Prisma.Sql) => Prisma.sql`
    (${u}."suspendedUntil" IS NULL OR ${u}."suspendedUntil" <= (${at}))
    AND NOT EXISTS (SELECT 1 FROM "account_state" a WHERE a."userId"=${u}.id AND a."deactivatedAt" IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM "account_deletion" d WHERE d."userId"=${u}.id AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)`;
  const rows = await db.$queryRaw<{ content: string|null; name: string; viewers: string[] }[]>`
    SELECT m.content, sender.name, ARRAY(
      SELECT p."userId" FROM "conversation_participant" p JOIN "user" v ON v.id=p."userId"
      WHERE p."conversationId"=m."conversationId" AND p."userId" <> sender.id AND p."userId" = ANY(${recipients}::text[])
        AND (p.status='active' OR (c.type='dm' AND p.status='request'))
        AND (p."mutedUntil" IS NULL OR p."mutedUntil" <= (${at}))
        AND p."joinedAt" <= COALESCE(m."scheduledAt",m."createdAt")
        AND (p."lastReadAt" IS NULL OR p."lastReadAt" < COALESCE(m."scheduledAt",m."createdAt"))
        AND ${available(Prisma.sql`v`)}
        AND NOT EXISTS (SELECT 1 FROM "blocked_user" b WHERE (b."blockerId",b."blockedId") IN ((sender.id,v.id),(v.id,sender.id)))
        AND NOT EXISTS (SELECT 1 FROM "muted_user" mu WHERE mu."muterId"=v.id AND mu."mutedId"=sender.id)
    ) AS viewers
    FROM "message" m JOIN "conversation" c ON c.id=m."conversationId" JOIN "user" sender ON sender.id=m."senderId"
    JOIN "conversation_participant" writer ON writer."conversationId"=c.id AND writer."userId"=sender.id
    WHERE m.id=${id} AND NOT incommon_effective_plaintext_closed(c.id) AND NOT public.incommon_private_sending_required(c.id) AND m."deletedAt" IS NULL AND (m."expiresAt" IS NULL OR m."expiresAt" > (${at}))
      AND (m."scheduledAt" IS NULL OR m."scheduledAt" <= (${at}))
      AND writer.status='active' AND writer."joinedAt" <= COALESCE(m."scheduledAt",m."createdAt")
      AND ${available(Prisma.sql`sender`)}
  `;
  const row = rows[0];
  return !row || violatesContentPolicy(row.name, row.content) ? [] : row.viewers;
}
