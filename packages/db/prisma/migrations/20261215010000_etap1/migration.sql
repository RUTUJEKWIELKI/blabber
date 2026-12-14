-- Etap 1 — dokończenie czatu (2026-12-15): job queue, message meta
-- (idempotency + private attachments + scheduler claim), channel comments,
-- sticker packs, web push subscriptions, participant sync watermarks.
-- Additive only. Cross-model ids are plain TEXT (no FK) — see etap1.prisma.

CREATE TABLE "message_meta" (
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "clientMessageId" TEXT,
    "mediaKey" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "message_meta_pkey" PRIMARY KEY ("messageId")
);
CREATE UNIQUE INDEX "message_meta_conversationId_senderId_clientMessageId_key" ON "message_meta"("conversationId", "senderId", "clientMessageId");
CREATE INDEX "message_meta_conversationId_publishedAt_idx" ON "message_meta"("conversationId", "publishedAt");
CREATE INDEX "message_meta_mediaKey_idx" ON "message_meta"("mediaKey");

CREATE TABLE "job" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dedupeKey" TEXT,
    "lastError" TEXT,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "job_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "job_dedupeKey_key" ON "job"("dedupeKey");
CREATE INDEX "job_status_runAt_idx" ON "job"("status", "runAt");
CREATE INDEX "job_type_status_idx" ON "job"("type", "status");

CREATE TABLE "channel_comment" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "channel_comment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "channel_comment_messageId_createdAt_idx" ON "channel_comment"("messageId", "createdAt");
CREATE INDEX "channel_comment_conversationId_createdAt_idx" ON "channel_comment"("conversationId", "createdAt");
CREATE INDEX "channel_comment_authorId_createdAt_idx" ON "channel_comment"("authorId", "createdAt");

CREATE TABLE "sticker_pack" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "shareToken" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "sticker_pack_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sticker_pack_shareToken_key" ON "sticker_pack"("shareToken");
CREATE INDEX "sticker_pack_ownerId_createdAt_idx" ON "sticker_pack"("ownerId", "createdAt");

CREATE TABLE "sticker" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "imageUrl" TEXT NOT NULL,
    "imageKey" TEXT,
    "emoji" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sticker_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sticker_packId_position_idx" ON "sticker"("packId", "position");
CREATE INDEX "sticker_imageKey_idx" ON "sticker"("imageKey");
ALTER TABLE "sticker" ADD CONSTRAINT "sticker_packId_fkey" FOREIGN KEY ("packId") REFERENCES "sticker_pack"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sticker_pack_install" (
    "userId" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sticker_pack_install_pkey" PRIMARY KEY ("userId", "packId")
);
CREATE INDEX "sticker_pack_install_packId_idx" ON "sticker_pack_install"("packId");

CREATE TABLE "push_subscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "push_subscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "push_subscription_endpoint_key" ON "push_subscription"("endpoint");
CREATE INDEX "push_subscription_userId_idx" ON "push_subscription"("userId");

CREATE TABLE "participant_sync" (
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastDeliveredAt" TIMESTAMP(3),
    "lastReadAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "participant_sync_pkey" PRIMARY KEY ("conversationId", "userId")
);
CREATE INDEX "participant_sync_userId_idx" ON "participant_sync"("userId");
