-- Admin panel / moderation (Etap 6, docs/admin.md).
-- Additive only: new columns on "user" with defaults, new tables.
-- NOT applied to any live database by the author; run db:generate +
-- migrate deploy (or db:push) before deploying code that reads these.

-- Role: user | moderator | admin. ADMIN_EMAILS env also grants admin
-- at runtime without writing this column (bootstrap, docs/admin.md).
ALTER TABLE "user" ADD COLUMN "role" TEXT NOT NULL DEFAULT 'user';
-- Admin-granted account verification (distinct from "emailVerified").
ALTER TABLE "user" ADD COLUMN "verified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "user" ADD COLUMN "suspendedUntil" TIMESTAMP(3);
ALTER TABLE "user" ADD COLUMN "suspensionReason" TEXT;

CREATE TABLE "admin_audit_log" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "admin_audit_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "admin_audit_log_createdAt_idx" ON "admin_audit_log"("createdAt");
CREATE INDEX "admin_audit_log_actorId_createdAt_idx" ON "admin_audit_log"("actorId", "createdAt");
CREATE INDEX "admin_audit_log_action_createdAt_idx" ON "admin_audit_log"("action", "createdAt");
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_actorId_fkey"
    FOREIGN KEY ("actorId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "user_warning" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "issuedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_warning_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "user_warning_userId_createdAt_idx" ON "user_warning"("userId", "createdAt");
ALTER TABLE "user_warning" ADD CONSTRAINT "user_warning_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "appeal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'suspension',
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "appeal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "appeal_status_createdAt_idx" ON "appeal"("status", "createdAt");
CREATE INDEX "appeal_userId_createdAt_idx" ON "appeal"("userId", "createdAt");
ALTER TABLE "appeal" ADD CONSTRAINT "appeal_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "badge" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "icon" TEXT,
    "color" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "badge_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "badge_slug_key" ON "badge"("slug");

CREATE TABLE "user_badge" (
    "userId" TEXT NOT NULL,
    "badgeId" TEXT NOT NULL,
    "awardedById" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_badge_pkey" PRIMARY KEY ("userId", "badgeId")
);
CREATE INDEX "user_badge_badgeId_idx" ON "user_badge"("badgeId");
ALTER TABLE "user_badge" ADD CONSTRAINT "user_badge_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_badge" ADD CONSTRAINT "user_badge_badgeId_fkey"
    FOREIGN KEY ("badgeId") REFERENCES "badge"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'info',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "announcement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "announcement_isActive_startsAt_endsAt_idx"
    ON "announcement"("isActive", "startsAt", "endsAt");

CREATE TABLE "daily_question" (
    "id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "daily_question_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "daily_question_scheduledFor_key" ON "daily_question"("scheduledFor");
CREATE INDEX "daily_question_isActive_scheduledFor_idx"
    ON "daily_question"("isActive", "scheduledFor");

CREATE TABLE "feature_flag" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "value" JSONB,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "feature_flag_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "error_log" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "path" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "error_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "error_log_createdAt_idx" ON "error_log"("createdAt");
CREATE INDEX "error_log_source_createdAt_idx" ON "error_log"("source", "createdAt");

CREATE TABLE "report_review" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'none',
    "note" TEXT,
    "reviewedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "report_review_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "report_review_reportId_key" ON "report_review"("reportId");
CREATE INDEX "report_review_status_createdAt_idx" ON "report_review"("status", "createdAt");

CREATE TABLE "post_moderation" (
    "postId" TEXT NOT NULL,
    "hiddenById" TEXT NOT NULL,
    "reason" TEXT,
    "hiddenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "post_moderation_pkey" PRIMARY KEY ("postId")
);
