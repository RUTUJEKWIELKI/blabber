-- RC1 backend hardening (2026-12-17). Additive only; NOT applied to any
-- live database by the author. Run db:generate + migrate deploy.
-- See docs/rc1-backend.md.
--
-- 1. beta_invite.expiredAt: stamped by the scheduler sweep.
-- 2. beta_invite_reservation: a use claimed atomically before account
--    creation; partial unique index = one live claim per email.

ALTER TABLE "beta_invite" ADD COLUMN "expiredAt" TIMESTAMP(3);
CREATE INDEX "beta_invite_expiresAt_expiredAt_idx" ON "beta_invite"("expiresAt", "expiredAt");

CREATE TABLE "beta_invite_reservation" (
    "id" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'claimed',
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "beta_invite_reservation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "beta_invite_reservation_email_status_idx" ON "beta_invite_reservation"("email", "status");
CREATE INDEX "beta_invite_reservation_status_expiresAt_idx" ON "beta_invite_reservation"("status", "expiresAt");
CREATE INDEX "beta_invite_reservation_inviteId_createdAt_idx" ON "beta_invite_reservation"("inviteId", "createdAt");
CREATE UNIQUE INDEX "beta_invite_reservation_one_claimed_per_email"
    ON "beta_invite_reservation"("email") WHERE "status" = 'claimed';
ALTER TABLE "beta_invite_reservation" ADD CONSTRAINT "beta_invite_reservation_inviteId_fkey"
    FOREIGN KEY ("inviteId") REFERENCES "beta_invite"("id") ON DELETE CASCADE ON UPDATE CASCADE;
