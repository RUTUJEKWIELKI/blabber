CREATE TABLE "bot_token_incident" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('personal', 'oauth', 'dm')),
  "source" TEXT NOT NULL CHECK ("source" IN ('github', 'gitlab', 'npm', 'manual')),
  "reference" TEXT CHECK ("reference" IS NULL OR "reference" ~ '^(commit:[0-9a-f]{40}|alert:[1-9][0-9]{0,13})$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bot_token_incident_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bot_token_incident_ownerId_createdAt_idx" ON "bot_token_incident"("ownerId", "createdAt");

ALTER TABLE "bot_token_incident"
  ADD CONSTRAINT "bot_token_incident_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
