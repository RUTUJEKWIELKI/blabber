-- Test-only native MLS paired restart candidate. No ordinary plaintext fence.
BEGIN;
CREATE TABLE "native_mls_dm_v2_head" (
  "conversationId" TEXT PRIMARY KEY,
  "generation" INTEGER NOT NULL CHECK ("generation" BETWEEN 1 AND 8),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "native_mls_dm_v2_head" ADD CONSTRAINT "native_mls_dm_v2_head_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_v2_generation" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL CHECK ("generation" BETWEEN 1 AND 8),
  "groupId" TEXT NOT NULL CHECK ("groupId" ~ '^icmls_[0-9a-f]{32}$'),
  "previousGeneration" INTEGER,
  "previousGroupId" TEXT CHECK ("previousGroupId" ~ '^icmls_[0-9a-f]{32}$'),
  "previousRosterHash" TEXT CHECK ("previousRosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "coordinatorOwnerId" TEXT NOT NULL,
  "coordinatorDeviceId" TEXT NOT NULL CHECK ("coordinatorDeviceId" ~ '^[0-9a-f]{16}$'),
  "peerOwnerId" TEXT NOT NULL,
  "peerDeviceId" TEXT NOT NULL CHECK ("peerDeviceId" ~ '^[0-9a-f]{16}$'),
  "rosterHash" TEXT NOT NULL CHECK ("rosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "transitionReceipt" TEXT NOT NULL CHECK ("transitionReceipt" ~ '^[0-9a-f-]{36}$'),
  "requestPayload" TEXT NOT NULL CHECK (octet_length("requestPayload") BETWEEN 1 AND 1024),
  "requestPayloadDigest" TEXT NOT NULL CHECK ("requestPayloadDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "requestTranscript" TEXT NOT NULL CHECK (octet_length("requestTranscript") BETWEEN 1 AND 4096),
  "requestSignature" TEXT NOT NULL CHECK ("requestSignature" ~ '^[A-Za-z0-9_-]{86}$'),
  "state" TEXT NOT NULL DEFAULT 'pending' CHECK ("state" IN ('pending','quarantined','active','invalidated')),
  "epoch" INTEGER NOT NULL DEFAULT 0 CHECK ("epoch" IN (0,1)),
  "seq" INTEGER NOT NULL DEFAULT 0 CHECK ("seq" BETWEEN 0 AND 512),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("conversationId","generation"),
  CHECK ("coordinatorOwnerId" <> "peerOwnerId" AND "coordinatorDeviceId" <> "peerDeviceId"),
  CHECK (("generation"=1 AND "previousGeneration" IS NULL AND "previousGroupId" IS NULL AND "previousRosterHash" IS NULL) OR
    ("generation">1 AND "previousGeneration" IS NOT NULL AND "previousGeneration"="generation"-1 AND "previousGroupId" IS NOT NULL AND "previousGroupId"<>"groupId" AND "previousRosterHash" IS NOT NULL)),
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '30 minutes'),
  CHECK (("state"='pending' AND "epoch"=0 AND "seq"=0) OR ("state" IN ('quarantined','active') AND "epoch"=1 AND "seq">=1) OR "state"='invalidated')
);
CREATE UNIQUE INDEX "native_mls_dm_v2_generation_groupId_key" ON "native_mls_dm_v2_generation"("groupId");
CREATE UNIQUE INDEX "native_mls_dm_v2_generation_transition_key" ON "native_mls_dm_v2_generation"("conversationId","transitionReceipt");
CREATE INDEX "native_mls_dm_v2_generation_coordinatorDeviceId_idx" ON "native_mls_dm_v2_generation"("coordinatorDeviceId");
CREATE INDEX "native_mls_dm_v2_generation_peerDeviceId_idx" ON "native_mls_dm_v2_generation"("peerDeviceId");
CREATE INDEX "native_mls_dm_v2_generation_coordinatorOwnerId_idx" ON "native_mls_dm_v2_generation"("coordinatorOwnerId");
CREATE INDEX "native_mls_dm_v2_generation_peerOwnerId_idx" ON "native_mls_dm_v2_generation"("peerOwnerId");
ALTER TABLE "native_mls_dm_v2_generation" ADD CONSTRAINT "native_mls_dm_v2_generation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_v2_approval" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "action" TEXT NOT NULL CHECK ("action" IN ('consent','confirm')),
  "payload" TEXT NOT NULL CHECK (octet_length("payload") BETWEEN 1 AND 1024),
  "transcript" TEXT NOT NULL CHECK (octet_length("transcript") BETWEEN 1 AND 4096),
  "signature" TEXT NOT NULL CHECK ("signature" ~ '^[A-Za-z0-9_-]{86}$'),
  PRIMARY KEY ("conversationId","generation","deviceId","action")
);
ALTER TABLE "native_mls_dm_v2_approval" ADD CONSTRAINT "native_mls_dm_v2_approval_conversationId_generation_fkey" FOREIGN KEY ("conversationId","generation") REFERENCES "native_mls_dm_v2_generation"("conversationId","generation") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_v2_package" (
  "digest" TEXT PRIMARY KEY CHECK ("digest" ~ '^[A-Za-z0-9_-]{43}$'),
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "bytes" TEXT NOT NULL CHECK (octet_length("bytes") BETWEEN 1 AND 87382),
  "signature" TEXT NOT NULL CHECK ("signature" ~ '^[A-Za-z0-9_-]{86}$'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "native_mls_dm_v2_package_conversationId_generation_key" ON "native_mls_dm_v2_package"("conversationId","generation");
CREATE INDEX "native_mls_dm_v2_package_deviceId_idx" ON "native_mls_dm_v2_package"("deviceId");
ALTER TABLE "native_mls_dm_v2_package" ADD CONSTRAINT "native_mls_dm_v2_package_conversationId_generation_fkey" FOREIGN KEY ("conversationId","generation") REFERENCES "native_mls_dm_v2_generation"("conversationId","generation") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_v2_envelope" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "seq" INTEGER NOT NULL CHECK ("seq" BETWEEN 1 AND 512),
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "receipt" TEXT NOT NULL CHECK ("receipt" ~ '^[0-9a-f-]{36}$'),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('commit','application')),
  "bytes" TEXT NOT NULL CHECK (octet_length("bytes") BETWEEN 1 AND 87382),
  "welcome" TEXT CHECK (octet_length("welcome") BETWEEN 1 AND 87382),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("conversationId","generation","seq"),
  CHECK (("kind"='commit' AND "seq"=1 AND "welcome" IS NOT NULL) OR ("kind"='application' AND "seq">1 AND "welcome" IS NULL))
);
CREATE UNIQUE INDEX "native_mls_dm_v2_envelope_conversationId_deviceId_receipt_key" ON "native_mls_dm_v2_envelope"("conversationId","deviceId","receipt");
ALTER TABLE "native_mls_dm_v2_envelope" ADD CONSTRAINT "native_mls_dm_v2_envelope_conversationId_generation_fkey" FOREIGN KEY ("conversationId","generation") REFERENCES "native_mls_dm_v2_generation"("conversationId","generation") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_v2_challenge" (
  "id" TEXT PRIMARY KEY CHECK ("id" ~ '^[A-Za-z0-9_-]{43}$'),
  "deviceId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "action" TEXT NOT NULL CHECK ("action" IN ('status','request','consent','publishPackage','claimPackage','commit','read','confirm','send')),
  "origin" TEXT NOT NULL CHECK (char_length("origin") BETWEEN 1 AND 512),
  "payloadDigest" TEXT NOT NULL CHECK ("payloadDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '2 minutes')
);
CREATE INDEX "native_mls_dm_v2_challenge_deviceId_expiresAt_idx" ON "native_mls_dm_v2_challenge"("deviceId","expiresAt");
CREATE INDEX "native_mls_dm_v2_challenge_sessionId_idx" ON "native_mls_dm_v2_challenge"("sessionId");
CREATE INDEX "native_mls_dm_v2_challenge_conversationId_idx" ON "native_mls_dm_v2_challenge"("conversationId");
ALTER TABLE "native_mls_dm_v2_challenge" ADD CONSTRAINT "native_mls_dm_v2_challenge_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "native_mls_device"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_dm_v2_challenge" ADD CONSTRAINT "native_mls_dm_v2_challenge_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_dm_v2_challenge" ADD CONSTRAINT "native_mls_dm_v2_challenge_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Atomically reserve every exact package digest across both versions, even if a
-- device/conversation is later deleted. Pilot only: retention/quota review before rollout.
CREATE TABLE "native_mls_package_digest" (
  "digest" TEXT PRIMARY KEY CHECK ("digest" ~ '^[A-Za-z0-9_-]{43}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "native_mls_package_digest" ("digest") SELECT "digest" FROM "native_mls_dm_package";
CREATE FUNCTION incommon_reserve_native_package_digest() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "native_mls_package_digest" ("digest") VALUES (NEW.digest);
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_v1_digest_once BEFORE INSERT ON "native_mls_dm_package" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_package_digest();
CREATE TRIGGER native_dm_v2_digest_once BEFORE INSERT ON "native_mls_dm_v2_package" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_package_digest();

-- Reserve a v1 predecessor before its legacy device FK can cascade-delete the
-- delivery row; conversation deletion remains allowed. Rows deleted before this
-- migration cannot be reconstructed, so clients also enforce their own watermark.
CREATE TABLE "native_mls_dm_v1_predecessor" (
  "conversationId" TEXT PRIMARY KEY,
  "generation" INTEGER NOT NULL CHECK ("generation"=1),
  "groupId" TEXT NOT NULL CHECK ("groupId" ~ '^icmls_[0-9a-f]{32}$'),
  "rosterHash" TEXT NOT NULL CHECK ("rosterHash" ~ '^[A-Za-z0-9_-]{43}$')
);
CREATE UNIQUE INDEX "native_mls_dm_v1_predecessor_groupId_key" ON "native_mls_dm_v1_predecessor"("groupId");
ALTER TABLE "native_mls_dm_v1_predecessor" ADD CONSTRAINT "native_mls_dm_v1_predecessor_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
INSERT INTO "native_mls_dm_v1_predecessor" ("conversationId",generation,"groupId","rosterHash")
  SELECT "conversationId",generation,"groupId","rosterHash" FROM "native_mls_dm_generation";
CREATE FUNCTION incommon_guard_native_dm_v1_predecessor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' OR EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_DM_V1_PREDECESSOR_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER native_dm_v1_predecessor_guard BEFORE UPDATE OR DELETE ON "native_mls_dm_v1_predecessor" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_v1_predecessor();
CREATE FUNCTION incommon_reserve_native_dm_v1_predecessor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A stale v1 server binary must not allocate a competing native group even
  -- after a rollback. Same parent lock as both current versions.
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_dm_v2_head" WHERE "conversationId"=NEW."conversationId") OR
    EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" WHERE "conversationId"=NEW."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_DM_V1_FENCED' USING ERRCODE='23514';
  END IF;
  INSERT INTO "native_mls_dm_v1_predecessor" ("conversationId",generation,"groupId","rosterHash")
    VALUES (NEW."conversationId",NEW.generation,NEW."groupId",NEW."rosterHash");
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_v1_predecessor_once BEFORE INSERT ON "native_mls_dm_generation" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_dm_v1_predecessor();

-- Group IDs also share a unique cross-version reservation. These opaque tombstones
-- are deliberately not garbage-collected in the bounded nonproduction pilot.
CREATE TABLE "native_mls_group_id" (
  "groupId" TEXT PRIMARY KEY CHECK ("groupId" ~ '^icmls_[0-9a-f]{32}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "native_mls_group_id" ("groupId") SELECT "groupId" FROM "native_mls_dm_generation";
CREATE FUNCTION incommon_reserve_native_group_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "native_mls_group_id" ("groupId") VALUES (NEW."groupId"); RETURN NEW;
END $$;
CREATE TRIGGER native_dm_v1_group_id_once BEFORE INSERT ON "native_mls_dm_generation" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_group_id();
CREATE TRIGGER native_dm_v2_group_id_once BEFORE INSERT ON "native_mls_dm_v2_generation" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_group_id();
CREATE FUNCTION incommon_guard_native_digest_tombstone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'NATIVE_DM_TOMBSTONE_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_dm_package_digest_guard BEFORE UPDATE OR DELETE ON "native_mls_package_digest" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_digest_tombstone();
CREATE TRIGGER native_dm_group_id_guard BEFORE UPDATE OR DELETE ON "native_mls_group_id" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_digest_tombstone();

-- Immutable generation identity and one-way transitions. A successor must name
-- the exact terminal head, including a preceding v1 candidate if it existed.
CREATE FUNCTION incommon_guard_native_dm_v2_generation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_row RECORD;
DECLARE head_generation INTEGER;
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    SELECT generation INTO head_generation FROM "native_mls_dm_v2_head" WHERE "conversationId"=NEW."conversationId" FOR UPDATE;
    IF FOUND THEN
      SELECT generation,"groupId","rosterHash",state INTO previous_row FROM "native_mls_dm_v2_generation"
        WHERE "conversationId"=NEW."conversationId" AND generation=head_generation FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_DM_V2_HEAD_MISSING' USING ERRCODE='23514'; END IF;
    ELSE
      SELECT generation,"groupId","rosterHash",state INTO previous_row FROM "native_mls_dm_generation"
        WHERE "conversationId"=NEW."conversationId" FOR UPDATE;
      IF NOT FOUND THEN
        SELECT generation,"groupId","rosterHash",'invalidated'::text AS state INTO previous_row FROM "native_mls_dm_v1_predecessor"
          WHERE "conversationId"=NEW."conversationId" FOR SHARE;
      END IF;
    END IF;
    IF FOUND THEN
      IF previous_row.state<>'invalidated' OR (NEW."previousGeneration",NEW."previousGroupId",NEW."previousRosterHash")
        IS DISTINCT FROM (previous_row.generation,previous_row."groupId",previous_row."rosterHash") THEN
        RAISE EXCEPTION 'NATIVE_DM_V2_PREDECESSOR' USING ERRCODE='23514';
      END IF;
    ELSIF NEW.generation<>1 THEN
      RAISE EXCEPTION 'NATIVE_DM_V2_PREDECESSOR' USING ERRCODE='23514';
    END IF;
    IF NEW.state<>'pending' OR EXISTS (SELECT 1 FROM "native_mls_dm_generation" WHERE "groupId"=NEW."groupId") THEN
      RAISE EXCEPTION 'NATIVE_DM_V2_GROUP_ID' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_DM_V2_GENERATION_TOMBSTONE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW."conversationId",NEW.generation,NEW."groupId",NEW."previousGeneration",NEW."previousGroupId",NEW."previousRosterHash",
      NEW."coordinatorOwnerId",NEW."coordinatorDeviceId",NEW."peerOwnerId",NEW."peerDeviceId",NEW."rosterHash",NEW."transitionReceipt",
      NEW."requestPayload",NEW."requestPayloadDigest",NEW."requestTranscript",NEW."requestSignature",NEW."createdAt",NEW."expiresAt")
    IS DISTINCT FROM (OLD."conversationId",OLD.generation,OLD."groupId",OLD."previousGeneration",OLD."previousGroupId",OLD."previousRosterHash",
      OLD."coordinatorOwnerId",OLD."coordinatorDeviceId",OLD."peerOwnerId",OLD."peerDeviceId",OLD."rosterHash",OLD."transitionReceipt",
      OLD."requestPayload",OLD."requestPayloadDigest",OLD."requestTranscript",OLD."requestSignature",OLD."createdAt",OLD."expiresAt")
    OR (OLD.state='invalidated' AND NEW IS DISTINCT FROM OLD)
    OR (OLD.state='active' AND NEW.state NOT IN ('active','invalidated'))
    OR (OLD.state='pending' AND NEW.state NOT IN ('pending','quarantined','invalidated'))
    OR (OLD.state='quarantined' AND NEW.state NOT IN ('quarantined','active','invalidated'))
    OR (NEW.state='invalidated' AND (NEW.seq,NEW.epoch) IS DISTINCT FROM (OLD.seq,OLD.epoch))
    OR NEW.seq<OLD.seq OR NEW.seq>OLD.seq+1 OR NEW.epoch<OLD.epoch THEN
    RAISE EXCEPTION 'NATIVE_DM_V2_GENERATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_v2_generation_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_dm_v2_generation" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_v2_generation();

CREATE FUNCTION incommon_guard_native_dm_v2_head() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_DM_V2_HEAD_TOMBSTONE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND (NEW."conversationId"<>OLD."conversationId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.generation<>OLD.generation+1) THEN
    RAISE EXCEPTION 'NATIVE_DM_V2_HEAD_MONOTONIC' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation AND state='pending') THEN
    RAISE EXCEPTION 'NATIVE_DM_V2_HEAD_TARGET' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NOT EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" WHERE "conversationId"=OLD."conversationId" AND generation=OLD.generation AND state='invalidated') THEN
    RAISE EXCEPTION 'NATIVE_DM_V2_HEAD_PREDECESSOR' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_v2_head_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_dm_v2_head" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_v2_head();

-- Allocation and head advance are one transaction; reject orphan generations at
-- COMMIT even if a stale maintenance path attempts only the INSERT.
CREATE FUNCTION incommon_require_native_dm_v2_head() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "conversation" WHERE id=NEW."conversationId") AND NOT EXISTS
    (SELECT 1 FROM "native_mls_dm_v2_head" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation) THEN
    RAISE EXCEPTION 'NATIVE_DM_V2_HEAD_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_dm_v2_head_required AFTER INSERT ON "native_mls_dm_v2_generation" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION incommon_require_native_dm_v2_head();

-- Historical proof/opaque envelope rows cannot be changed in place. Package
-- claim is the sole one-way mutation; it never resets or extends its expiry.
CREATE FUNCTION incommon_guard_native_dm_v2_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" WHERE "conversationId"=OLD."conversationId" AND generation=OLD.generation) THEN
      RAISE EXCEPTION 'NATIVE_DM_V2_RECORD_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_TABLE_NAME='native_mls_dm_v2_package' THEN
    IF OLD."claimedAt" IS NULL AND NEW."claimedAt" IS NOT NULL AND NEW."claimedAt"<OLD."expiresAt" AND
      (to_jsonb(NEW)-'claimedAt')=(to_jsonb(OLD)-'claimedAt') THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_DM_V2_RECORD_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_dm_v2_approval_guard BEFORE UPDATE OR DELETE ON "native_mls_dm_v2_approval" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_v2_record();
CREATE TRIGGER native_dm_v2_package_guard BEFORE UPDATE OR DELETE ON "native_mls_dm_v2_package" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_v2_record();
CREATE TRIGGER native_dm_v2_envelope_guard BEFORE UPDATE OR DELETE ON "native_mls_dm_v2_envelope" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_v2_record();


-- Extend the existing conservative invalidation paths. Owner/pair lifecycle
-- locks intentionally use NO KEY UPDATE, which conflicts with native admission
-- FOR UPDATE but not unrelated FK KEY SHARE (e.g. the Matrix relay enrollment).
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD."conversationId",OLD."userId",OLD.status,OLD.role)
    IS NOT DISTINCT FROM (NEW."conversationId",NEW."userId",NEW.status,NEW.role) THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=OLD."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=OLD."conversationId" AND state<>'invalidated';
  END IF;
  IF TG_OP<>'DELETE' THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.type,OLD."isPublic",OLD."spaceId",OLD."plaintextWritesClosed") IS DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId",NEW."plaintextWritesClosed") THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."revokedAt" IS NOT NULL AND OLD."revokedAt" IS NULL THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE (NEW.id="coordinatorDeviceId" OR NEW.id="peerDeviceId") AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE (NEW.id="coordinatorDeviceId" OR NEW.id="peerDeviceId") AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION incommon_invalidate_native_dm_v2_deleted_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE (OLD.id="coordinatorDeviceId" OR OLD.id="peerDeviceId") AND state<>'invalidated';
  RETURN OLD;
END $$;
CREATE TRIGGER native_dm_v2_device_deleted BEFORE DELETE ON "native_mls_device" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_v2_deleted_device();
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_owner(owner_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id=owner_id FOR NO KEY UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated'
    WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_device" d WHERE d."ownerId"=owner_id AND d.id IN (g."coordinatorDeviceId",g."peerDeviceId"));
  UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE state<>'invalidated' AND ("coordinatorOwnerId"=owner_id OR "peerOwnerId"=owner_id);
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_pair(a TEXT,b TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id IN (a,b) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated' FROM "native_mls_device" x,"native_mls_device" y
    WHERE g.state<>'invalidated' AND x.id=g."coordinatorDeviceId" AND y.id=g."peerDeviceId"
      AND ((x."ownerId"=a AND y."ownerId"=b) OR (x."ownerId"=b AND y."ownerId"=a));
  UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE state<>'invalidated' AND
    (("coordinatorOwnerId"=a AND "peerOwnerId"=b) OR ("coordinatorOwnerId"=b AND "peerOwnerId"=a));
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='pending' THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
COMMIT;
