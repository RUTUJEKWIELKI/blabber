BEGIN;
ALTER TABLE "native_mls_v3_envelope" ADD COLUMN "attachmentIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "native_mls_v3_envelope" ADD CONSTRAINT "native_group_media_attachment_ids_check"
  CHECK (cardinality("attachmentIds")=0 OR (kind='application' AND cardinality("attachmentIds")=1
    AND array_position("attachmentIds",NULL) IS NULL AND "attachmentIds"[1] ~ '^[A-Za-z0-9_-]{43}$'));
ALTER TABLE "native_mls_media_object" DROP CONSTRAINT "native_mls_media_object_protocol_check";
ALTER TABLE "native_mls_media_object" ADD CONSTRAINT "native_media_protocol_check" CHECK (protocol IN (2,3));
ALTER TABLE "native_mls_media_challenge" ADD COLUMN "protocol" INTEGER NOT NULL DEFAULT 2 CHECK (protocol IN (2,3));
-- Existing V2 keys and immutable receipts remain compatible; a V3 generation
-- and a V3 signed action have separate authority and storage namespaces.
CREATE OR REPLACE FUNCTION incommon_guard_native_media_object() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF NEW.state<>'retired' AND NOT (
    (NEW.protocol=2 AND EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" g
      JOIN "native_mls_dm_v2_head" h ON h."conversationId"=g."conversationId" AND h.generation=g.generation
      WHERE g."conversationId"=NEW."conversationId" AND g.generation=NEW.generation AND g."groupId"=NEW."groupId" AND g."rosterHash"=NEW."rosterHash"
      AND g.epoch=NEW.epoch AND g.state='active' AND ((g."coordinatorOwnerId"=NEW."ownerId" AND g."coordinatorDeviceId"=NEW."deviceId")
        OR (g."peerOwnerId"=NEW."ownerId" AND g."peerDeviceId"=NEW."deviceId"))))
    OR (NEW.protocol=3 AND EXISTS (SELECT 1 FROM "native_mls_v3_generation" g
      JOIN "native_mls_v3_head" h ON h."conversationId"=g."conversationId" AND h.generation=g.generation
      JOIN "native_mls_v3_member" m ON m."conversationId"=g."conversationId" AND m.generation=g.generation
      WHERE g."conversationId"=NEW."conversationId" AND g.generation=NEW.generation AND g."groupId"=NEW."groupId" AND g."rosterHash"=NEW."rosterHash"
      AND g.epoch=NEW.epoch AND g.state='active' AND m."ownerId"=NEW."ownerId" AND m."deviceId"=NEW."deviceId"))) THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_SCOPE_CLOSED' USING ERRCODE='23514';
  END IF;
  IF NEW.state='attached' AND NOT (
    (NEW.protocol=2 AND EXISTS (SELECT 1 FROM "native_mls_dm_v2_envelope" e
      WHERE e."conversationId"=NEW."conversationId" AND e.generation=NEW.generation AND e.seq=NEW."eventSeq" AND e."deviceId"=NEW."deviceId"
      AND e.receipt=NEW."eventReceipt" AND e.kind='application' AND e."attachmentIds"=ARRAY[NEW.id]))
    OR (NEW.protocol=3 AND EXISTS (SELECT 1 FROM "native_mls_v3_envelope" e
      WHERE e."conversationId"=NEW."conversationId" AND e.generation=NEW.generation AND e.seq=NEW."eventSeq" AND e."deviceId"=NEW."deviceId"
      AND e.receipt=NEW."eventReceipt" AND e.kind='application' AND e."attachmentIds"=ARRAY[NEW.id]))) THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_EVENT_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_check_native_media_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF cardinality(NEW."attachmentIds")=1 AND NOT EXISTS (SELECT 1 FROM "native_mls_media_object" m
    WHERE m.protocol=2 AND m.id=NEW."attachmentIds"[1] AND m."conversationId"=NEW."conversationId" AND m.generation=NEW.generation
    AND m."deviceId"=NEW."deviceId" AND m."eventSeq"=NEW.seq AND m."eventReceipt"=NEW.receipt AND m.state='attached') THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_BINDING_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION incommon_check_native_group_media_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF cardinality(NEW."attachmentIds")=1 AND NOT EXISTS (SELECT 1 FROM "native_mls_media_object" m
    WHERE m.protocol=3 AND m.id=NEW."attachmentIds"[1] AND m."conversationId"=NEW."conversationId" AND m.generation=NEW.generation
    AND m."deviceId"=NEW."deviceId" AND m."eventSeq"=NEW.seq AND m."eventReceipt"=NEW.receipt AND m.state='attached') THEN
    RAISE EXCEPTION 'NATIVE_MEDIA_BINDING_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER native_group_media_event_binding AFTER INSERT ON "native_mls_v3_envelope" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_check_native_group_media_binding();
CREATE FUNCTION incommon_retire_native_group_media() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE retired TIMESTAMP(3) := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF TG_OP='DELETE' OR (OLD.state<>'invalidated' AND NEW.state='invalidated') THEN
    UPDATE "native_mls_media_object" SET state='retired',"retiredAt"=retired,"purgeAfter"=retired+interval '10 minutes'
      WHERE protocol=3 AND "conversationId"=OLD."conversationId" AND generation=OLD.generation AND state<>'retired';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER native_group_media_generation_retire AFTER UPDATE OF state OR DELETE ON "native_mls_v3_generation" FOR EACH ROW EXECUTE FUNCTION incommon_retire_native_group_media();
COMMIT;
