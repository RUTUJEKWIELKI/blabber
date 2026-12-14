-- Beta 4 performance indexes (2026-12-16). Additive only: no table or
-- column changes. NOT applied to any live database by the author; run
-- db:generate + migrate deploy (or db:push) before deploying.
--
-- Btree indexes below mirror the @@index entries added to
-- schema.prisma / auth.prisma in the same change, so Prisma sees no
-- drift for them. The pg_trgm GIN indexes at the end cannot be
-- expressed in the Prisma schema: `prisma migrate dev` may propose
-- dropping them as unmanaged — do not accept that; they back the
-- `contains ... mode: "insensitive"` search queries (post content,
-- user name/username, conversation name, message content). See
-- docs/performance.md.

-- Feed: top-level posts inside the scheduled window, newest first.
CREATE INDEX "post_parentId_scheduledAt_createdAt_idx" ON "post"("parentId", "scheduledAt", "createdAt");
-- Quote lookups (quotedPostId was unindexed; FK without index).
CREATE INDEX "post_quotedPostId_idx" ON "post"("quotedPostId");
-- Scheduled-post scans (worker / scheduledOnly list).
CREATE INDEX "post_scheduledAt_idx" ON "post"("scheduledAt");

-- Likers list ordered by time.
CREATE INDEX "like_postId_createdAt_idx" ON "like"("postId", "createdAt");
-- Bookmark collections ordered by time.
CREATE INDEX "bookmark_collectionId_createdAt_idx" ON "bookmark"("collectionId", "createdAt");
-- Notification list filtered by type.
CREATE INDEX "notification_recipientId_type_createdAt_idx" ON "notification"("recipientId", "type", "createdAt");
-- Profile reposts ordered by time.
CREATE INDEX "repost_userId_createdAt_idx" ON "repost"("userId", "createdAt");

-- Public channel catalog ordered by last activity.
CREATE INDEX "conversation_type_isPublic_lastMessageAt_idx" ON "conversation"("type", "isPublic", "lastMessageAt");

-- Unread counts / thread reads skipping deleted rows; disappearing
-- and scheduled message scans.
CREATE INDEX "message_conversationId_deletedAt_createdAt_idx" ON "message"("conversationId", "deletedAt", "createdAt");
CREATE INDEX "message_scheduledAt_idx" ON "message"("scheduledAt");
CREATE INDEX "message_expiresAt_idx" ON "message"("expiresAt");

-- Admin user lists / discovery ordering.
CREATE INDEX "user_createdAt_idx" ON "user"("createdAt");

-- Trigram search indexes (unmanaged by Prisma, see header).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "post_content_trgm_idx" ON "post" USING GIN ("content" gin_trgm_ops);
CREATE INDEX "user_name_trgm_idx" ON "user" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "user_username_trgm_idx" ON "user" USING GIN ("username" gin_trgm_ops);
CREATE INDEX "conversation_name_trgm_idx" ON "conversation" USING GIN ("name" gin_trgm_ops);
CREATE INDEX "message_content_trgm_idx" ON "message" USING GIN ("content" gin_trgm_ops);
