BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;

-- A public account authorization key. It is not a message key, a backup of
-- MLS state, a peer-verification mark, or authorization to trust another device.
CREATE TABLE "native_mls_account_recovery" (
  "ownerId" TEXT PRIMARY KEY,
  "publicKey" TEXT NOT NULL CHECK ("publicKey" ~ '^[A-Za-z0-9_-]{87}$'),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version=1),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "native_mls_account_recovery" ADD CONSTRAINT "native_mls_account_recovery_ownerId_fkey"
  FOREIGN KEY ("ownerId") REFERENCES "native_mls_identity"("ownerId") ON UPDATE RESTRICT ON DELETE CASCADE;
CREATE UNIQUE INDEX "native_mls_account_recovery_publicKey_key" ON "native_mls_account_recovery"("publicKey");

CREATE TABLE "native_mls_account_recovery_policy" (
  id TEXT PRIMARY KEY CHECK (id='account-recovery-v1'),
  enabled BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO native_mls_account_recovery_policy(id) VALUES ('account-recovery-v1');

ALTER TABLE "native_mls_device" ADD COLUMN "recoveryBinding" TEXT;
-- An unmodified application binary cannot enroll a new device without the
-- recovery co-signature after rollout or after the owner has opted in. The
-- co-signature is checked inside the same API transaction as this insert.
-- Existing devices/peers/rooms and history are never rewritten.
CREATE FUNCTION public.incommon_guard_recovery_device() RETURNS trigger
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
  SELECT enabled INTO STRICT required FROM public.native_mls_account_recovery_policy WHERE id='account-recovery-v1' FOR SHARE;
  SELECT "publicKey" INTO owner_key FROM public.native_mls_account_recovery WHERE "ownerId"=NEW."ownerId";
  IF (required AND owner_key IS NULL) OR NEW."recoveryBinding" IS DISTINCT FROM owner_key THEN
    RAISE EXCEPTION 'NATIVE_ACCOUNT_RECOVERY_REQUIRED' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_account_recovery_device_guard BEFORE INSERT OR UPDATE OF "recoveryBinding" ON native_mls_device
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_recovery_device();

-- Root replacement/reset is intentionally unavailable. Real account deletion
-- may cascade; deleting the root of a live identity is not a reset mechanism.
CREATE FUNCTION public.incommon_guard_account_recovery() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'NATIVE_ACCOUNT_ROOT_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
    PERFORM id FROM public."user" WHERE id=NEW."ownerId" FOR UPDATE;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.native_mls_identity WHERE "ownerId"=OLD."ownerId") THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_ACCOUNT_RECOVERY_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_account_recovery_guard BEFORE INSERT OR UPDATE OR DELETE ON native_mls_account_recovery
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_account_recovery();
CREATE TRIGGER native_account_recovery_no_truncate BEFORE TRUNCATE ON native_mls_account_recovery
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_guard_account_recovery();

CREATE FUNCTION public.incommon_guard_account_recovery_policy() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.id=OLD.id THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_ACCOUNT_RECOVERY_POLICY_SINGLETON' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_account_recovery_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON native_mls_account_recovery_policy
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_account_recovery_policy();
CREATE TRIGGER native_account_recovery_policy_no_truncate BEFORE TRUNCATE ON native_mls_account_recovery_policy
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_guard_account_recovery_policy();
COMMIT;
