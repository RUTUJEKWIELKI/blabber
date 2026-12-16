CREATE TABLE "community_invite" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "issuerId" TEXT,
  "recipientId" TEXT,
  "aurora" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "acceptedAt" TIMESTAMP(3),
  CONSTRAINT "community_invite_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "community_invite_no_self" CHECK ("issuerId" <> "recipientId"),
  CONSTRAINT "community_invite_terminal" CHECK ("revokedAt" IS NULL OR "acceptedAt" IS NULL),
  CONSTRAINT "community_invite_consumed" CHECK ("recipientId" IS NULL OR "acceptedAt" IS NOT NULL),
  CONSTRAINT "community_invite_lifetime" CHECK ("expiresAt" > "createdAt" AND "acceptedAt" < "expiresAt")
);
CREATE UNIQUE INDEX "community_invite_tokenHash_key" ON "community_invite"("tokenHash");
CREATE UNIQUE INDEX "community_invite_recipientId_key" ON "community_invite"("recipientId");
CREATE INDEX "community_invite_issuerId_createdAt_idx" ON "community_invite"("issuerId", "createdAt");
ALTER TABLE "community_invite" ADD CONSTRAINT "community_invite_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "community_invite" ADD CONSTRAINT "community_invite_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
