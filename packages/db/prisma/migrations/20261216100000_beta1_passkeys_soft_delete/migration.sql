-- Beta 1 (2026-12-16): passkeys (@better-auth/passkey), post soft-delete
-- (trash + 30-day purge), moderation/review relations so hidden posts can
-- be filtered in SQL everywhere, story countdown notification marker.
-- Additive only, except orphan cleanup before the two new foreign keys
-- (post_moderation / report_review rows whose post/report was hard-deleted
-- before this migration; those rows moderate nothing any more).
-- NOT applied to any live database by the author; run db:generate +
-- migrate deploy (or db:push) before deploying.

-- Passkey table (shape dictated by the @better-auth/passkey plugin).
CREATE TABLE "passkey" (
    "id" TEXT NOT NULL,
    "name" TEXT,
    "publicKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialID" TEXT NOT NULL,
    "counter" INTEGER NOT NULL,
    "deviceType" TEXT NOT NULL,
    "backedUp" BOOLEAN NOT NULL,
    "transports" TEXT,
    "createdAt" TIMESTAMP(3),
    "aaguid" TEXT,
    CONSTRAINT "passkey_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "passkey_userId_idx" ON "passkey"("userId");
CREATE INDEX "passkey_credentialID_idx" ON "passkey"("credentialID");
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Soft delete: deletedAt set = in the author's trash, invisible everywhere
-- else; the worker hard-deletes after 30 days.
ALTER TABLE "post" ADD COLUMN "deletedAt" TIMESTAMP(3);
CREATE INDEX "post_deletedAt_idx" ON "post"("deletedAt");

-- Story countdown "remind" subscribers: notified once by the worker.
ALTER TABLE "story_interaction" ADD COLUMN "notifiedAt" TIMESTAMP(3);
CREATE INDEX "story_interaction_kind_notifiedAt_idx" ON "story_interaction"("kind", "notifiedAt");

-- Relations for SQL-side filtering (moderation: { is: null } /
-- review: { is: null }). Orphans first, then the foreign keys.
DELETE FROM "post_moderation" WHERE "postId" NOT IN (SELECT "id" FROM "post");
ALTER TABLE "post_moderation" ADD CONSTRAINT "post_moderation_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DELETE FROM "report_review" WHERE "reportId" NOT IN (SELECT "id" FROM "report");
ALTER TABLE "report_review" ADD CONSTRAINT "report_review_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "report"("id") ON DELETE CASCADE ON UPDATE CASCADE;
