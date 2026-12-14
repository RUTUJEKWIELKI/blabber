-- Chat backend 2026-12-14: conversations, messages, calls, live rooms,
-- stories, notes, events, interests, custom feeds, boards, spaces.
-- Additive only. String enums validated in the API layer (zod).

ALTER TABLE "user" ADD COLUMN "region" TEXT;
ALTER TABLE "user" ADD COLUMN "musicStatus" TEXT;
ALTER TABLE "user" ADD COLUMN "chatWhoCanMessage" TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE "user" ADD COLUMN "chatWhoCanCall" TEXT NOT NULL DEFAULT 'everyone';
ALTER TABLE "user" ADD COLUMN "chatReadReceipts" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "user" ADD COLUMN "chatShowActivity" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "bookmark" ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "bookmark_collection" ADD COLUMN "shareToken" TEXT;
CREATE UNIQUE INDEX "bookmark_collection_shareToken_key" ON "bookmark_collection"("shareToken");

CREATE TABLE "space" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "ownerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "space_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "space_ownerId_idx" ON "space"("ownerId");
ALTER TABLE "space" ADD CONSTRAINT "space_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "conversation" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT,
    "description" TEXT,
    "imageUrl" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "inviteToken" TEXT,
    "announcement" TEXT,
    "disappearingSeconds" INTEGER,
    "spaceId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastMessageAt" TIMESTAMP(3),
    CONSTRAINT "conversation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "conversation_inviteToken_key" ON "conversation"("inviteToken");
CREATE INDEX "conversation_type_isPublic_idx" ON "conversation"("type", "isPublic");
CREATE INDEX "conversation_spaceId_idx" ON "conversation"("spaceId");
CREATE INDEX "conversation_createdById_createdAt_idx" ON "conversation"("createdById", "createdAt");
CREATE INDEX "conversation_lastMessageAt_idx" ON "conversation"("lastMessageAt");
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "space"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "conversation_participant" (
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "status" TEXT NOT NULL DEFAULT 'active',
    "nickname" TEXT,
    "folder" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "mutedUntil" TIMESTAMP(3),
    "wallpaper" TEXT,
    "color" TEXT,
    "lastReadAt" TIMESTAMP(3),
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    CONSTRAINT "conversation_participant_pkey" PRIMARY KEY ("conversationId", "userId")
);
CREATE INDEX "conversation_participant_userId_status_idx" ON "conversation_participant"("userId", "status");
CREATE INDEX "conversation_participant_conversationId_status_idx" ON "conversation_participant"("conversationId", "status");
ALTER TABLE "conversation_participant" ADD CONSTRAINT "conversation_participant_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_participant" ADD CONSTRAINT "conversation_participant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "content" TEXT,
    "mediaUrl" TEXT,
    "mediaType" TEXT,
    "mediaName" TEXT,
    "replyToId" TEXT,
    "forwardedFromId" TEXT,
    "poll" JSONB,
    "pollVotes" JSONB,
    "sticker" TEXT,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "pinnedAt" TIMESTAMP(3),
    "scheduledAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "message_conversationId_createdAt_idx" ON "message"("conversationId", "createdAt");
CREATE INDEX "message_senderId_createdAt_idx" ON "message"("senderId", "createdAt");
CREATE INDEX "message_replyToId_idx" ON "message"("replyToId");
ALTER TABLE "message" ADD CONSTRAINT "message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "message" ADD CONSTRAINT "message_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "message" ADD CONSTRAINT "message_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "message" ADD CONSTRAINT "message_forwardedFromId_fkey" FOREIGN KEY ("forwardedFromId") REFERENCES "message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "message_reaction" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "message_reaction_pkey" PRIMARY KEY ("messageId", "userId", "emoji")
);
CREATE INDEX "message_reaction_messageId_idx" ON "message_reaction"("messageId");
ALTER TABLE "message_reaction" ADD CONSTRAINT "message_reaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "message_reaction" ADD CONSTRAINT "message_reaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "favorite_message" (
    "userId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "favorite_message_pkey" PRIMARY KEY ("userId", "messageId")
);
CREATE INDEX "favorite_message_userId_createdAt_idx" ON "favorite_message"("userId", "createdAt");
ALTER TABLE "favorite_message" ADD CONSTRAINT "favorite_message_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "favorite_message" ADD CONSTRAINT "favorite_message_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "call_log" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT,
    "callerId" TEXT NOT NULL,
    "calleeId" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ringing',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    CONSTRAINT "call_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "call_log_conversationId_startedAt_idx" ON "call_log"("conversationId", "startedAt");
CREATE INDEX "call_log_callerId_startedAt_idx" ON "call_log"("callerId", "startedAt");
CREATE INDEX "call_log_calleeId_startedAt_idx" ON "call_log"("calleeId", "startedAt");
ALTER TABLE "call_log" ADD CONSTRAINT "call_log_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "call_log" ADD CONSTRAINT "call_log_callerId_fkey" FOREIGN KEY ("callerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "call_log" ADD CONSTRAINT "call_log_calleeId_fkey" FOREIGN KEY ("calleeId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "call_signal" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "call_signal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "call_signal_callId_createdAt_idx" ON "call_signal"("callId", "createdAt");
ALTER TABLE "call_signal" ADD CONSTRAINT "call_signal_callId_fkey" FOREIGN KEY ("callId") REFERENCES "call_log"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "call_signal" ADD CONSTRAINT "call_signal_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "live_room" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "scheduledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "live_room_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "live_room_hostId_idx" ON "live_room"("hostId");
CREATE INDEX "live_room_isPublic_endedAt_scheduledAt_idx" ON "live_room"("isPublic", "endedAt", "scheduledAt");
ALTER TABLE "live_room" ADD CONSTRAINT "live_room_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "live_room_participant" (
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'listener',
    "handRaised" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    CONSTRAINT "live_room_participant_pkey" PRIMARY KEY ("roomId", "userId")
);
CREATE INDEX "live_room_participant_userId_idx" ON "live_room_participant"("userId");
ALTER TABLE "live_room_participant" ADD CONSTRAINT "live_room_participant_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "live_room"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "live_room_participant" ADD CONSTRAINT "live_room_participant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "live_room_message" (
    "id" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "reaction" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "live_room_message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "live_room_message_roomId_createdAt_idx" ON "live_room_message"("roomId", "createdAt");
ALTER TABLE "live_room_message" ADD CONSTRAINT "live_room_message_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "live_room"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "live_room_message" ADD CONSTRAINT "live_room_message_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "story" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mediaUrl" TEXT,
    "text" TEXT,
    "background" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "story_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "story_userId_createdAt_idx" ON "story"("userId", "createdAt");
CREATE INDEX "story_expiresAt_idx" ON "story"("expiresAt");
ALTER TABLE "story" ADD CONSTRAINT "story_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "story_view" (
    "storyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "story_view_pkey" PRIMARY KEY ("storyId", "userId")
);
CREATE INDEX "story_view_userId_idx" ON "story_view"("userId");
ALTER TABLE "story_view" ADD CONSTRAINT "story_view_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "story_view" ADD CONSTRAINT "story_view_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "note" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "note_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "note_userId_key" ON "note"("userId");
CREATE INDEX "note_expiresAt_idx" ON "note"("expiresAt");
ALTER TABLE "note" ADD CONSTRAINT "note_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "event" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "imageUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "event_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "event_organizerId_idx" ON "event"("organizerId");
CREATE INDEX "event_startsAt_idx" ON "event"("startsAt");
ALTER TABLE "event" ADD CONSTRAINT "event_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "event_rsvp" (
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "event_rsvp_pkey" PRIMARY KEY ("eventId", "userId")
);
CREATE INDEX "event_rsvp_userId_idx" ON "event_rsvp"("userId");
ALTER TABLE "event_rsvp" ADD CONSTRAINT "event_rsvp_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_rsvp" ADD CONSTRAINT "event_rsvp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "interest" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "labelKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "interest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "interest_slug_key" ON "interest"("slug");

CREATE TABLE "user_interest" (
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_interest_pkey" PRIMARY KEY ("userId", "slug")
);
CREATE INDEX "user_interest_slug_idx" ON "user_interest"("slug");
ALTER TABLE "user_interest" ADD CONSTRAINT "user_interest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_interest" ADD CONSTRAINT "user_interest_slug_fkey" FOREIGN KEY ("slug") REFERENCES "interest"("slug") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "custom_feed" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hashtags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "words" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "authorIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "shareToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "custom_feed_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "custom_feed_shareToken_key" ON "custom_feed"("shareToken");
CREATE INDEX "custom_feed_userId_createdAt_idx" ON "custom_feed"("userId", "createdAt");
ALTER TABLE "custom_feed" ADD CONSTRAINT "custom_feed_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "board" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'board',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "board_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "board_userId_createdAt_idx" ON "board"("userId", "createdAt");
ALTER TABLE "board" ADD CONSTRAINT "board_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "board_item" (
    "id" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "postId" TEXT,
    "imageUrl" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "board_item_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "board_item_boardId_createdAt_idx" ON "board_item"("boardId", "createdAt");
CREATE INDEX "board_item_postId_idx" ON "board_item"("postId");
ALTER TABLE "board_item" ADD CONSTRAINT "board_item_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "board"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "board_item" ADD CONSTRAINT "board_item_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "post_collaborator" (
    "postId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'invited',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "post_collaborator_pkey" PRIMARY KEY ("postId", "userId")
);
CREATE INDEX "post_collaborator_userId_status_idx" ON "post_collaborator"("userId", "status");
ALTER TABLE "post_collaborator" ADD CONSTRAINT "post_collaborator_postId_fkey" FOREIGN KEY ("postId") REFERENCES "post"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "post_collaborator" ADD CONSTRAINT "post_collaborator_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
