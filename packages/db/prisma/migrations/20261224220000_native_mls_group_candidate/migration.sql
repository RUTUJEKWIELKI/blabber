-- Local-only native MLS group and explicit multi-device roster. No ordinary plaintext fence.
BEGIN;
CREATE TABLE "native_mls_v3_head" (
  "conversationId" TEXT PRIMARY KEY,
  "generation" INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 8),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "native_mls_v3_head" ADD CONSTRAINT "native_mls_v3_head_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_v3_generation" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 8),
  "groupId" TEXT NOT NULL CHECK ("groupId" ~ '^icmls_[0-9a-f]{32}$'),
  "previousGeneration" INTEGER,
  "previousGroupId" TEXT CHECK ("previousGroupId" ~ '^icmls_[0-9a-f]{32}$'),
  "previousRosterHash" TEXT CHECK ("previousRosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "coordinatorOwnerId" TEXT NOT NULL,
  "coordinatorDeviceId" TEXT NOT NULL CHECK ("coordinatorDeviceId" ~ '^[0-9a-f]{16}$'),
  "ownerCount" INTEGER NOT NULL CHECK ("ownerCount" BETWEEN 2 AND 4),
  "leafCount" INTEGER NOT NULL CHECK ("leafCount" BETWEEN 2 AND 8),
  "rosterHash" TEXT NOT NULL CHECK ("rosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "transitionReceipt" TEXT NOT NULL CHECK ("transitionReceipt" ~ '^[0-9a-f-]{36}$'),
  "requestPayload" TEXT NOT NULL CHECK (octet_length("requestPayload") BETWEEN 1 AND 2048),
  "requestPayloadDigest" TEXT NOT NULL CHECK ("requestPayloadDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "requestTranscript" TEXT NOT NULL CHECK (octet_length("requestTranscript") BETWEEN 1 AND 4096),
  "requestSignature" TEXT NOT NULL CHECK ("requestSignature" ~ '^[A-Za-z0-9_-]{86}$'),
  "state" TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','quarantined','active','invalidated')),
  "epoch" INTEGER NOT NULL DEFAULT 0 CHECK (epoch IN (0,1)),
  "seq" INTEGER NOT NULL DEFAULT 0 CHECK (seq BETWEEN 0 AND 512),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY ("conversationId",generation),
  CHECK ("leafCount">="ownerCount" AND "leafCount"<="ownerCount"*2),
  CHECK ((generation=1 AND "previousGeneration" IS NULL AND "previousGroupId" IS NULL AND "previousRosterHash" IS NULL) OR
    (generation>1 AND "previousGeneration" IS NOT NULL AND "previousGeneration"=generation-1 AND "previousGroupId" IS NOT NULL AND "previousGroupId"<>"groupId" AND "previousRosterHash" IS NOT NULL)),
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '30 minutes'),
  CHECK ((state='pending' AND epoch=0 AND seq=0) OR (state IN ('quarantined','active') AND epoch=1 AND seq>=1) OR state='invalidated')
);
CREATE UNIQUE INDEX "native_mls_v3_generation_groupId_key" ON "native_mls_v3_generation"("groupId");
CREATE UNIQUE INDEX "native_mls_v3_generation_transition_key" ON "native_mls_v3_generation"("conversationId","transitionReceipt");
ALTER TABLE "native_mls_v3_generation" ADD CONSTRAINT "native_mls_v3_generation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_v3_member" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "ownerId" TEXT NOT NULL,
  "accountUuid" UUID NOT NULL,
  "bindingPublicKey" TEXT NOT NULL CHECK ("bindingPublicKey" ~ '^[A-Za-z0-9_-]{87}$'),
  "mlsPublicKey" TEXT NOT NULL CHECK ("mlsPublicKey" ~ '^[A-Za-z0-9_-]{43}$'),
  PRIMARY KEY ("conversationId",generation,"deviceId")
);
CREATE UNIQUE INDEX "native_mls_v3_member_binding_key" ON "native_mls_v3_member"("conversationId",generation,"bindingPublicKey");
CREATE UNIQUE INDEX "native_mls_v3_member_mls_key" ON "native_mls_v3_member"("conversationId",generation,"mlsPublicKey");
CREATE INDEX "native_mls_v3_member_deviceId_idx" ON "native_mls_v3_member"("deviceId");
CREATE INDEX "native_mls_v3_member_ownerId_idx" ON "native_mls_v3_member"("ownerId");
ALTER TABLE "native_mls_v3_member" ADD CONSTRAINT "native_mls_v3_member_conversationId_generation_fkey" FOREIGN KEY ("conversationId",generation) REFERENCES "native_mls_v3_generation"("conversationId",generation) ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_v3_approval" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "deviceId" TEXT NOT NULL,
  "action" TEXT NOT NULL CHECK (action IN ('consent','confirm')),
  "payload" TEXT NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 1024),
  "transcript" TEXT NOT NULL CHECK (octet_length(transcript) BETWEEN 1 AND 4096),
  "signature" TEXT NOT NULL CHECK (signature ~ '^[A-Za-z0-9_-]{86}$'),
  PRIMARY KEY ("conversationId",generation,"deviceId",action)
);
ALTER TABLE "native_mls_v3_approval" ADD CONSTRAINT "native_mls_v3_approval_conversationId_generation_deviceId_fkey" FOREIGN KEY ("conversationId",generation,"deviceId") REFERENCES "native_mls_v3_member"("conversationId",generation,"deviceId") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_v3_package" (
  "digest" TEXT PRIMARY KEY CHECK (digest ~ '^[A-Za-z0-9_-]{43}$'),
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "deviceId" TEXT NOT NULL,
  "bytes" TEXT NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 87382),
  "signature" TEXT NOT NULL CHECK (signature ~ '^[A-Za-z0-9_-]{86}$'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "native_mls_v3_package_member_key" ON "native_mls_v3_package"("conversationId",generation,"deviceId");
ALTER TABLE "native_mls_v3_package" ADD CONSTRAINT "native_mls_v3_package_conversationId_generation_deviceId_fkey" FOREIGN KEY ("conversationId",generation,"deviceId") REFERENCES "native_mls_v3_member"("conversationId",generation,"deviceId") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_v3_envelope" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "seq" INTEGER NOT NULL CHECK (seq BETWEEN 1 AND 512),
  "deviceId" TEXT NOT NULL,
  "receipt" TEXT NOT NULL CHECK (receipt ~ '^[0-9a-f-]{36}$'),
  "kind" TEXT NOT NULL CHECK (kind IN ('commit','application')),
  "bytes" TEXT NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 87382),
  "welcome" TEXT CHECK (octet_length(welcome) BETWEEN 1 AND 87382),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("conversationId",generation,seq),
  CHECK ((kind='commit' AND seq=1 AND welcome IS NOT NULL) OR (kind='application' AND seq>1 AND welcome IS NULL))
);
CREATE UNIQUE INDEX "native_mls_v3_envelope_receipt_key" ON "native_mls_v3_envelope"("conversationId","deviceId",receipt);
CREATE INDEX "native_mls_v3_envelope_member_idx" ON "native_mls_v3_envelope"("conversationId",generation,"deviceId");
ALTER TABLE "native_mls_v3_envelope" ADD CONSTRAINT "native_mls_v3_envelope_conversationId_generation_deviceId_fkey" FOREIGN KEY ("conversationId",generation,"deviceId") REFERENCES "native_mls_v3_member"("conversationId",generation,"deviceId") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_v3_challenge" (
  "id" TEXT PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{43}$'),
  "deviceId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "action" TEXT NOT NULL CHECK (action IN ('status','request','consent','publishPackage','claimPackages','commit','read','confirm','send')),
  "origin" TEXT NOT NULL CHECK (char_length(origin) BETWEEN 1 AND 512),
  "payloadDigest" TEXT NOT NULL CHECK ("payloadDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '2 minutes')
);
CREATE INDEX "native_mls_v3_challenge_deviceId_expiresAt_idx" ON "native_mls_v3_challenge"("deviceId","expiresAt");
CREATE INDEX "native_mls_v3_challenge_sessionId_idx" ON "native_mls_v3_challenge"("sessionId");
CREATE INDEX "native_mls_v3_challenge_conversationId_idx" ON "native_mls_v3_challenge"("conversationId");
ALTER TABLE "native_mls_v3_challenge" ADD CONSTRAINT "native_mls_v3_challenge_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "native_mls_device"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_v3_challenge" ADD CONSTRAINT "native_mls_v3_challenge_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_v3_challenge" ADD CONSTRAINT "native_mls_v3_challenge_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- The existing v1/v2 global registries protect all three native protocol routes.
CREATE TRIGGER native_v3_group_id_once BEFORE INSERT ON "native_mls_v3_generation" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_group_id();
CREATE TRIGGER native_v3_package_digest_once BEFORE INSERT ON "native_mls_v3_package" FOR EACH ROW EXECUTE FUNCTION incommon_reserve_native_package_digest();

-- Old binaries cannot allocate v1 or v2 after v3 wins the parent lock.
CREATE FUNCTION incommon_fence_native_v3_predecessor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_v3_head" WHERE "conversationId"=NEW."conversationId") OR
    EXISTS (SELECT 1 FROM "native_mls_v3_generation" WHERE "conversationId"=NEW."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_V3_PREDECESSOR_FENCED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v1_v3_fence BEFORE INSERT ON "native_mls_dm_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_v3_predecessor();
CREATE TRIGGER native_v2_v3_fence BEFORE INSERT ON "native_mls_dm_v2_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_v3_predecessor();

CREATE FUNCTION incommon_guard_native_v3_generation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_row RECORD;
DECLARE head_generation INTEGER;
BEGIN
  IF TG_OP='INSERT' THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    SELECT generation INTO head_generation FROM "native_mls_v3_head" WHERE "conversationId"=NEW."conversationId" FOR UPDATE;
    IF FOUND THEN
      SELECT generation,"groupId","rosterHash",state INTO previous_row FROM "native_mls_v3_generation"
        WHERE "conversationId"=NEW."conversationId" AND generation=head_generation FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_V3_HEAD_MISSING' USING ERRCODE='23514'; END IF;
    ELSE
      SELECT generation INTO head_generation FROM "native_mls_dm_v2_head" WHERE "conversationId"=NEW."conversationId" FOR UPDATE;
      IF FOUND THEN
        SELECT generation,"groupId","rosterHash",state INTO previous_row FROM "native_mls_dm_v2_generation"
          WHERE "conversationId"=NEW."conversationId" AND generation=head_generation FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_V3_V2_PREDECESSOR_MISSING' USING ERRCODE='23514'; END IF;
      ELSE
        SELECT generation,"groupId","rosterHash",state INTO previous_row FROM "native_mls_dm_generation"
          WHERE "conversationId"=NEW."conversationId" FOR UPDATE;
        IF NOT FOUND THEN
          SELECT generation,"groupId","rosterHash",'invalidated'::text AS state INTO previous_row FROM "native_mls_dm_v1_predecessor"
            WHERE "conversationId"=NEW."conversationId" FOR SHARE;
        END IF;
      END IF;
    END IF;
    IF FOUND THEN
      IF previous_row.state<>'invalidated' OR (NEW."previousGeneration",NEW."previousGroupId",NEW."previousRosterHash")
        IS DISTINCT FROM (previous_row.generation,previous_row."groupId",previous_row."rosterHash") THEN
        RAISE EXCEPTION 'NATIVE_V3_PREDECESSOR' USING ERRCODE='23514';
      END IF;
    ELSIF NEW.generation<>1 THEN
      RAISE EXCEPTION 'NATIVE_V3_PREDECESSOR' USING ERRCODE='23514';
    END IF;
    IF NEW.state<>'pending' THEN RAISE EXCEPTION 'NATIVE_V3_INITIAL_PENDING' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_V3_GENERATION_TOMBSTONE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF (to_jsonb(NEW)-ARRAY['state','epoch','seq']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','epoch','seq'])
    OR (OLD.state='invalidated' AND NEW IS DISTINCT FROM OLD)
    OR (OLD.state='active' AND NEW.state NOT IN ('active','invalidated'))
    OR (OLD.state='pending' AND NEW.state NOT IN ('pending','quarantined','invalidated'))
    OR (OLD.state='quarantined' AND NEW.state NOT IN ('quarantined','active','invalidated'))
    OR (NEW.state='invalidated' AND (NEW.seq,NEW.epoch) IS DISTINCT FROM (OLD.seq,OLD.epoch))
    OR NEW.seq<OLD.seq OR NEW.seq>OLD.seq+1 OR NEW.epoch<OLD.epoch THEN
    RAISE EXCEPTION 'NATIVE_V3_GENERATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_generation_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_v3_generation" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_generation();

CREATE FUNCTION incommon_guard_native_v3_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "native_mls_v3_generation" WHERE "conversationId"=OLD."conversationId" AND generation=OLD.generation) THEN
      RAISE EXCEPTION 'NATIVE_V3_MEMBER_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' OR EXISTS (SELECT 1 FROM "native_mls_v3_head" WHERE "conversationId"=NEW."conversationId" AND generation>=NEW.generation) THEN
    RAISE EXCEPTION 'NATIVE_V3_MEMBER_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "native_mls_device" d JOIN "native_mls_identity" i ON i."ownerId"=d."ownerId"
    JOIN "conversation_participant" p ON p."userId"=d."ownerId" AND p."conversationId"=NEW."conversationId"
    WHERE d.id=NEW."deviceId" AND d."ownerId"=NEW."ownerId" AND d."revokedAt" IS NULL AND i."accountUuid"=NEW."accountUuid"
      AND d."bindingPublicKey"=NEW."bindingPublicKey" AND d."claimedMlsPublicKey"=NEW."mlsPublicKey" AND p.status='active'
      AND p.role IN ('owner','admin','moderator','member')) THEN
    RAISE EXCEPTION 'NATIVE_V3_MEMBER_INELIGIBLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_member_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_v3_member" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_member();

CREATE FUNCTION incommon_guard_native_v3_head() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE g RECORD;
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_V3_HEAD_TOMBSTONE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND (NEW."conversationId"<>OLD."conversationId" OR NEW."createdAt"<>OLD."createdAt" OR NEW.generation<>OLD.generation+1) THEN
    RAISE EXCEPTION 'NATIVE_V3_HEAD_MONOTONIC' USING ERRCODE='23514';
  END IF;
  SELECT * INTO g FROM "native_mls_v3_generation" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation AND state='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_V3_HEAD_TARGET' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM "native_mls_v3_member" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation)<>g."leafCount" OR
    (SELECT count(DISTINCT "ownerId") FROM "native_mls_v3_member" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation)<>g."ownerCount" OR
    EXISTS (SELECT 1 FROM "native_mls_v3_member" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation GROUP BY "ownerId" HAVING count(*)>2) OR
    NOT EXISTS (SELECT 1 FROM "native_mls_v3_member" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation AND "deviceId"=g."coordinatorDeviceId" AND "ownerId"=g."coordinatorOwnerId") OR
    EXISTS (SELECT 1 FROM "conversation_participant" p WHERE p."conversationId"=NEW."conversationId" AND p.status='active' AND NOT EXISTS
      (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=NEW."conversationId" AND m.generation=NEW.generation AND m."ownerId"=p."userId")) THEN
    RAISE EXCEPTION 'NATIVE_V3_HEAD_ROSTER' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NOT EXISTS (SELECT 1 FROM "native_mls_v3_generation" WHERE "conversationId"=OLD."conversationId" AND generation=OLD.generation AND state='invalidated') THEN
    RAISE EXCEPTION 'NATIVE_V3_HEAD_PREDECESSOR' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_head_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_v3_head" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_head();
CREATE FUNCTION incommon_require_native_v3_head() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "conversation" WHERE id=NEW."conversationId") AND NOT EXISTS
    (SELECT 1 FROM "native_mls_v3_head" WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation) THEN
    RAISE EXCEPTION 'NATIVE_V3_HEAD_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_v3_head_required AFTER INSERT ON "native_mls_v3_generation" DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION incommon_require_native_v3_head();

CREATE FUNCTION incommon_guard_native_v3_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "native_mls_v3_member" WHERE "conversationId"=OLD."conversationId" AND generation=OLD.generation AND "deviceId"=OLD."deviceId") THEN
      RAISE EXCEPTION 'NATIVE_V3_RECORD_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_TABLE_NAME='native_mls_v3_package' THEN
    IF OLD."claimedAt" IS NULL AND NEW."claimedAt" IS NOT NULL AND NEW."claimedAt"<OLD."expiresAt" AND
      (to_jsonb(NEW)-'claimedAt')=(to_jsonb(OLD)-'claimedAt') THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_V3_RECORD_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_v3_approval_guard BEFORE UPDATE OR DELETE ON "native_mls_v3_approval" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_record();
CREATE TRIGGER native_v3_package_guard BEFORE UPDATE OR DELETE ON "native_mls_v3_package" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_record();
CREATE TRIGGER native_v3_envelope_guard BEFORE UPDATE OR DELETE ON "native_mls_v3_envelope" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_record();

-- Retirement extends the already-installed conservative ordinary lifecycle hooks.
-- Keep NO KEY UPDATE for owner locks so unrelated FK KEY SHARE (Matrix enrollment) remains compatible.
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD."conversationId",OLD."userId",OLD.status,OLD.role)
    IS NOT DISTINCT FROM (NEW."conversationId",NEW."userId",NEW.status,NEW.role) THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=OLD."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=OLD."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_v3_generation" SET state='invalidated' WHERE "conversationId"=OLD."conversationId" AND state<>'invalidated';
  END IF;
  IF TG_OP<>'DELETE' THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_v3_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.type,OLD."isPublic",OLD."spaceId",OLD."plaintextWritesClosed") IS DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId",NEW."plaintextWritesClosed") THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
    UPDATE "native_mls_v3_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."revokedAt" IS NOT NULL AND OLD."revokedAt" IS NULL THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE (NEW.id="coordinatorDeviceId" OR NEW.id="peerDeviceId") AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE (NEW.id="coordinatorDeviceId" OR NEW.id="peerDeviceId") AND state<>'invalidated';
    UPDATE "native_mls_v3_generation" g SET state='invalidated' WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=g."conversationId" AND m.generation=g.generation AND m."deviceId"=NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION incommon_invalidate_native_v3_deleted_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "native_mls_v3_generation" g SET state='invalidated' WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=g."conversationId" AND m.generation=g.generation AND m."deviceId"=OLD.id);
  RETURN OLD;
END $$;
CREATE TRIGGER native_v3_device_deleted BEFORE DELETE ON "native_mls_device" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_v3_deleted_device();
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_owner(owner_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id=owner_id FOR NO KEY UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated'
    WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_device" d WHERE d."ownerId"=owner_id AND d.id IN (g."coordinatorDeviceId",g."peerDeviceId"));
  UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE state<>'invalidated' AND ("coordinatorOwnerId"=owner_id OR "peerOwnerId"=owner_id);
  UPDATE "native_mls_v3_generation" g SET state='invalidated' WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=g."conversationId" AND m.generation=g.generation AND m."ownerId"=owner_id);
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_pair(a TEXT,b TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id IN (a,b) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated' FROM "native_mls_device" x,"native_mls_device" y
    WHERE g.state<>'invalidated' AND x.id=g."coordinatorDeviceId" AND y.id=g."peerDeviceId"
      AND ((x."ownerId"=a AND y."ownerId"=b) OR (x."ownerId"=b AND y."ownerId"=a));
  UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE state<>'invalidated' AND
    (("coordinatorOwnerId"=a AND "peerOwnerId"=b) OR ("coordinatorOwnerId"=b AND "peerOwnerId"=a));
  UPDATE "native_mls_v3_generation" g SET state='invalidated' WHERE g.state<>'invalidated' AND
    EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=g."conversationId" AND m.generation=g.generation AND m."ownerId"=a) AND
    EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=g."conversationId" AND m.generation=g.generation AND m."ownerId"=b);
END $$;
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='pending' THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    UPDATE "native_mls_v3_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
-- Project-linked conversations are outside this isolated private-chat policy.
CREATE FUNCTION incommon_invalidate_native_v3_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."conversationId" IS NOT NULL THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    UPDATE "native_mls_v3_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_project_association AFTER INSERT OR UPDATE OF "conversationId" ON "project" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_v3_project();
COMMIT;
