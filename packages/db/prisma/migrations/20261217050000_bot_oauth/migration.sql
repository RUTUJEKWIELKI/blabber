-- Existing bot tokens remain personal. Delegated tokens are removed
-- together with their OAuth app, including after developer deletion.
CREATE TABLE "bot_oauth_app" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "bot_oauth_app_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bot_oauth_request" (
    "id" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "bot_oauth_request_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bot_oauth_code" (
    "id" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "scopes" TEXT[] NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "redirectUri" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "bot_oauth_code_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "bot_token" ADD COLUMN "oauthAppId" TEXT;

CREATE INDEX "bot_oauth_app_ownerId_createdAt_idx" ON "bot_oauth_app"("ownerId", "createdAt");
CREATE UNIQUE INDEX "bot_oauth_request_requestHash_key" ON "bot_oauth_request"("requestHash");
CREATE INDEX "bot_oauth_request_userId_expiresAt_idx" ON "bot_oauth_request"("userId", "expiresAt");
CREATE INDEX "bot_oauth_request_appId_idx" ON "bot_oauth_request"("appId");
CREATE INDEX "bot_oauth_request_expiresAt_idx" ON "bot_oauth_request"("expiresAt");
CREATE UNIQUE INDEX "bot_oauth_code_codeHash_key" ON "bot_oauth_code"("codeHash");
CREATE INDEX "bot_oauth_code_userId_expiresAt_idx" ON "bot_oauth_code"("userId", "expiresAt");
CREATE INDEX "bot_oauth_code_appId_idx" ON "bot_oauth_code"("appId");
CREATE INDEX "bot_oauth_code_expiresAt_idx" ON "bot_oauth_code"("expiresAt");
CREATE INDEX "bot_token_oauthAppId_idx" ON "bot_token"("oauthAppId");

ALTER TABLE "bot_oauth_app" ADD CONSTRAINT "bot_oauth_app_ownerId_fkey"
    FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_oauth_request" ADD CONSTRAINT "bot_oauth_request_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_oauth_request" ADD CONSTRAINT "bot_oauth_request_appId_fkey"
    FOREIGN KEY ("appId") REFERENCES "bot_oauth_app"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_oauth_code" ADD CONSTRAINT "bot_oauth_code_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_oauth_code" ADD CONSTRAINT "bot_oauth_code_appId_fkey"
    FOREIGN KEY ("appId") REFERENCES "bot_oauth_app"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_token" ADD CONSTRAINT "bot_token_oauthAppId_fkey"
    FOREIGN KEY ("oauthAppId") REFERENCES "bot_oauth_app"("id") ON DELETE CASCADE ON UPDATE CASCADE;
