-- Additive, isolated native MLS candidate device enrollment.
-- No chat cutover, messages, secrets, or trust/approval flags.
BEGIN;
CREATE TABLE "native_mls_identity" (
  "ownerId" TEXT PRIMARY KEY,
  "accountUuid" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "native_mls_device" (
  "id" TEXT PRIMARY KEY CHECK (id ~ '^[0-9a-f]{16}$'),
  "ownerId" TEXT NOT NULL,
  "bindingPublicKey" TEXT NOT NULL CHECK ("bindingPublicKey" ~ '^[A-Za-z0-9_-]{87}$'),
  "claimedMlsPublicKey" TEXT NOT NULL CHECK ("claimedMlsPublicKey" ~ '^[A-Za-z0-9_-]{43}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CHECK ("revokedAt" IS NULL OR "revokedAt" >= "createdAt")
);
CREATE TABLE "native_mls_device_challenge" (
  "id" TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  "ownerId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "purpose" TEXT NOT NULL CHECK (purpose IN ('enroll','check')),
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "bindingPublicKey" TEXT NOT NULL CHECK ("bindingPublicKey" ~ '^[A-Za-z0-9_-]{87}$'),
  "origin" TEXT NOT NULL CHECK (char_length(origin) BETWEEN 1 AND 512),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + interval '2 minutes')
);
CREATE UNIQUE INDEX "native_mls_identity_accountUuid_key" ON "native_mls_identity"("accountUuid");
CREATE UNIQUE INDEX "native_mls_device_bindingPublicKey_key" ON "native_mls_device"("bindingPublicKey");
CREATE INDEX "native_mls_device_ownerId_revokedAt_idx" ON "native_mls_device"("ownerId","revokedAt");
CREATE INDEX "native_mls_device_challenge_ownerId_expiresAt_idx" ON "native_mls_device_challenge"("ownerId","expiresAt");
CREATE INDEX "native_mls_device_challenge_sessionId_idx" ON "native_mls_device_challenge"("sessionId");
ALTER TABLE "native_mls_identity" ADD CONSTRAINT "native_mls_identity_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"(id) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_device" ADD CONSTRAINT "native_mls_device_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "native_mls_identity"("ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_device_challenge" ADD CONSTRAINT "native_mls_device_challenge_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "native_mls_identity"("ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_device_challenge" ADD CONSTRAINT "native_mls_device_challenge_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"(id) ON DELETE CASCADE ON UPDATE RESTRICT;

-- No update can reassign a key, change the claimed fingerprint or revive a revoked device.
CREATE FUNCTION incommon_native_mls_immutable_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId"
    OR NEW."bindingPublicKey" IS DISTINCT FROM OLD."bindingPublicKey"
    OR NEW."claimedMlsPublicKey" IS DISTINCT FROM OLD."claimedMlsPublicKey"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR (OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt") THEN
    RAISE EXCEPTION 'NATIVE_MLS_DEVICE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER native_mls_immutable_device BEFORE UPDATE ON "native_mls_device" FOR EACH ROW EXECUTE FUNCTION incommon_native_mls_immutable_device();
CREATE FUNCTION incommon_native_mls_immutable_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'NATIVE_MLS_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER native_mls_immutable_identity BEFORE UPDATE ON "native_mls_identity" FOR EACH ROW EXECUTE FUNCTION incommon_native_mls_immutable_identity();
COMMIT;
