-- Social layer (Etap 3, 2026-12-15): friends, Stories 2.0, Profile 3.0,
-- publishing editor metadata. See docs/social.md.
-- Additive only: new tables. Ids pointing at "user"/"post"/"story" are
-- plain TEXT without foreign keys (same convention as admin.prisma side
-- tables), so no existing table is altered.
-- NOT applied to any live database by the author; run db:generate +
-- migrate deploy (or db:push) before deploying code that reads these.
-- Until then the feed treats every post as public (no meta table) and the
-- social router procedures fail; nothing else breaks.

CREATE TABLE "friendship" (
    "id" TEXT NOT NULL,
    "userAId" TEXT NOT NULL,
    "userBId" TEXT NOT NULL,
    "requestedById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "closeByA" BOOLEAN NOT NULL DEFAULT false,
    "closeByB" BOOLEAN NOT NULL DEFAULT false,
    "since" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "friendship_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "friendship_userAId_userBId_key" ON "friendship"("userAId", "userBId");
CREATE INDEX "friendship_userAId_status_idx" ON "friendship"("userAId", "status");
CREATE INDEX "friendship_userBId_status_idx" ON "friendship"("userBId", "status");

CREATE TABLE "friend_list" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "friend_list_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "friend_list_ownerId_createdAt_idx" ON "friend_list"("ownerId", "createdAt");

CREATE TABLE "friend_list_member" (
    "listId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "friend_list_member_pkey" PRIMARY KEY ("listId", "userId")
);
CREATE INDEX "friend_list_member_userId_idx" ON "friend_list_member"("userId");
ALTER TABLE "friend_list_member" ADD CONSTRAINT "friend_list_member_listId_fkey"
    FOREIGN KEY ("listId") REFERENCES "friend_list"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "social_prefs" (
    "userId" TEXT NOT NULL,
    "birthdayReminders" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "social_prefs_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "post_meta_social" (
    "postId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'public',
    "friendsListId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'post',
    "threadId" TEXT,
    "threadPosition" INTEGER,
    "threadTotal" INTEGER,
    "title" TEXT,
    "gallery" JSONB,
    "spoiler" BOOLEAN NOT NULL DEFAULT false,
    "contentWarning" TEXT,
    "replyPolicy" TEXT NOT NULL DEFAULT 'everyone',
    "quotePolicy" TEXT NOT NULL DEFAULT 'everyone',
    "discussionClosed" BOOLEAN NOT NULL DEFAULT false,
    "bestReplyId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "post_meta_social_pkey" PRIMARY KEY ("postId")
);
CREATE INDEX "post_meta_social_authorId_createdAt_idx" ON "post_meta_social"("authorId", "createdAt");
CREATE INDEX "post_meta_social_threadId_threadPosition_idx" ON "post_meta_social"("threadId", "threadPosition");
CREATE INDEX "post_meta_social_friendsListId_idx" ON "post_meta_social"("friendsListId");

CREATE TABLE "story_meta" (
    "storyId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'everyone',
    "customAudience" JSONB,
    "highlightId" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "coAuthors" JSONB,
    "elements" JSONB,
    "mediaType" TEXT NOT NULL DEFAULT 'text',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "story_meta_pkey" PRIMARY KEY ("storyId")
);
CREATE INDEX "story_meta_authorId_archived_createdAt_idx" ON "story_meta"("authorId", "archived", "createdAt");
CREATE INDEX "story_meta_highlightId_idx" ON "story_meta"("highlightId");

CREATE TABLE "story_highlight" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "coverUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "story_highlight_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "story_highlight_ownerId_createdAt_idx" ON "story_highlight"("ownerId", "createdAt");

CREATE TABLE "story_interaction" (
    "id" TEXT NOT NULL,
    "storyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "elementId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "story_interaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "story_interaction_storyId_userId_elementId_kind_key" ON "story_interaction"("storyId", "userId", "elementId", "kind");
CREATE INDEX "story_interaction_storyId_kind_idx" ON "story_interaction"("storyId", "kind");
CREATE INDEX "story_interaction_userId_createdAt_idx" ON "story_interaction"("userId", "createdAt");

CREATE TABLE "profile_meta" (
    "userId" TEXT NOT NULL,
    "layout" TEXT NOT NULL DEFAULT 'classic',
    "aboutMe" TEXT,
    "favoriteMusic" TEXT,
    "featuredMedia" JSONB,
    "colorTheme" TEXT,
    "pronouns" TEXT,
    "interestsSection" BOOLEAN NOT NULL DEFAULT true,
    "guestbookEnabled" BOOLEAN NOT NULL DEFAULT true,
    "domain" TEXT,
    "domainToken" TEXT,
    "domainVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "profile_meta_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "guestbook_entry" (
    "id" TEXT NOT NULL,
    "profileUserId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'visible',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "guestbook_entry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "guestbook_entry_profileUserId_status_createdAt_idx" ON "guestbook_entry"("profileUserId", "status", "createdAt");
CREATE INDEX "guestbook_entry_authorId_createdAt_idx" ON "guestbook_entry"("authorId", "createdAt");
