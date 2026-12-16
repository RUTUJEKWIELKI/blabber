-- Bot identities do not create login sessions or grant access to human accounts.
CREATE TABLE "bot_account" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "bio" TEXT NOT NULL DEFAULT '',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "tokenId" TEXT,
    "tokenHash" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "bot_account_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bot_account_handle_format" CHECK ("handle" ~ '^[a-z0-9_]{3,30}$'),
    CONSTRAINT "bot_account_token_state" CHECK (
        ("tokenId" IS NULL AND "tokenHash" IS NULL AND "tokenExpiresAt" IS NULL)
        OR ("enabled" AND "tokenId" IS NOT NULL AND "tokenHash" IS NOT NULL
            AND "tokenHash" ~ '^[0-9a-f]{64}$' AND "tokenExpiresAt" IS NOT NULL)
    )
);

CREATE UNIQUE INDEX "bot_account_handle_key" ON "bot_account"("handle");
CREATE UNIQUE INDEX "bot_account_tokenId_key" ON "bot_account"("tokenId");
CREATE UNIQUE INDEX "bot_account_tokenHash_key" ON "bot_account"("tokenHash");
CREATE INDEX "bot_account_ownerId_createdAt_idx" ON "bot_account"("ownerId", "createdAt");
ALTER TABLE "bot_account" ADD CONSTRAINT "bot_account_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
