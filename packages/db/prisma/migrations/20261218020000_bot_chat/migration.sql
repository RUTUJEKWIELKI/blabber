CREATE TABLE "bot_conversation" (
    "id" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userBlocked" BOOLEAN NOT NULL DEFAULT false,
    "botBlocked" BOOLEAN NOT NULL DEFAULT false,
    "replyUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "bot_conversation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bot_conversation_botId_userId_key" ON "bot_conversation"("botId", "userId");
CREATE INDEX "bot_conversation_botId_updatedAt_id_idx" ON "bot_conversation"("botId", "updatedAt", "id");
CREATE INDEX "bot_conversation_userId_idx" ON "bot_conversation"("userId");

CREATE TABLE "bot_message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "ordinal" BIGSERIAL NOT NULL,
    "fromBot" BOOLEAN NOT NULL,
    "actorId" TEXT NOT NULL,
    "viaTokenId" TEXT,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reportedAt" TIMESTAMP(3),
    CONSTRAINT "bot_message_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bot_message_conversationId_ordinal_idx" ON "bot_message"("conversationId", "ordinal");

ALTER TABLE "bot_conversation" ADD CONSTRAINT "bot_conversation_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bot_account"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_conversation" ADD CONSTRAINT "bot_conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_message" ADD CONSTRAINT "bot_message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "bot_conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
