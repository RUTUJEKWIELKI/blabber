-- LiveKit sessions (Etap 2, 2026-12-15): SFU group calls, live rooms and
-- broadcasts with a waiting room, plus per-user device preferences.
-- Additive only. String enums validated in the API layer (zod).
-- liveRoomId/conversationId/hostId/userId intentionally have no foreign
-- keys (see schema/live.prisma); only the session -> participant
-- relation is enforced by the database.

CREATE TABLE "live_session" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "liveRoomId" TEXT,
    "conversationId" TEXT,
    "title" TEXT,
    "hostId" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'live',
    "waitingRoom" BOOLEAN NOT NULL DEFAULT false,
    "isPublic" BOOLEAN NOT NULL DEFAULT true,
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_session_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "live_session_roomName_key" ON "live_session"("roomName");
CREATE INDEX "live_session_kind_status_createdAt_idx" ON "live_session"("kind", "status", "createdAt");
CREATE INDEX "live_session_liveRoomId_idx" ON "live_session"("liveRoomId");
CREATE INDEX "live_session_conversationId_idx" ON "live_session"("conversationId");
CREATE INDEX "live_session_hostId_status_idx" ON "live_session"("hostId", "status");

CREATE TABLE "live_session_participant" (
    "sessionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'listener',
    "status" TEXT NOT NULL DEFAULT 'approved',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "joinedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "live_session_participant_pkey" PRIMARY KEY ("sessionId", "userId")
);

CREATE INDEX "live_session_participant_userId_status_idx" ON "live_session_participant"("userId", "status");
CREATE INDEX "live_session_participant_sessionId_status_idx" ON "live_session_participant"("sessionId", "status");

ALTER TABLE "live_session_participant"
    ADD CONSTRAINT "live_session_participant_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "live_session"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "live_device_preference" (
    "userId" TEXT NOT NULL,
    "microphoneId" TEXT,
    "cameraId" TEXT,
    "speakerId" TEXT,
    "noiseSuppression" BOOLEAN NOT NULL DEFAULT true,
    "echoCancellation" BOOLEAN NOT NULL DEFAULT true,
    "autoGainControl" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_device_preference_pkey" PRIMARY KEY ("userId")
);
