BEGIN;
CREATE TABLE "secure_inbox_identity" (
  "mxid" TEXT NOT NULL PRIMARY KEY,
  "ownerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retiredAt" TIMESTAMP(3)
);
CREATE INDEX "secure_inbox_identity_ownerId_idx" ON "secure_inbox_identity"("ownerId");
CREATE UNIQUE INDEX "secure_inbox_one_current_owner" ON "secure_inbox_identity"("ownerId") WHERE "retiredAt" IS NULL;
ALTER TABLE "secure_inbox_identity" ADD CONSTRAINT "secure_inbox_identity_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "secure_inbox_device" (
  "bindingHash" TEXT NOT NULL PRIMARY KEY,
  "deviceId" TEXT NOT NULL,
  "mxid" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "secure_inbox_device_deviceId_key" ON "secure_inbox_device"("deviceId");
CREATE INDEX "secure_inbox_device_mxid_idx" ON "secure_inbox_device"("mxid");
ALTER TABLE "secure_inbox_device" ADD CONSTRAINT "secure_inbox_device_mxid_fkey" FOREIGN KEY ("mxid") REFERENCES "secure_inbox_identity"("mxid") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Retirement is one-way. Neither identifiers nor their owners can be relinked.
CREATE FUNCTION incommon_guard_secure_inbox_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."mxid" <> NEW."mxid" OR OLD."ownerId" <> NEW."ownerId" OR
     (OLD."retiredAt" IS NOT NULL AND NEW."retiredAt" IS DISTINCT FROM OLD."retiredAt") THEN
    RAISE EXCEPTION 'IMMUTABLE_INBOX_BINDING' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "secure_inbox_identity_immutable" BEFORE UPDATE ON "secure_inbox_identity" FOR EACH ROW EXECUTE FUNCTION incommon_guard_secure_inbox_binding();
COMMIT;
