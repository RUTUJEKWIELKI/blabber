BEGIN;
SET LOCAL search_path=public,pg_catalog,pg_temp;

-- Preserve every public root as an immutable, uniquely indexed record.
ALTER TABLE "native_mls_account_recovery" ALTER COLUMN "createdAt" SET DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
ALTER TABLE "native_mls_account_recovery" ADD COLUMN "retiredAt" TIMESTAMP(3);
ALTER TABLE "native_mls_account_recovery" DROP CONSTRAINT "native_mls_account_recovery_pkey";
ALTER TABLE "native_mls_account_recovery" DROP CONSTRAINT "native_mls_account_recovery_version_check";
ALTER TABLE "native_mls_account_recovery" ADD CONSTRAINT "native_mls_account_recovery_pkey" PRIMARY KEY ("ownerId",version);
ALTER TABLE "native_mls_account_recovery" ADD CONSTRAINT "native_mls_account_recovery_version_check" CHECK (version BETWEEN 1 AND 128);
ALTER TABLE "native_mls_account_recovery" ADD CONSTRAINT "native_mls_account_recovery_retired_check"
  CHECK ("retiredAt" IS NULL OR "retiredAt">="createdAt");
CREATE UNIQUE INDEX "native_mls_account_recovery_active_owner_key" ON "native_mls_account_recovery" ("ownerId") WHERE "retiredAt" IS NULL;

CREATE TABLE "native_mls_recovery_reset_challenge" (
  id TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  "ownerId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "publicKey" TEXT NOT NULL CHECK ("publicKey" ~ '^[A-Za-z0-9_-]{87}$'),
  version INTEGER NOT NULL CHECK (version BETWEEN 1 AND 128),
  origin TEXT NOT NULL CHECK (origin='https://www.incommon.rocks'),
  "createdAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '2 minutes')
);
ALTER TABLE "native_mls_recovery_reset_challenge" ADD CONSTRAINT "native_mls_recovery_reset_challenge_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "native_mls_identity"("ownerId") ON UPDATE RESTRICT ON DELETE CASCADE;
ALTER TABLE "native_mls_recovery_reset_challenge" ADD CONSTRAINT "native_mls_recovery_reset_challenge_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "session"(id) ON UPDATE RESTRICT ON DELETE CASCADE;
CREATE UNIQUE INDEX "native_mls_recovery_reset_challenge_ownerId_key" ON "native_mls_recovery_reset_challenge"("ownerId");
CREATE INDEX "native_mls_recovery_reset_challenge_sessionId_idx" ON "native_mls_recovery_reset_challenge"("sessionId");

CREATE OR REPLACE FUNCTION public.incommon_guard_recovery_device() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE required BOOLEAN; owner_key TEXT;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW."recoveryBinding" IS DISTINCT FROM OLD."recoveryBinding" THEN
      RAISE EXCEPTION 'NATIVE_ACCOUNT_DEVICE_BINDING_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'NATIVE_ACCOUNT_DEVICE_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
  PERFORM id FROM public."user" WHERE id=NEW."ownerId" FOR UPDATE;
  -- A retired root can never be reused as a leaf binding key.
  PERFORM pg_advisory_xact_lock(hashtextextended('incommon:native-account-recovery-leaf:v1:'||NEW."bindingPublicKey",0));
  IF EXISTS (SELECT 1 FROM public.native_mls_account_recovery WHERE "publicKey"=NEW."bindingPublicKey") THEN
    RAISE EXCEPTION 'NATIVE_ACCOUNT_DEVICE_KEY_REUSE' USING ERRCODE='23514'; END IF;
  SELECT enabled INTO STRICT required FROM public.native_mls_account_recovery_policy WHERE id='account-recovery-v1' FOR SHARE;
  SELECT "publicKey" INTO owner_key FROM public.native_mls_account_recovery WHERE "ownerId"=NEW."ownerId" AND "retiredAt" IS NULL;
  IF ((required OR EXISTS (SELECT 1 FROM public.native_mls_account_recovery WHERE "ownerId"=NEW."ownerId")) AND owner_key IS NULL)
    OR NEW."recoveryBinding" IS DISTINCT FROM owner_key THEN
    RAISE EXCEPTION 'NATIVE_ACCOUNT_RECOVERY_REQUIRED' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.incommon_guard_account_recovery() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE prior INTEGER;
BEGIN
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.native_mls_identity WHERE "ownerId"=OLD."ownerId") THEN RETURN OLD; END IF;
  ELSIF TG_OP IN ('INSERT','UPDATE') THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'NATIVE_ACCOUNT_ROOT_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
    PERFORM id FROM public."user" WHERE id=NEW."ownerId" FOR UPDATE;
    IF TG_OP='INSERT' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('incommon:native-account-recovery-leaf:v1:'||NEW."publicKey",0));
      IF EXISTS (SELECT 1 FROM public.native_mls_device WHERE "bindingPublicKey"=NEW."publicKey") THEN
        RAISE EXCEPTION 'NATIVE_ACCOUNT_ROOT_KEY_REUSE' USING ERRCODE='23514'; END IF;
      SELECT coalesce(max(version),0) INTO prior FROM public.native_mls_account_recovery WHERE "ownerId"=NEW."ownerId";
      IF NEW."retiredAt" IS NULL AND NEW.version=prior+1 AND NOT EXISTS (
          SELECT 1 FROM public.native_mls_account_recovery WHERE "ownerId"=NEW."ownerId" AND "retiredAt" IS NULL)
        AND (prior=0 OR NOT EXISTS (SELECT 1 FROM public.native_mls_device WHERE "ownerId"=NEW."ownerId" AND "revokedAt" IS NULL))
        THEN RETURN NEW; END IF;
    ELSIF OLD."retiredAt" IS NULL AND NEW."retiredAt" IS NOT NULL
      AND (to_jsonb(NEW)-'retiredAt')=(to_jsonb(OLD)-'retiredAt')
      AND NOT EXISTS (SELECT 1 FROM public.native_mls_device WHERE "ownerId"=NEW."ownerId" AND "revokedAt" IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.native_mls_device_challenge WHERE "ownerId"=NEW."ownerId")
      THEN RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_ACCOUNT_RECOVERY_IMMUTABLE' USING ERRCODE='23514';
END $$;

-- Retiring alone is not a valid state. A committed reset always leaves one
-- new active root and preserves every previous public key as a tombstone.
CREATE FUNCTION public.incommon_require_active_account_recovery() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE uid TEXT;
BEGIN
  uid=CASE WHEN TG_OP='DELETE' THEN OLD."ownerId" ELSE NEW."ownerId" END;
  IF EXISTS (SELECT 1 FROM public.native_mls_identity WHERE "ownerId"=uid)
    AND (SELECT count(*) FROM public.native_mls_account_recovery WHERE "ownerId"=uid AND "retiredAt" IS NULL)<>1 THEN
    RAISE EXCEPTION 'NATIVE_ACCOUNT_RECOVERY_ACTIVE_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_account_recovery_active_required
  AFTER INSERT OR UPDATE OR DELETE ON public.native_mls_account_recovery
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.incommon_require_active_account_recovery();
COMMIT;
