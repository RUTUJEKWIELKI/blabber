-- business_profile already made user.username nullable. Older databases
-- created with db push may never have had the legacy session column.
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = '"session"'::regclass
      AND attname = 'impersonatedBy' AND NOT attisdropped
  ) THEN
    -- Keep the check and DDL atomic even while sessions are being written.
    LOCK TABLE "session" IN ACCESS EXCLUSIVE MODE;
    IF EXISTS (SELECT 1 FROM "session" WHERE "impersonatedBy" IS NOT NULL) THEN
      RAISE WARNING 'Retaining populated session.impersonatedBy for manual review';
    ELSE
      ALTER TABLE "session" DROP COLUMN IF EXISTS "impersonatedBy";
    END IF;
  END IF;
END
$migration$;
