BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;

-- Independent, reversible permission. Existing text consents, conversations and
-- objects are neither read nor reinterpreted by this migration.
CREATE TABLE "native_mls_production_file_grant_v1" (
  "ownerId" text PRIMARY KEY,
  "enabled" boolean NOT NULL,
  "revision" bigint NOT NULL DEFAULT 1 CHECK (revision>0),
  "changedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "native_mls_production_file_grant_v1" ADD CONSTRAINT "native_mls_production_file_grant_v1_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

ALTER TABLE "native_mls_media_challenge" ADD COLUMN "fileGrantTag" text CHECK ("fileGrantTag" IS NULL OR (protocol=3 AND "fileGrantTag" ~ '^[A-Za-z0-9_-]{43}$'));

-- Hosted encrypted bytes never enter the public media namespace. A NULL slot
-- reserves metadata.size in the installation budget before storage I/O. Slot
-- creation, but not payload allocation, occurs in the reservation transaction.
CREATE TABLE "native_mls_production_file_slot_v1" (
  "id" text PRIMARY KEY,
  "fileGrantTag" text NOT NULL CHECK ("fileGrantTag" ~ '^[A-Za-z0-9_-]{43}$'),
  "ciphertext" bytea CHECK (octet_length(ciphertext) BETWEEN 1 AND 3145728)
);
ALTER TABLE "native_mls_production_file_slot_v1" ADD CONSTRAINT "native_mls_production_file_slot_v1_id_fkey" FOREIGN KEY ("id") REFERENCES "native_mls_media_object"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION public.incommon_native_file_slot_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE m public.native_mls_media_object%ROWTYPE;
BEGIN
  SELECT * INTO m FROM public.native_mls_media_object WHERE id=NEW.id FOR UPDATE;
  IF NOT FOUND OR m.protocol<>3 OR m.size NOT BETWEEN 1 AND 3145728 OR
     (TG_OP='INSERT' AND (m.state<>'reserved' OR NEW.ciphertext IS NOT NULL)) OR
     (TG_OP='UPDATE' AND (OLD.id<>NEW.id OR OLD."fileGrantTag"<>NEW."fileGrantTag" OR OLD.ciphertext IS NOT NULL OR NEW.ciphertext IS NULL OR
       octet_length(NEW.ciphertext)<>m.size OR m.state<>'uploading' OR
       m."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC')) THEN
    RAISE EXCEPTION 'INVALID_NATIVE_FILE_SLOT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_file_slot_guard BEFORE INSERT OR UPDATE ON public.native_mls_production_file_slot_v1
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_file_slot_guard_v1();

-- A revoked generation or timed-out transfer retires the DB bytes in the same
-- transaction. No jobs, credentialed bucket, or public URLs are necessary.
-- Unrelated/local S3 objects still follow their separate delayed cleanup.
CREATE FUNCTION public.incommon_native_retire_file_slot_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  DELETE FROM public.native_mls_production_file_slot_v1 WHERE id=OLD.id;
  IF FOUND THEN NEW."deletedAt":=NEW."retiredAt"; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_file_slot_retired BEFORE UPDATE OF state ON public.native_mls_media_object
  FOR EACH ROW WHEN (OLD.state<>'retired' AND NEW.state='retired')
  EXECUTE FUNCTION public.incommon_native_retire_file_slot_v1();
COMMIT;
