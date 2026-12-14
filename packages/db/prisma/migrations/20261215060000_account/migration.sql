-- Account & security (Etap 5, 2026-12-15): better-auth two-factor plugin
-- table + user.twoFactorEnabled, deactivation/field-visibility state,
-- deletion grace requests and login events. See docs/account.md.
-- Additive only. NOT applied to any live database by the author; run
-- db:generate + migrate deploy (or db:push) before deploying. Until then
-- the account router reports migrationPending and 2FA enable will fail
-- at the adapter; email/password login itself is unaffected because
-- better-auth only reads twoFactorEnabled when present in the row.

ALTER TABLE "user" ADD COLUMN "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "two_factor" (
    "id" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "backupCodes" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT true,
    "failedVerificationCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "two_factor_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "two_factor_secret_idx" ON "two_factor"("secret");
CREATE INDEX "two_factor_userId_idx" ON "two_factor"("userId");

CREATE TABLE "account_state" (
    "userId" TEXT NOT NULL,
    "deactivatedAt" TIMESTAMP(3),
    "fieldVisibility" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "account_state_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "account_deletion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleteAfter" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "account_deletion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "account_deletion_userId_cancelledAt_idx" ON "account_deletion"("userId", "cancelledAt");
CREATE INDEX "account_deletion_deleteAfter_cancelledAt_completedAt_idx" ON "account_deletion"("deleteAfter", "cancelledAt", "completedAt");

CREATE TABLE "login_event" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "isNewDevice" BOOLEAN NOT NULL DEFAULT false,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "login_event_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "login_event_userId_createdAt_idx" ON "login_event"("userId", "createdAt");
CREATE INDEX "login_event_userId_isNewDevice_seenAt_idx" ON "login_event"("userId", "isNewDevice", "seenAt");
