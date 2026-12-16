CREATE TABLE "bot_token" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "bot_token_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bot_token_tokenHash_key" ON "bot_token"("tokenHash");
CREATE INDEX "bot_token_ownerId_expiresAt_idx" ON "bot_token"("ownerId", "expiresAt");
ALTER TABLE "bot_token" ADD CONSTRAINT "bot_token_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
