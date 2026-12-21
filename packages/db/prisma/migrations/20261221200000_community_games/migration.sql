-- Only creator-supplied listing metadata. No sessions, credentials or uploads.
CREATE TYPE "CommunityGameStatus" AS ENUM ('pending', 'approved', 'rejected', 'removed', 'withdrawn');

CREATE TABLE "community_game" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "title" VARCHAR(80) NOT NULL,
  "description" VARCHAR(320) NOT NULL,
  "url" VARCHAR(512) NOT NULL,
  "publishedUrl" VARCHAR(512),
  "status" "CommunityGameStatus" NOT NULL DEFAULT 'pending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "community_game_publication_shape" CHECK (
    ("status" = 'approved' AND "publishedUrl" IS NOT NULL AND "publishedUrl" = "url") OR
    ("status" <> 'approved' AND "publishedUrl" IS NULL)
  ),
  CONSTRAINT "community_game_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "community_game" ADD CONSTRAINT "community_game_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "community_game_status_id_idx" ON "community_game"("status", "id");
CREATE INDEX "community_game_ownerId_id_idx" ON "community_game"("ownerId", "id");
CREATE INDEX "community_game_ownerId_createdAt_idx" ON "community_game"("ownerId", "createdAt");

-- Different users cannot tell whether somebody else's submission is pending,
-- but two competing reviews cannot publish duplicate destinations.
CREATE UNIQUE INDEX "community_game_publishedUrl_key" ON "community_game"("publishedUrl");
