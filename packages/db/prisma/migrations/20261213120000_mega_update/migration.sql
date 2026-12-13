-- Mega update 2026-12-13: bookmarks, notifications, post editing/pinning.
ALTER TABLE "post" ADD COLUMN "editedAt" TIMESTAMP(3);
ALTER TABLE "post" ADD COLUMN "pinnedAt" TIMESTAMP(3);

CREATE TABLE "bookmark" (
    "userId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "bookmark_pkey" PRIMARY KEY ("userId", "postId")
);
CREATE INDEX "bookmark_postId_idx" ON "bookmark"("postId");
CREATE INDEX "bookmark_userId_createdAt_idx" ON "bookmark"("userId", "createdAt");
ALTER TABLE "bookmark" ADD CONSTRAINT "bookmark_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bookmark" ADD CONSTRAINT "bookmark_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TYPE "NotificationType" AS ENUM ('LIKE', 'REPLY', 'FOLLOW', 'MENTION');

CREATE TABLE "notification" (
    "id" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "postId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notification_recipientId_createdAt_idx" ON "notification"("recipientId", "createdAt");
CREATE INDEX "notification_recipientId_readAt_idx" ON "notification"("recipientId", "readAt");
CREATE INDEX "notification_actorId_idx" ON "notification"("actorId");
CREATE INDEX "notification_postId_idx" ON "notification"("postId");
ALTER TABLE "notification" ADD CONSTRAINT "notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification" ADD CONSTRAINT "notification_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification" ADD CONSTRAINT "notification_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
