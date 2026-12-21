-- Opt-in only. Existing invites get generic previews until an admin enables a card.
ALTER TABLE "conversation" ADD COLUMN "invitePreviewId" TEXT;
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_invite_preview_shape"
  CHECK ("invitePreviewId" IS NULL OR (
    "type" IN ('group', 'channel') AND "inviteToken" IS NOT NULL AND "inviteToken" ~ '^[0-9a-f]{48}$'
    AND "invitePreviewId" ~ '^[A-Za-z0-9_-]{32}$'
  ));
CREATE UNIQUE INDEX "conversation_invitePreviewId_key" ON "conversation"("invitePreviewId");
