-- Beta 5+6 (2026-12-16): Notification Center 2.0, Search 2.0, Media
-- Center, personalization, Common Goals/Polls/Map/Journal/Challenges.
-- See docs/beta5-6.md. Additive only; cross-file ids are plain TEXT
-- (no FKs) following unique.prisma. NOT applied to any live database
-- by the author; run db:generate + migrate deploy (or db:push) first.

CREATE TABLE "notification_pref" (
    "userId" TEXT NOT NULL,
    "quietStartMin" INTEGER,
    "quietEndMin" INTEGER,
    "weeklyDigest" BOOLEAN NOT NULL DEFAULT false,
    "digestDay" INTEGER NOT NULL DEFAULT 1,
    "groupByType" BOOLEAN NOT NULL DEFAULT true,
    "quickReplies" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "notification_pref_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "notification_snooze" (
    "userId" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "snoozedUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_snooze_pkey" PRIMARY KEY ("userId", "notificationId")
);
CREATE INDEX "notification_snooze_userId_snoozedUntil_idx" ON "notification_snooze"("userId", "snoozedUntil");

CREATE TABLE "thread_mute" (
    "userId" TEXT NOT NULL,
    "threadKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "thread_mute_pkey" PRIMARY KEY ("userId", "threadKey")
);
CREATE INDEX "thread_mute_userId_createdAt_idx" ON "thread_mute"("userId", "createdAt");

CREATE TABLE "notification_digest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "notification_digest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notification_digest_userId_createdAt_idx" ON "notification_digest"("userId", "createdAt");

CREATE TABLE "search_history" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "search_history_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "search_history_userId_createdAt_idx" ON "search_history"("userId", "createdAt");

CREATE TABLE "saved_search" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "alertEnabled" BOOLEAN NOT NULL DEFAULT false,
    "lastAlertAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "saved_search_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "saved_search_userId_createdAt_idx" ON "saved_search"("userId", "createdAt");
CREATE INDEX "saved_search_alertEnabled_lastAlertAt_idx" ON "saved_search"("alertEnabled", "lastAlertAt");

CREATE TABLE "search_alert" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "savedSearchId" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "newCount" INTEGER NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "search_alert_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "search_alert_userId_createdAt_idx" ON "search_alert"("userId", "createdAt");

CREATE TABLE "media_pref" (
    "userId" TEXT NOT NULL,
    "autoplay" TEXT NOT NULL DEFAULT 'muted',
    "dataSaver" BOOLEAN NOT NULL DEFAULT false,
    "videoSpeed" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "captions" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "media_pref_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "user_personalization" (
    "userId" TEXT NOT NULL,
    "theme" JSONB NOT NULL DEFAULT '{}',
    "autoTheme" BOOLEAN NOT NULL DEFAULT false,
    "lightStartMin" INTEGER NOT NULL DEFAULT 420,
    "darkStartMin" INTEGER NOT NULL DEFAULT 1140,
    "sidebar" JSONB NOT NULL DEFAULT '{}',
    "defaultPage" TEXT NOT NULL DEFAULT 'home',
    "hiddenModules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "shortcuts" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "user_personalization_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "goal_checkin" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "note" TEXT,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "goal_checkin_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "goal_checkin_goalId_createdAt_idx" ON "goal_checkin"("goalId", "createdAt");
CREATE INDEX "goal_checkin_userId_createdAt_idx" ON "goal_checkin"("userId", "createdAt");

CREATE TABLE "common_poll" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'single',
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "closesAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "common_poll_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "common_poll_createdAt_idx" ON "common_poll"("createdAt");
CREATE INDEX "common_poll_authorId_createdAt_idx" ON "common_poll"("authorId", "createdAt");

CREATE TABLE "common_poll_option" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    CONSTRAINT "common_poll_option_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "common_poll_option_pollId_position_idx" ON "common_poll_option"("pollId", "position");

CREATE TABLE "common_poll_vote" (
    "id" TEXT NOT NULL,
    "pollId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rank" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "common_poll_vote_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "common_poll_vote_pollId_userId_idx" ON "common_poll_vote"("pollId", "userId");
CREATE INDEX "common_poll_vote_optionId_idx" ON "common_poll_vote"("optionId");

CREATE TABLE "map_opt_in" (
    "userId" TEXT NOT NULL,
    "region" TEXT NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "map_opt_in_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "journal_entry" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mood" TEXT,
    "entryDate" TIMESTAMP(3) NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'private',
    "sharedWith" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "journal_entry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "journal_entry_userId_entryDate_idx" ON "journal_entry"("userId", "entryDate");
CREATE INDEX "journal_entry_visibility_entryDate_idx" ON "journal_entry"("visibility", "entryDate");

CREATE TABLE "challenge" (
    "id" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'times',
    "goalCount" INTEGER NOT NULL DEFAULT 7,
    "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "challenge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "challenge_endsAt_idx" ON "challenge"("endsAt");
CREATE INDEX "challenge_creatorId_createdAt_idx" ON "challenge"("creatorId", "createdAt");

CREATE TABLE "challenge_participant" (
    "challengeId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "lastCheckinAt" TIMESTAMP(3),
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "challenge_participant_pkey" PRIMARY KEY ("challengeId", "userId")
);
CREATE INDEX "challenge_participant_userId_joinedAt_idx" ON "challenge_participant"("userId", "joinedAt");

CREATE UNIQUE INDEX "notification_digest_userId_periodStart_key" ON "notification_digest"("userId", "periodStart");
CREATE UNIQUE INDEX "common_poll_vote_pollId_userId_optionId_key" ON "common_poll_vote"("pollId", "userId", "optionId");

ALTER TABLE "common_poll_option" ADD CONSTRAINT "common_poll_option_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "common_poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "common_poll_vote" ADD CONSTRAINT "common_poll_vote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "common_poll"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "common_poll_vote" ADD CONSTRAINT "common_poll_vote_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "common_poll_option"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "challenge_participant" ADD CONSTRAINT "challenge_participant_challengeId_fkey" FOREIGN KEY ("challengeId") REFERENCES "challenge"("id") ON DELETE CASCADE ON UPDATE CASCADE;
