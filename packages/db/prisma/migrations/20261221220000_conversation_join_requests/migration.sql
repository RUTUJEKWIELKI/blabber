-- Existing membership is untouched. No backfill sends unsolicited requests.
ALTER TABLE "user" ADD COLUMN "chatWhoCanInvite" TEXT NOT NULL DEFAULT 'mutuals';
ALTER TABLE "user" ADD CONSTRAINT "user_chatWhoCanInvite_check"
  CHECK ("chatWhoCanInvite" IN ('everyone','mutuals','nobody'));
CREATE TABLE "conversation_join_request" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "conversationId" TEXT NOT NULL,
  "inviterId" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','closed')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CHECK ("recipientId" <> "inviterId" AND "expiresAt" > "createdAt")
);
CREATE UNIQUE INDEX "conversation_join_request_conversationId_recipientId_key"
  ON "conversation_join_request"("conversationId","recipientId");
CREATE INDEX "conversation_join_request_recipientId_status_expiresAt_idx"
  ON "conversation_join_request"("recipientId","status","expiresAt");
CREATE INDEX "conversation_join_request_inviterId_createdAt_idx"
  ON "conversation_join_request"("inviterId","createdAt");
ALTER TABLE "conversation_join_request" ADD CONSTRAINT "conversation_join_request_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_join_request" ADD CONSTRAINT "conversation_join_request_inviterId_fkey"
  FOREIGN KEY ("inviterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversation_join_request" ADD CONSTRAINT "conversation_join_request_recipientId_fkey"
  FOREIGN KEY ("recipientId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
