-- Optional local pilot: opaque account history archive, not MLS key recovery.
BEGIN;
CREATE TABLE "native_mls_history_archive" (
  "ownerId" TEXT PRIMARY KEY,
  "revision" INTEGER NOT NULL CHECK ("revision" BETWEEN 1 AND 1000000000),
  "ciphertext" BYTEA CHECK ("ciphertext" IS NULL OR octet_length("ciphertext") BETWEEN 42 AND 557056),
  "lastReceipt" TEXT NOT NULL CHECK ("lastReceipt" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  "lastAction" TEXT NOT NULL CHECK ("lastAction" IN ('save','delete')),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("lastAction"='save' AND "ciphertext" IS NOT NULL) OR ("lastAction"='delete' AND "ciphertext" IS NULL))
);
ALTER TABLE "native_mls_history_archive" ADD CONSTRAINT "native_mls_history_archive_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
-- Keep the last revision after a user deletes the opaque bytes. A stale
-- request must not be able to recreate an earlier backup or rewind its state.
CREATE FUNCTION incommon_guard_native_mls_history_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "user" WHERE id=OLD."ownerId") THEN
      RAISE EXCEPTION 'NATIVE_HISTORY_ARCHIVE_TOMBSTONE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='INSERT' AND NEW."revision"<>1 THEN
    RAISE EXCEPTION 'NATIVE_HISTORY_ARCHIVE_REVISION' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND (NEW."ownerId"<>OLD."ownerId" OR NEW."revision"<>OLD."revision"+1 OR NEW."lastReceipt"=OLD."lastReceipt") THEN
    RAISE EXCEPTION 'NATIVE_HISTORY_ARCHIVE_REVISION' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_mls_history_archive_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_history_archive"
FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_mls_history_archive();
COMMIT;
