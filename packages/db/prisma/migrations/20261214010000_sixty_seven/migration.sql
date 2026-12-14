-- 67 things 2026-12-14: quotes, reposts, polls, scheduling, safety, private accounts, collections.
ALTER TABLE "user" ADD COLUMN "isPrivate" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user" ADD COLUMN "bannerStyle" TEXT;
ALTER TABLE "user" ADD COLUMN "statusText" TEXT;
ALTER TABLE "user" ADD COLUMN "profileLinks" JSONB;
ALTER TABLE "user" ADD COLUMN "birthdayDay" INTEGER;
ALTER TABLE "user" ADD COLUMN "birthdayMonth" INTEGER;
ALTER TABLE "user" ADD COLUMN "showBirthday" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user" ADD COLUMN "mutedWords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "post" ADD COLUMN "quotedPostId" TEXT;
ALTER TABLE "post" ADD COLUMN "imageUrl" TEXT;
ALTER TABLE "post" ADD COLUMN "imageAlt" TEXT;
ALTER TABLE "post" ADD COLUMN "linkUrl" TEXT;
ALTER TABLE "post" ADD COLUMN "linkTitle" TEXT;
ALTER TABLE "post" ADD COLUMN "linkDescription" TEXT;
ALTER TABLE "post" ADD COLUMN "linkImage" TEXT;
ALTER TABLE "post" ADD COLUMN "scheduledAt" TIMESTAMP(3);
ALTER TABLE "post" ADD COLUMN "pollEndsAt" TIMESTAMP(3);
ALTER TABLE "post" ADD COLUMN "viewCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post" ADD CONSTRAINT "post_quotedPostId_fkey" FOREIGN KEY ("quotedPostId") REFERENCES "post"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TYPE "NotificationType" ADD VALUE 'QUOTE';
ALTER TYPE "NotificationType" ADD VALUE 'REPOST';
ALTER TYPE "NotificationType" ADD VALUE 'FOLLOW_REQUEST';
ALTER TYPE "NotificationType" ADD VALUE 'FOLLOW_ACCEPTED';

CREATE TABLE "bookmark_collection" ("id" TEXT NOT NULL, "userId" TEXT NOT NULL, "name" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "bookmark_collection_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "bookmark_collection_userId_name_key" ON "bookmark_collection"("userId", "name");
ALTER TABLE "bookmark_collection" ADD CONSTRAINT "bookmark_collection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bookmark" ADD COLUMN "collectionId" TEXT;
ALTER TABLE "bookmark" ADD COLUMN "note" TEXT;
ALTER TABLE "bookmark" ADD CONSTRAINT "bookmark_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "bookmark_collection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "repost" ("userId" TEXT NOT NULL, "postId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "repost_pkey" PRIMARY KEY ("userId", "postId"));
CREATE INDEX "repost_postId_idx" ON "repost"("postId");
ALTER TABLE "repost" ADD CONSTRAINT "repost_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "repost" ADD CONSTRAINT "repost_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "poll_option" ("id" TEXT NOT NULL, "postId" TEXT NOT NULL, "label" TEXT NOT NULL, "position" INTEGER NOT NULL, CONSTRAINT "poll_option_pkey" PRIMARY KEY ("id"));
CREATE INDEX "poll_option_postId_position_idx" ON "poll_option"("postId", "position");
ALTER TABLE "poll_option" ADD CONSTRAINT "poll_option_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "poll_vote" ("userId" TEXT NOT NULL, "postId" TEXT NOT NULL, "optionId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "poll_vote_pkey" PRIMARY KEY ("userId", "postId"));
CREATE INDEX "poll_vote_optionId_idx" ON "poll_vote"("optionId");
ALTER TABLE "poll_vote" ADD CONSTRAINT "poll_vote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "poll_vote" ADD CONSTRAINT "poll_vote_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "poll_vote" ADD CONSTRAINT "poll_vote_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "poll_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "post_edit_history" ("id" TEXT NOT NULL, "postId" TEXT NOT NULL, "content" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "post_edit_history_pkey" PRIMARY KEY ("id"));
CREATE INDEX "post_edit_history_postId_createdAt_idx" ON "post_edit_history"("postId", "createdAt");
ALTER TABLE "post_edit_history" ADD CONSTRAINT "post_edit_history_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "hidden_post" ("userId" TEXT NOT NULL, "postId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "hidden_post_pkey" PRIMARY KEY ("userId", "postId"));
ALTER TABLE "hidden_post" ADD CONSTRAINT "hidden_post_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hidden_post" ADD CONSTRAINT "hidden_post_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "muted_user" ("muterId" TEXT NOT NULL, "mutedId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "muted_user_pkey" PRIMARY KEY ("muterId", "mutedId"));
ALTER TABLE "muted_user" ADD CONSTRAINT "muted_user_muterId_fkey" FOREIGN KEY ("muterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "muted_user" ADD CONSTRAINT "muted_user_mutedId_fkey" FOREIGN KEY ("mutedId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "blocked_user" ("blockerId" TEXT NOT NULL, "blockedId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "blocked_user_pkey" PRIMARY KEY ("blockerId", "blockedId"));
CREATE INDEX "blocked_user_blockedId_idx" ON "blocked_user"("blockedId");
ALTER TABLE "blocked_user" ADD CONSTRAINT "blocked_user_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "blocked_user" ADD CONSTRAINT "blocked_user_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "report" ("id" TEXT NOT NULL, "reporterId" TEXT NOT NULL, "postId" TEXT NOT NULL, "reason" TEXT NOT NULL, "details" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "report_pkey" PRIMARY KEY ("id"));
CREATE UNIQUE INDEX "report_reporterId_postId_key" ON "report"("reporterId", "postId");
CREATE INDEX "report_postId_createdAt_idx" ON "report"("postId", "createdAt");
ALTER TABLE "report" ADD CONSTRAINT "report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report" ADD CONSTRAINT "report_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "follow_request" ("requesterId" TEXT NOT NULL, "targetId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "follow_request_pkey" PRIMARY KEY ("requesterId", "targetId"));
CREATE INDEX "follow_request_targetId_createdAt_idx" ON "follow_request"("targetId", "createdAt");
ALTER TABLE "follow_request" ADD CONSTRAINT "follow_request_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "follow_request" ADD CONSTRAINT "follow_request_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "followed_hashtag" ("userId" TEXT NOT NULL, "tag" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "followed_hashtag_pkey" PRIMARY KEY ("userId", "tag"));
CREATE INDEX "followed_hashtag_tag_idx" ON "followed_hashtag"("tag");
ALTER TABLE "followed_hashtag" ADD CONSTRAINT "followed_hashtag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
