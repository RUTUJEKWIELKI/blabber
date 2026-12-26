BEGIN;
ALTER TABLE "native_mls_dm_v2_envelope" ADD COLUMN "attachmentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "native_mls_dm_v2_envelope" ADD CONSTRAINT "native_media_attachment_ids_check"
  CHECK (cardinality("attachmentIds")=0 OR (kind='application' AND cardinality("attachmentIds")=1
    AND array_position("attachmentIds",NULL) IS NULL AND "attachmentIds"[1] ~ '^[A-Za-z0-9_-]{43}$'));

CREATE TABLE "native_mls_media_object" (
  "id" TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  "protocol" INTEGER NOT NULL DEFAULT 2 CHECK (protocol=2),
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 8),
  "groupId" TEXT NOT NULL CHECK ("groupId" ~ '^icmls_[a-f0-9]{32}$'),
  "rosterHash" TEXT NOT NULL CHECK ("rosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "epoch" INTEGER NOT NULL CHECK (epoch=1),
  "ownerId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "sessionId" TEXT NOT NULL,
  "reservationReceipt" TEXT NOT NULL CHECK ("reservationReceipt" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  "cipherDigest" TEXT NOT NULL CHECK ("cipherDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "size" INTEGER NOT NULL CHECK (size BETWEEN 1 AND 3145728),
  "state" TEXT NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','uploading','complete','attached','retired')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "putStartedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "eventSeq" INTEGER,
  "eventReceipt" TEXT,
  "retiredAt" TIMESTAMP(3),
  "purgeAfter" TIMESTAMP(3),
  "deletedAt" TIMESTAMP(3),
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '5 minutes'),
  CHECK (("eventSeq" IS NULL)=("eventReceipt" IS NULL)),
  CHECK ("eventSeq" IS NULL OR ("eventSeq">1 AND "eventReceipt" ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')),
  CHECK (state='retired' OR ((state='reserved')=("putStartedAt" IS NULL) AND (state IN ('complete','attached'))=("completedAt" IS NOT NULL)
    AND (state='attached')=("eventSeq" IS NOT NULL))),
  CHECK ((state='retired')=("retiredAt" IS NOT NULL) AND (state='retired')=("purgeAfter" IS NOT NULL)),
  CHECK ("purgeAfter" IS NULL OR "purgeAfter">="retiredAt"+interval '10 minutes'),
  CHECK ("deletedAt" IS NULL OR (state='retired' AND "deletedAt">="retiredAt"))
);
CREATE UNIQUE INDEX "native_media_reservation_receipt_key" ON "native_mls_media_object" ("ownerId","deviceId","reservationReceipt");
CREATE INDEX "native_media_owner_state_idx" ON "native_mls_media_object" ("ownerId",state);
CREATE INDEX "native_media_conversation_state_idx" ON "native_mls_media_object" ("conversationId",generation,state);
CREATE INDEX "native_media_purge_idx" ON "native_mls_media_object" (state,"purgeAfter");

CREATE TABLE "native_mls_media_challenge" (
  "id" TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  "ownerId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "action" TEXT NOT NULL CHECK (action IN ('mediaReserve','mediaUpload','mediaRead')),
  "origin" TEXT NOT NULL,
  "payloadDigest" TEXT NOT NULL CHECK ("payloadDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '2 minutes')
);
CREATE INDEX "native_media_challenge_owner_idx" ON "native_mls_media_challenge" ("ownerId","expiresAt");
CREATE INDEX "native_media_challenge_expiry_idx" ON "native_mls_media_challenge" ("expiresAt");

-- Keep storage references durable and immutable. No SQL row can publish an
-- attachment unless the exact inserted encrypted application event refers to
-- the same ID/scope/device/receipt; the deferred event check prevents a
-- partially bound send. A retired row is retained for cleanup, never revived.
CREATE FUNCTION incommon_guard_native_media_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'NATIVE_MEDIA_TOMBSTONE_REQUIRED' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.state<>'reserved' THEN RAISE EXCEPTION 'NATIVE_MEDIA_RESERVATION_REQUIRED' USING ERRCODE='23514'; END IF;
  ELSE
    IF (NEW.id,NEW.protocol,NEW."conversationId",NEW.generation,NEW."groupId",NEW."rosterHash",NEW.epoch,NEW."ownerId",NEW."deviceId",NEW."sessionId",NEW."reservationReceipt",NEW."cipherDigest",NEW.size,NEW."createdAt",NEW."expiresAt")
      IS DISTINCT FROM (OLD.id,OLD.protocol,OLD."conversationId",OLD.generation,OLD."groupId",OLD."rosterHash",OLD.epoch,OLD."ownerId",OLD."deviceId",OLD."sessionId",OLD."reservationReceipt",OLD."cipherDigest",OLD.size,OLD."createdAt",OLD."expiresAt")
      OR NOT ((OLD.state='reserved' AND NEW.state IN ('uploading','retired')) OR (OLD.state='uploading' AND NEW.state IN ('complete','retired'))
      OR (OLD.state='complete' AND NEW.state IN ('attached','retired')) OR (OLD.state='attached' AND NEW.state='retired') OR (OLD.state='retired' AND NEW.state='retired'))
      OR (OLD."putStartedAt" IS NOT NULL AND NEW."putStartedAt" IS DISTINCT FROM OLD."putStartedAt")
      OR (OLD."completedAt" IS NOT NULL AND NEW."completedAt" IS DISTINCT FROM OLD."completedAt")
      OR (OLD."eventSeq" IS NOT NULL AND (NEW."eventSeq",NEW."eventReceipt") IS DISTINCT FROM (OLD."eventSeq",OLD."eventReceipt"))
      OR (OLD."retiredAt" IS NOT NULL AND NEW."retiredAt" IS DISTINCT FROM OLD."retiredAt")
      OR (OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt")
      OR (NEW.state='retired' AND (NEW."putStartedAt",NEW."completedAt",NEW."eventSeq",NEW."eventReceipt") IS DISTINCT FROM (OLD."putStartedAt",OLD."completedAt",OLD."eventSeq",OLD."eventReceipt"))
      THEN RAISE EXCEPTION 'NATIVE_MEDIA_IMMUTABLE' USING ERRCODE='23514'; END IF;
  END IF;
  IF NEW.state<>'retired' AND NOT EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" g
    JOIN "native_mls_dm_v2_head" h ON h."conversationId"=g."conversationId" AND h.generation=g.generation
    WHERE g."conversationId"=NEW."conversationId" AND g.generation=NEW.generation AND g."groupId"=NEW."groupId" AND g."rosterHash"=NEW."rosterHash"
    AND g.epoch=NEW.epoch AND g.state='active' AND ((g."coordinatorOwnerId"=NEW."ownerId" AND g."coordinatorDeviceId"=NEW."deviceId")
      OR (g."peerOwnerId"=NEW."ownerId" AND g."peerDeviceId"=NEW."deviceId"))) THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_SCOPE_CLOSED' USING ERRCODE='23514';
  END IF;
  IF NEW.state='attached' AND NOT EXISTS (SELECT 1 FROM "native_mls_dm_v2_envelope" e
    WHERE e."conversationId"=NEW."conversationId" AND e.generation=NEW.generation AND e.seq=NEW."eventSeq" AND e."deviceId"=NEW."deviceId"
    AND e.receipt=NEW."eventReceipt" AND e.kind='application' AND e."attachmentIds"=ARRAY[NEW.id]) THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_EVENT_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_media_object_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_media_object" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_media_object();
CREATE FUNCTION incommon_check_native_media_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF cardinality(NEW."attachmentIds")=1 AND NOT EXISTS (SELECT 1 FROM "native_mls_media_object" m
    WHERE m.id=NEW."attachmentIds"[1] AND m."conversationId"=NEW."conversationId" AND m.generation=NEW.generation
    AND m."deviceId"=NEW."deviceId" AND m."eventSeq"=NEW.seq AND m."eventReceipt"=NEW.receipt AND m.state='attached') THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_BINDING_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER native_media_event_binding AFTER INSERT ON "native_mls_dm_v2_envelope" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_check_native_media_binding();

-- Scope invalidation happens under the native generation/device/membership
-- lock. No storage request runs in a database trigger. Retain the immutable
-- object key and wait beyond the bounded PUT deadline before asynchronous GC.
CREATE FUNCTION incommon_retire_native_media() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE retired TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF TG_OP='DELETE' OR (OLD.state<>'invalidated' AND NEW.state='invalidated') THEN
    UPDATE "native_mls_media_object" SET state='retired',"retiredAt"=retired,"purgeAfter"=retired+interval '10 minutes'
      WHERE protocol=2 AND "conversationId"=OLD."conversationId" AND generation=OLD.generation AND state<>'retired';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER native_media_generation_retire AFTER UPDATE OF state OR DELETE ON "native_mls_dm_v2_generation" FOR EACH ROW EXECUTE FUNCTION incommon_retire_native_media();
COMMIT;
