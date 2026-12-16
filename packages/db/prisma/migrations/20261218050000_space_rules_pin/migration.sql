-- An optional, public guide. A pin points to a discussion, never a message.
ALTER TABLE "space" ADD COLUMN "rules" TEXT;
ALTER TABLE "space" ADD COLUMN "pinnedConversationId" TEXT;
CREATE INDEX "space_pinnedConversationId_idx" ON "space"("pinnedConversationId");
ALTER TABLE "space" ADD CONSTRAINT "space_pinnedConversationId_fkey"
    FOREIGN KEY ("pinnedConversationId") REFERENCES "conversation"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
