-- Add isolated, initially empty tables for the identity provider.
-- Existing account, session and bot OAuth records are not modified.
BEGIN;

CREATE TABLE "identity_oauth_client" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecret" TEXT,
    "clientDiscoveryId" TEXT,
    "disabled" BOOLEAN DEFAULT false,
    "skipConsent" BOOLEAN,
    "enableEndSession" BOOLEAN,
    "subjectType" TEXT,
    "scopes" TEXT[],
    "clientCredentialsScopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "userId" TEXT,
    "createdAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3),
    "name" TEXT,
    "uri" TEXT,
    "icon" TEXT,
    "contacts" TEXT[],
    "tos" TEXT,
    "policy" TEXT,
    "softwareId" TEXT,
    "softwareVersion" TEXT,
    "softwareStatement" TEXT,
    "redirectUris" TEXT[],
    "postLogoutRedirectUris" TEXT[],
    "backchannelLogoutUri" TEXT,
    "backchannelLogoutSessionRequired" BOOLEAN,
    "tokenEndpointAuthMethod" TEXT,
    "applicationType" TEXT,
    "jwks" TEXT,
    "jwksUri" TEXT,
    "grantTypes" TEXT[],
    "responseTypes" TEXT[],
    "requirePKCE" BOOLEAN,
    "dpopBoundAccessTokens" BOOLEAN DEFAULT false,
    "referenceId" TEXT,
    "metadata" JSONB,
    CONSTRAINT "identity_oauth_client_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_oauth_resource" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "accessTokenTtl" INTEGER,
    "refreshTokenTtl" INTEGER,
    "signingAlgorithm" TEXT,
    "signingKeyId" TEXT,
    "allowedScopes" TEXT[],
    "customClaims" JSONB,
    "dpopBoundAccessTokensRequired" BOOLEAN DEFAULT false,
    "disabled" BOOLEAN DEFAULT false,
    "createdAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3),
    "policyVersion" INTEGER DEFAULT 1,
    "metadata" JSONB,
    CONSTRAINT "identity_oauth_resource_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_oauth_client_resource" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3),
    CONSTRAINT "identity_oauth_client_resource_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_oauth_refresh_token" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sessionId" TEXT,
    "userId" TEXT NOT NULL,
    "referenceId" TEXT,
    "authorizationCodeId" TEXT,
    "resources" TEXT[],
    "requestedUserInfoClaims" TEXT[],
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "revoked" TIMESTAMP(3),
    "rotatedAt" TIMESTAMP(3),
    "rotationReplayResponse" TEXT,
    "rotationReplayExpiresAt" TIMESTAMP(3),
    "authTime" TIMESTAMP(3),
    "confirmation" JSONB,
    "scopes" TEXT[],
    CONSTRAINT "identity_oauth_refresh_token_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_oauth_access_token" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "sessionId" TEXT,
    "userId" TEXT,
    "referenceId" TEXT,
    "authorizationCodeId" TEXT,
    "resources" TEXT[],
    "requestedUserInfoClaims" TEXT[],
    "refreshId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "revoked" TIMESTAMP(3),
    "confirmation" JSONB,
    "scopes" TEXT[],
    CONSTRAINT "identity_oauth_access_token_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_oauth_consent" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "userId" TEXT,
    "referenceId" TEXT,
    "resources" TEXT[],
    "requestedUserInfoClaims" TEXT[],
    "scopes" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "identity_oauth_consent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_oauth_client_assertion" (
    "id" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "identity_oauth_client_assertion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "identity_jwks" (
    "id" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "privateKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "alg" TEXT,
    "crv" TEXT,
    CONSTRAINT "identity_jwks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "identity_oauth_client_clientId_key" ON "identity_oauth_client"("clientId");

CREATE INDEX "identity_oauth_client_userId_idx" ON "identity_oauth_client"("userId");

CREATE UNIQUE INDEX "identity_oauth_resource_identifier_key" ON "identity_oauth_resource"("identifier");

CREATE INDEX "identity_oauth_client_resource_clientId_idx" ON "identity_oauth_client_resource"("clientId");

CREATE INDEX "identity_oauth_client_resource_resourceId_idx" ON "identity_oauth_client_resource"("resourceId");

CREATE UNIQUE INDEX "identity_oauth_client_resource_clientId_resourceId_key" ON "identity_oauth_client_resource"("clientId", "resourceId");

CREATE UNIQUE INDEX "identity_oauth_refresh_token_token_key" ON "identity_oauth_refresh_token"("token");

CREATE INDEX "identity_oauth_refresh_token_clientId_idx" ON "identity_oauth_refresh_token"("clientId");

CREATE INDEX "identity_oauth_refresh_token_sessionId_idx" ON "identity_oauth_refresh_token"("sessionId");

CREATE INDEX "identity_oauth_refresh_token_userId_idx" ON "identity_oauth_refresh_token"("userId");

CREATE INDEX "identity_oauth_refresh_token_authorizationCodeId_idx" ON "identity_oauth_refresh_token"("authorizationCodeId");

CREATE INDEX "identity_oauth_refresh_token_userId_clientId_idx" ON "identity_oauth_refresh_token"("userId", "clientId");

CREATE INDEX "identity_oauth_refresh_token_expiresAt_idx" ON "identity_oauth_refresh_token"("expiresAt");

CREATE UNIQUE INDEX "identity_oauth_access_token_token_key" ON "identity_oauth_access_token"("token");

CREATE INDEX "identity_oauth_access_token_clientId_idx" ON "identity_oauth_access_token"("clientId");

CREATE INDEX "identity_oauth_access_token_sessionId_idx" ON "identity_oauth_access_token"("sessionId");

CREATE INDEX "identity_oauth_access_token_userId_idx" ON "identity_oauth_access_token"("userId");

CREATE INDEX "identity_oauth_access_token_authorizationCodeId_idx" ON "identity_oauth_access_token"("authorizationCodeId");

CREATE INDEX "identity_oauth_access_token_refreshId_idx" ON "identity_oauth_access_token"("refreshId");

CREATE INDEX "identity_oauth_access_token_userId_clientId_idx" ON "identity_oauth_access_token"("userId", "clientId");

CREATE INDEX "identity_oauth_access_token_expiresAt_idx" ON "identity_oauth_access_token"("expiresAt");

CREATE INDEX "identity_oauth_consent_clientId_idx" ON "identity_oauth_consent"("clientId");

CREATE INDEX "identity_oauth_consent_userId_idx" ON "identity_oauth_consent"("userId");

CREATE INDEX "identity_oauth_consent_userId_clientId_idx" ON "identity_oauth_consent"("userId", "clientId");

CREATE INDEX "identity_oauth_client_assertion_expiresAt_idx" ON "identity_oauth_client_assertion"("expiresAt");

CREATE INDEX "identity_jwks_createdAt_idx" ON "identity_jwks"("createdAt");

ALTER TABLE "identity_oauth_client" ADD CONSTRAINT "identity_oauth_client_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_client_resource" ADD CONSTRAINT "identity_oauth_client_resource_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "identity_oauth_client"("clientId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_client_resource" ADD CONSTRAINT "identity_oauth_client_resource_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "identity_oauth_resource"("identifier") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_refresh_token" ADD CONSTRAINT "identity_oauth_refresh_token_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "identity_oauth_client"("clientId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_refresh_token" ADD CONSTRAINT "identity_oauth_refresh_token_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_refresh_token" ADD CONSTRAINT "identity_oauth_refresh_token_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_access_token" ADD CONSTRAINT "identity_oauth_access_token_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "identity_oauth_client"("clientId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_access_token" ADD CONSTRAINT "identity_oauth_access_token_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_access_token" ADD CONSTRAINT "identity_oauth_access_token_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_access_token" ADD CONSTRAINT "identity_oauth_access_token_refreshId_fkey" FOREIGN KEY ("refreshId") REFERENCES "identity_oauth_refresh_token"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_consent" ADD CONSTRAINT "identity_oauth_consent_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "identity_oauth_client"("clientId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "identity_oauth_consent" ADD CONSTRAINT "identity_oauth_consent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
