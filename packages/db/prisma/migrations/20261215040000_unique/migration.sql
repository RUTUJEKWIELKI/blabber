-- Etap 4 — funkcje unikalne (docs/unique.md). Additive only: new tables.
-- NOT applied to any live database by the author; run db:generate +
-- migrate deploy (or db:push) before deploying code that reads these.

CREATE TABLE "daily_answer" (
    "id" TEXT NOT NULL,
    "questionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "daily_answer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "daily_answer_questionId_userId_key" ON "daily_answer" ("questionId","userId");
CREATE INDEX "daily_answer_questionId_createdAt_idx" ON "daily_answer"("questionId","createdAt");
CREATE INDEX "daily_answer_userId_createdAt_idx" ON "daily_answer"("userId","createdAt");

CREATE TABLE "daily_question_proposal" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "scheduledQuestionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    CONSTRAINT "daily_question_proposal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "daily_question_proposal_status_createdAt_idx" ON "daily_question_proposal"("status","createdAt");
CREATE INDEX "daily_question_proposal_authorId_createdAt_idx" ON "daily_question_proposal"("authorId","createdAt");

CREATE TABLE "user_unique_prefs" (
    "userId" TEXT NOT NULL,
    "hideFromMatches" BOOLEAN NOT NULL DEFAULT false,
    "interestsVisibility" TEXT NOT NULL DEFAULT 'everyone',
    "askWho" TEXT NOT NULL DEFAULT 'everyone',
    "askAllowAnonymous" BOOLEAN NOT NULL DEFAULT true,
    "quietEnabled" BOOLEAN NOT NULL DEFAULT false,
    "quietHideStats" BOOLEAN NOT NULL DEFAULT true,
    "quietNoRecommendations" BOOLEAN NOT NULL DEFAULT true,
    "quietChronological" BOOLEAN NOT NULL DEFAULT true,
    "quietNoInfiniteScroll" BOOLEAN NOT NULL DEFAULT true,
    "quietStartMin" INTEGER,
    "quietEndMin" INTEGER,
    "quietDailyLimitMin" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "user_unique_prefs_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "user_interest_ext" (
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_interest_ext_pkey" PRIMARY KEY ("userId","slug")
);
CREATE INDEX "user_interest_ext_slug_idx" ON "user_interest_ext"("slug");

CREATE TABLE "custom_interest" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "custom_interest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "custom_interest_ownerId_slug_key" ON "custom_interest" ("ownerId","slug");
CREATE INDEX "custom_interest_slug_idx" ON "custom_interest"("slug");
CREATE INDEX "custom_interest_ownerId_createdAt_idx" ON "custom_interest"("ownerId","createdAt");

CREATE TABLE "common_goal" (
    "id" TEXT NOT NULL,
    "creatorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "interestSlug" TEXT,
    "targetDate" TIMESTAMP(3),
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "common_goal_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "common_goal_isPublic_createdAt_idx" ON "common_goal"("isPublic","createdAt");
CREATE INDEX "common_goal_creatorId_createdAt_idx" ON "common_goal"("creatorId","createdAt");
CREATE INDEX "common_goal_interestSlug_idx" ON "common_goal"("interestSlug");

CREATE TABLE "common_goal_member" (
    "goalId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "common_goal_member_pkey" PRIMARY KEY ("goalId","userId")
);
CREATE INDEX "common_goal_member_userId_joinedAt_idx" ON "common_goal_member"("userId","joinedAt");

CREATE TABLE "project" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'open',
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "lookingFor" BOOLEAN NOT NULL DEFAULT true,
    "coverUrl" TEXT,
    "conversationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "project_isPublic_lookingFor_createdAt_idx" ON "project"("isPublic","lookingFor","createdAt");
CREATE INDEX "project_ownerId_createdAt_idx" ON "project"("ownerId","createdAt");
CREATE INDEX "project_status_createdAt_idx" ON "project"("status","createdAt");

CREATE TABLE "project_member" (
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "project_member_pkey" PRIMARY KEY ("projectId","userId")
);
CREATE INDEX "project_member_userId_joinedAt_idx" ON "project_member"("userId","joinedAt");

CREATE TABLE "project_application" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'pending',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "project_application_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "project_application_projectId_userId_key" ON "project_application" ("projectId","userId");
CREATE INDEX "project_application_projectId_status_createdAt_idx" ON "project_application"("projectId","status","createdAt");
CREATE INDEX "project_application_userId_createdAt_idx" ON "project_application"("userId","createdAt");

CREATE TABLE "project_task" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "column" TEXT NOT NULL DEFAULT 'todo',
    "assigneeId" TEXT,
    "createdById" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "dueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "project_task_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "project_task_projectId_column_position_idx" ON "project_task"("projectId","column","position");
CREATE INDEX "project_task_assigneeId_idx" ON "project_task"("assigneeId");

CREATE TABLE "project_update" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "title" TEXT,
    "body" TEXT NOT NULL,
    "mediaUrl" TEXT,
    "linkUrl" TEXT,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "project_update_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "project_update_projectId_createdAt_idx" ON "project_update"("projectId","createdAt");

CREATE TABLE "project_file" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "addedById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'link',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "project_file_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "project_file_projectId_createdAt_idx" ON "project_file"("projectId","createdAt");

CREATE TABLE "time_capsule" (
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "mediaUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "audioUrl" TEXT,
    "opensAt" TIMESTAMP(3) NOT NULL,
    "openedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "time_capsule_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "time_capsule_authorId_createdAt_idx" ON "time_capsule"("authorId","createdAt");
CREATE INDEX "time_capsule_opensAt_openedAt_idx" ON "time_capsule"("opensAt","openedAt");

CREATE TABLE "capsule_recipient" (
    "capsuleId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "notifiedAt" TIMESTAMP(3),
    "openedSeenAt" TIMESTAMP(3),
    CONSTRAINT "capsule_recipient_pkey" PRIMARY KEY ("capsuleId","userId")
);
CREATE INDEX "capsule_recipient_userId_idx" ON "capsule_recipient"("userId");

CREATE TABLE "ask_question" (
    "id" TEXT NOT NULL,
    "askerId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "isAnonymous" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "answer" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ask_question_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ask_question_recipientId_status_createdAt_idx" ON "ask_question"("recipientId","status","createdAt");
CREATE INDEX "ask_question_askerId_createdAt_idx" ON "ask_question"("askerId","createdAt");

CREATE TABLE "unique_notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "unique_notification_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "unique_notification_userId_createdAt_idx" ON "unique_notification"("userId","createdAt");
CREATE INDEX "unique_notification_userId_readAt_idx" ON "unique_notification"("userId","readAt");

ALTER TABLE "common_goal_member" ADD CONSTRAINT "common_goal_member_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "common_goal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_member" ADD CONSTRAINT "project_member_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_application" ADD CONSTRAINT "project_application_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_task" ADD CONSTRAINT "project_task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_update" ADD CONSTRAINT "project_update_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_file" ADD CONSTRAINT "project_file_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "capsule_recipient" ADD CONSTRAINT "capsule_recipient_capsuleId_fkey" FOREIGN KEY ("capsuleId") REFERENCES "time_capsule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
