-- Closed beta / launch (Etap Beta 7, 2026-12-16). See docs/beta-readiness.md.
-- Additive only: new tables, no changes to existing tables.
-- NOT applied to any live database by the author; run db:generate +
-- migrate deploy (or db:push) before enabling BETA_INVITE_ONLY.

CREATE TABLE "beta_invite" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "usedCount" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "beta_invite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "beta_invite_code_key" ON "beta_invite"("code");
CREATE INDEX "beta_invite_createdAt_idx" ON "beta_invite"("createdAt");

CREATE TABLE "beta_invite_redemption" (
    "id" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "beta_invite_redemption_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "beta_invite_redemption_userId_key" ON "beta_invite_redemption"("userId");
CREATE INDEX "beta_invite_redemption_inviteId_createdAt_idx" ON "beta_invite_redemption"("inviteId", "createdAt");
ALTER TABLE "beta_invite_redemption" ADD CONSTRAINT "beta_invite_redemption_inviteId_fkey"
    FOREIGN KEY ("inviteId") REFERENCES "beta_invite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "beta_waitlist" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "inviteCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "beta_waitlist_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "beta_waitlist_email_key" ON "beta_waitlist"("email");
CREATE INDEX "beta_waitlist_status_createdAt_idx" ON "beta_waitlist"("status", "createdAt");

CREATE TABLE "feedback" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "category" TEXT NOT NULL DEFAULT 'other',
    "message" TEXT NOT NULL,
    "pagePath" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "feedback_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "feedback_status_createdAt_idx" ON "feedback"("status", "createdAt");
CREATE INDEX "feedback_userId_createdAt_idx" ON "feedback"("userId", "createdAt");

CREATE TABLE "beta_tour_state" (
    "userId" TEXT NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "dismissedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "beta_tour_state_pkey" PRIMARY KEY ("userId")
);
