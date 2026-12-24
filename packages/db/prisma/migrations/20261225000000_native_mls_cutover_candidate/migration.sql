-- Local-only native MLS ordinary-chat cutover. Reuse the monotonic legacy
-- write fence; retain the immutable first archive audience and signed intent.
BEGIN;
ALTER TABLE "native_mls_v3_challenge" DROP CONSTRAINT "native_mls_v3_challenge_action_check";
ALTER TABLE "native_mls_v3_challenge" ADD CONSTRAINT "native_mls_v3_challenge_action_check"
  CHECK (action IN ('status','request','consent','publishPackage','claimPackages','commit','read','confirm','send','approveCutover'));
CREATE TABLE "native_mls_cutover" (
  "conversationId" TEXT PRIMARY KEY,
  "generation" INTEGER NOT NULL CHECK (generation BETWEEN 1 AND 8),
  "groupId" TEXT NOT NULL CHECK ("groupId" ~ '^icmls_[0-9a-f]{32}$'),
  "rosterHash" TEXT NOT NULL CHECK ("rosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "groupStateTag" TEXT NOT NULL CHECK ("groupStateTag" ~ '^[A-Za-z0-9_-]{43}$'),
  "archiveMemberIds" TEXT[] NOT NULL CHECK (cardinality("archiveMemberIds") BETWEEN 2 AND 4 AND array_position("archiveMemberIds",NULL) IS NULL),
  "archiveClosedAt" TIMESTAMP(3) NOT NULL,
  "activationDeviceIds" TEXT[] NOT NULL CHECK (cardinality("activationDeviceIds") BETWEEN 2 AND 8 AND array_position("activationDeviceIds",NULL) IS NULL),
  "activationReceiptIds" TEXT[] NOT NULL CHECK (cardinality("activationReceiptIds")=cardinality("activationDeviceIds") AND array_position("activationReceiptIds",NULL) IS NULL)
);
ALTER TABLE "native_mls_cutover" ADD CONSTRAINT "native_mls_cutover_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_cutover_approval" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "ownerId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "receipt" TEXT NOT NULL CHECK (receipt ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  "groupStateTag" TEXT NOT NULL CHECK ("groupStateTag" ~ '^[A-Za-z0-9_-]{43}$'),
  "payload" TEXT NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 2048),
  "transcript" TEXT NOT NULL CHECK (octet_length(transcript) BETWEEN 1 AND 4096),
  "signature" TEXT NOT NULL CHECK (signature ~ '^[A-Za-z0-9_-]{86}$'),
  "approvedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "invalidatedAt" TIMESTAMP(3),
  PRIMARY KEY ("conversationId",generation,"deviceId"),
  CHECK ("expiresAt">"approvedAt" AND "expiresAt"<="approvedAt"+interval '5 minutes'),
  CHECK ("invalidatedAt" IS NULL OR "invalidatedAt">="approvedAt")
);
ALTER TABLE "native_mls_cutover_approval" ADD CONSTRAINT "native_cutover_approval_member_fkey"
  FOREIGN KEY ("conversationId",generation,"deviceId") REFERENCES "native_mls_v3_member"("conversationId",generation,"deviceId") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_cutover_receipt" (
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "receipt" TEXT NOT NULL CHECK (receipt ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'),
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("conversationId",generation,receipt)
);
CREATE INDEX "native_cutover_receipt_member_idx" ON "native_mls_cutover_receipt"("conversationId",generation,"deviceId");
ALTER TABLE "native_mls_cutover_receipt" ADD CONSTRAINT "native_cutover_receipt_member_fkey"
  FOREIGN KEY ("conversationId",generation,"deviceId") REFERENCES "native_mls_v3_member"("conversationId",generation,"deviceId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Keep a separate signed intent for every selected leaf. The current cookie
-- session can disappear; no FK cascade erases finalized signed scene metadata.
CREATE FUNCTION incommon_guard_native_cutover_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE g "native_mls_v3_generation"%ROWTYPE;
DECLARE raw JSONB;
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_TOMBSTONE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_FINAL' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW."conversationId",NEW.generation,NEW."deviceId",NEW."ownerId") IS DISTINCT FROM (OLD."conversationId",OLD.generation,OLD."deviceId",OLD."ownerId") THEN
      RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_SCOPE_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    IF NEW.receipt=OLD.receipt THEN
      IF OLD."invalidatedAt" IS NULL AND NEW."invalidatedAt" IS NOT NULL AND
        (to_jsonb(NEW)-'invalidatedAt')=(to_jsonb(OLD)-'invalidatedAt') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_RECEIPT_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    IF OLD."invalidatedAt" IS NULL AND OLD."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') AND NEW."sessionId"=OLD."sessionId" AND
      EXISTS (SELECT 1 FROM "session" WHERE id=OLD."sessionId" AND "userId"=OLD."ownerId" AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')) THEN
      RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_STILL_CURRENT' USING ERRCODE='23514';
    END IF;
  END IF;
  SELECT gen.* INTO g FROM "native_mls_v3_generation" gen JOIN "native_mls_v3_head" h ON h."conversationId"=gen."conversationId" AND h.generation=gen.generation
    WHERE gen."conversationId"=NEW."conversationId" AND gen.generation=NEW.generation AND gen.state='active' AND gen.epoch=1 FOR UPDATE OF gen;
  IF NOT FOUND OR NEW."invalidatedAt" IS NOT NULL THEN RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_GROUP' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=NEW."conversationId" AND m.generation=NEW.generation AND m."deviceId"=NEW."deviceId" AND m."ownerId"=NEW."ownerId") OR
    NOT EXISTS (SELECT 1 FROM "native_mls_cutover_receipt" r WHERE r."conversationId"=NEW."conversationId" AND r.generation=NEW.generation AND r.receipt=NEW.receipt AND r."deviceId"=NEW."deviceId") THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_DEVICE' USING ERRCODE='23514';
  END IF;
  PERFORM id FROM "session" WHERE id=NEW."sessionId" AND "userId"=NEW."ownerId" AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') AND "expiresAt">=NEW."expiresAt" FOR SHARE;
  IF NOT FOUND OR NEW."expiresAt"<=(clock_timestamp() AT TIME ZONE 'UTC') THEN RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_SESSION' USING ERRCODE='23514'; END IF;
  raw:=NEW.payload::jsonb;
  IF raw->>'generation' IS DISTINCT FROM NEW.generation::text OR raw->>'groupId' IS DISTINCT FROM g."groupId" OR raw->>'rosterHash' IS DISTINCT FROM g."rosterHash" OR
    raw->>'epoch' IS DISTINCT FROM '1' OR raw->>'groupStateTag' IS DISTINCT FROM NEW."groupStateTag" OR raw->>'receipt' IS DISTINCT FROM NEW.receipt OR
    raw->>'expectedPlaintextWritesClosed' IS DISTINCT FROM 'false' OR raw->>'intent' IS DISTINCT FROM 'close-legacy-plaintext' THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_INTENT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_cutover_approval" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_cutover_approval();
CREATE FUNCTION incommon_guard_native_cutover_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN RAISE EXCEPTION 'NATIVE_CUTOVER_RECEIPT_TOMBSTONE' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'NATIVE_CUTOVER_RECEIPT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") THEN RAISE EXCEPTION 'NATIVE_CUTOVER_APPROVAL_FINAL' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_receipt_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_cutover_receipt" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_cutover_receipt();

-- Recheck the entire live roster and each live signed-intent session while the
-- conversation parent is locked. The app verifies the actual binding-key
-- signatures. SQL additionally enforces exact proof/roster/session/closure shape.
CREATE FUNCTION incommon_check_native_cutover(cid TEXT,gen INTEGER,gid TEXT,roster TEXT,tag TEXT,archive_members TEXT[],activation_devices TEXT[],activation_receipts TEXT[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c "conversation"%ROWTYPE;
DECLARE g "native_mls_v3_generation"%ROWTYPE;
DECLARE owners TEXT[];
DECLARE leaves TEXT[];
DECLARE valid_devices TEXT[];
DECLARE valid_receipts TEXT[];
DECLARE locked_owners INTEGER;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'CUTOVER_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
  SELECT * INTO c FROM "conversation" WHERE id=cid FOR UPDATE;
  IF NOT FOUND OR c.type NOT IN ('dm','group') OR c."isPublic" OR c."spaceId" IS NOT NULL OR c."plaintextWritesClosed" OR
    EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=cid) THEN RAISE EXCEPTION 'NATIVE_CUTOVER_PRIVATE_THREAD' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=cid) THEN RAISE EXCEPTION 'NATIVE_CUTOVER_COMPETING_TRANSPORT' USING ERRCODE='23514'; END IF;
  IF c."legacyChatUploadUntil">(clock_timestamp() AT TIME ZONE 'UTC') OR incommon_cutover_has_pending_messages(cid) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_PENDING_LEGACY_WRITES' USING ERRCODE='23514'; END IF;
  SELECT array_agg(p."userId" ORDER BY p."userId" COLLATE "C") INTO owners FROM "conversation_participant" p WHERE p."conversationId"=cid AND p.status='active';
  IF owners IS DISTINCT FROM archive_members OR cardinality(owners) NOT BETWEEN 2 AND 4 OR (c.type='dm' AND cardinality(owners)<>2) OR
    EXISTS (SELECT 1 FROM "conversation_participant" WHERE "conversationId"=cid AND (status NOT IN ('active','left','removed') OR (status='active' AND role NOT IN ('owner','admin','moderator','member')))) OR
    EXISTS (SELECT 1 FROM "conversation_join_request" WHERE "conversationId"=cid AND status='pending' AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_AUDIENCE' USING ERRCODE='23514'; END IF;
  -- The application already locks each owner. Direct SQL closure must also
  -- fail closed rather than deadlocking an ordinary user->parent mutation.
  -- NO KEY UPDATE retains policy serialization without excluding FK KEY SHARE.
  SELECT count(*) INTO locked_owners FROM (SELECT id FROM "user" WHERE id=ANY(owners) ORDER BY id COLLATE "C" FOR NO KEY UPDATE SKIP LOCKED) locked;
  IF locked_owners<>cardinality(owners) THEN RAISE EXCEPTION 'NATIVE_CUTOVER_RETRY_REQUIRED' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM "user" WHERE id=ANY(owners) AND "suspendedUntil">(clock_timestamp() AT TIME ZONE 'UTC')) OR
    EXISTS (SELECT 1 FROM "account_state" WHERE "userId"=ANY(owners) AND "deactivatedAt" IS NOT NULL) OR
    EXISTS (SELECT 1 FROM "account_deletion" WHERE "userId"=ANY(owners) AND "cancelledAt" IS NULL AND "completedAt" IS NULL) OR
    EXISTS (SELECT 1 FROM "blocked_user" WHERE "blockerId"=ANY(owners) AND "blockedId"=ANY(owners)) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_ACCOUNT_POLICY' USING ERRCODE='23514'; END IF;
  SELECT gr.* INTO g FROM "native_mls_v3_generation" gr JOIN "native_mls_v3_head" h ON h."conversationId"=gr."conversationId" AND h.generation=gr.generation
    WHERE gr."conversationId"=cid AND gr.generation=gen AND gr."groupId"=gid AND gr."rosterHash"=roster AND gr.epoch=1 AND gr.state='active' FOR UPDATE OF gr;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CUTOVER_GROUP_STATE' USING ERRCODE='23514'; END IF;
  SELECT array_agg(m."deviceId" ORDER BY m."deviceId" COLLATE "C") INTO leaves FROM "native_mls_v3_member" m WHERE m."conversationId"=cid AND m.generation=gen;
  IF leaves IS DISTINCT FROM activation_devices OR cardinality(leaves)<>g."leafCount" OR cardinality(owners)<>g."ownerCount" OR
    EXISTS (SELECT 1 FROM unnest(owners) AS owner(id) WHERE NOT EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=cid AND m.generation=gen AND m."ownerId"=owner.id)) OR
    EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=cid AND m.generation=gen AND NOT(m."ownerId"=ANY(owners))) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_LEAVES' USING ERRCODE='23514'; END IF;
  PERFORM id FROM "native_mls_device" WHERE id=ANY(leaves) ORDER BY id COLLATE "C" FOR SHARE;
  IF EXISTS (SELECT 1 FROM "native_mls_v3_member" m WHERE m."conversationId"=cid AND m.generation=gen AND NOT EXISTS
    (SELECT 1 FROM "native_mls_device" d JOIN "native_mls_identity" i ON i."ownerId"=d."ownerId" WHERE d.id=m."deviceId" AND d."ownerId"=m."ownerId" AND d."revokedAt" IS NULL
      AND d."bindingPublicKey"=m."bindingPublicKey" AND d."claimedMlsPublicKey"=m."mlsPublicKey" AND i."accountUuid"=m."accountUuid")) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_DEVICE_RETIRED' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM "native_mls_v3_approval" WHERE "conversationId"=cid AND generation=gen AND action='consent' AND "deviceId"=ANY(leaves))<>g."leafCount" OR
    (SELECT count(*) FROM "native_mls_v3_approval" WHERE "conversationId"=cid AND generation=gen AND action='confirm' AND "deviceId"=ANY(leaves) AND payload::jsonb->>'groupStateTag'=tag AND payload::jsonb->>'groupId'=gid AND payload::jsonb->>'rosterHash'=roster AND payload::jsonb->>'epoch'='1')<>g."leafCount" THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_NO_UNANIMOUS_READY' USING ERRCODE='23514'; END IF;
  -- Session ownership, freshness window and exact approval validity are tested
  -- for every selected leaf, not just the leaf submitting the last decision.
  PERFORM s.id FROM "session" s JOIN "native_mls_cutover_approval" a ON a."sessionId"=s.id WHERE a."conversationId"=cid AND a.generation=gen ORDER BY s.id COLLATE "C" FOR SHARE OF s;
  SELECT array_agg(a."deviceId" ORDER BY a."deviceId" COLLATE "C"), array_agg(a.receipt ORDER BY a."deviceId" COLLATE "C") INTO valid_devices,valid_receipts
    FROM "native_mls_cutover_approval" a JOIN "session" s ON s.id=a."sessionId" AND s."userId"=a."ownerId"
    JOIN "native_mls_v3_member" m ON m."conversationId"=a."conversationId" AND m.generation=a.generation AND m."deviceId"=a."deviceId" AND m."ownerId"=a."ownerId"
    WHERE a."conversationId"=cid AND a.generation=gen AND a."invalidatedAt" IS NULL AND a."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') AND s."expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')
      AND a."groupStateTag"=tag AND a.payload::jsonb->>'generation'=gen::text AND a.payload::jsonb->>'groupId'=gid AND a.payload::jsonb->>'rosterHash'=roster
      AND a.payload::jsonb->>'epoch'='1' AND a.payload::jsonb->>'groupStateTag'=tag AND a.payload::jsonb->>'receipt'=a.receipt
      AND a.payload::jsonb->>'expectedPlaintextWritesClosed'='false' AND a.payload::jsonb->>'intent'='close-legacy-plaintext';
  IF valid_devices IS DISTINCT FROM activation_devices OR valid_receipts IS DISTINCT FROM activation_receipts THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_NO_UNANIMOUS_LIVE_APPROVAL' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION incommon_guard_native_cutover() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN RAISE EXCEPTION 'NATIVE_CUTOVER_IMMUTABLE' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'NATIVE_CUTOVER_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF NEW."archiveClosedAt">(clock_timestamp() AT TIME ZONE 'UTC') OR NEW."archiveClosedAt"<(clock_timestamp() AT TIME ZONE 'UTC')-interval '5 minutes' THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_TIMESTAMP' USING ERRCODE='23514'; END IF;
  PERFORM incommon_check_native_cutover(NEW."conversationId",NEW.generation,NEW."groupId",NEW."rosterHash",NEW."groupStateTag",NEW."archiveMemberIds",NEW."activationDeviceIds",NEW."activationReceiptIds");
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_cutover" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_cutover();
CREATE FUNCTION incommon_require_native_cutover_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "conversation" WHERE id=NEW."conversationId" AND NOT "plaintextWritesClosed") OR
    EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=NEW."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_REQUIRES_FENCE' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_cutover_requires_fence AFTER INSERT ON "native_mls_cutover" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_require_native_cutover_fence();

-- Keep the existing Matrix/empty-thread/bot/live semantics exactly; only a
-- valid immutable native activation set may authorize native legacy closure.
CREATE OR REPLACE FUNCTION incommon_close_legacy_writes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE native_marker "native_mls_cutover"%ROWTYPE;
BEGIN
  IF OLD."plaintextWritesClosed" AND NOT NEW."plaintextWritesClosed" THEN RAISE EXCEPTION 'LEGACY_WRITES_CANNOT_REOPEN' USING ERRCODE='23514'; END IF;
  IF OLD."plaintextWritesClosed" OR NOT NEW."plaintextWritesClosed" THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'LEGACY_CLOSURE_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
  IF TG_TABLE_NAME='conversation' THEN
    IF OLD."legacyChatUploadUntil">(clock_timestamp() AT TIME ZONE 'UTC') THEN RAISE EXCEPTION 'CUTOVER_PENDING_LEGACY_UPLOAD' USING ERRCODE='23514'; END IF;
    IF incommon_cutover_has_pending_messages(OLD.id) THEN RAISE EXCEPTION 'CUTOVER_PENDING_SCHEDULED_MESSAGES' USING ERRCODE='23514'; END IF;
    SELECT * INTO native_marker FROM "native_mls_cutover" WHERE "conversationId"=OLD.id;
    IF FOUND THEN
      IF (OLD.type,OLD."isPublic",OLD."spaceId") IS DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId") THEN RAISE EXCEPTION 'NATIVE_CUTOVER_PRIVATE_THREAD' USING ERRCODE='23514'; END IF;
      PERFORM incommon_check_native_cutover(native_marker."conversationId",native_marker.generation,native_marker."groupId",native_marker."rosterHash",native_marker."groupStateTag",native_marker."archiveMemberIds",native_marker."activationDeviceIds",native_marker."activationReceiptIds");
    ELSIF NOT EXISTS (
      SELECT 1 FROM "secure_conversation_generation" g JOIN "secure_conversation" s ON s."conversationId"=g."conversationId" AND s.epoch=g.epoch
      WHERE g."conversationId"=OLD.id AND g.status='active')
      AND (EXISTS (SELECT 1 FROM "message" WHERE "conversationId"=OLD.id) OR EXISTS (SELECT 1 FROM "message_meta" WHERE "conversationId"=OLD.id) OR EXISTS (SELECT 1 FROM "channel_comment" WHERE "conversationId"=OLD.id)) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='bot_conversation' THEN
    IF EXISTS (SELECT 1 FROM "bot_message" WHERE "conversationId"=OLD.id) THEN RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME='live_room' THEN
    IF EXISTS (SELECT 1 FROM "live_room_message" WHERE "roomId"=OLD.id) THEN RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;

-- Native's own initial approved fence transition is the only event that does
-- not invalidate the current native group. Every unrelated change still does.
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.type,OLD."isPublic",OLD."spaceId",OLD."plaintextWritesClosed") IS DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId",NEW."plaintextWritesClosed") THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
    UPDATE "native_mls_dm_v2_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
    IF NOT (NOT OLD."plaintextWritesClosed" AND NEW."plaintextWritesClosed" AND (OLD.type,OLD."isPublic",OLD."spaceId") IS NOT DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId")
      AND EXISTS (SELECT 1 FROM "native_mls_cutover" m JOIN "native_mls_v3_head" h ON h."conversationId"=m."conversationId" AND h.generation=m.generation
        JOIN "native_mls_v3_generation" g ON g."conversationId"=h."conversationId" AND g.generation=h.generation
        WHERE m."conversationId"=NEW.id AND g."groupId"=m."groupId" AND g."rosterHash"=m."rosterHash" AND g.state='active')) THEN
      UPDATE "native_mls_v3_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_secure_conversation_type_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.type,OLD."isPublic",OLD."spaceId") AND
    (EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=OLD.id) OR EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=OLD.id)) THEN
    RAISE EXCEPTION 'IMMUTABLE_CUTOVER_TRANSPORT' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
-- Old Matrix binaries cannot allocate a competing transport after native cutover.
CREATE FUNCTION incommon_fence_native_cutover_matrix() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") THEN RAISE EXCEPTION 'NATIVE_CUTOVER_COMPETING_TRANSPORT' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_matrix_parent_fence BEFORE INSERT OR UPDATE ON "secure_conversation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_cutover_matrix();
CREATE TRIGGER native_cutover_matrix_generation_fence BEFORE INSERT OR UPDATE ON "secure_conversation_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_cutover_matrix();
CREATE FUNCTION incommon_fence_native_cutover_v3() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF closed AND (NOT EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") OR
    EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=NEW."conversationId")) THEN RAISE EXCEPTION 'NATIVE_CUTOVER_COMPETING_TRANSPORT' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_v3_transport_guard BEFORE INSERT ON "native_mls_v3_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_cutover_v3();
-- Closed native conversations may never become project-linked/public/channel
-- transports, nor accept more active owners than the current native pilot supports.
CREATE FUNCTION incommon_guard_native_cutover_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."conversationId" IS NOT NULL THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") THEN RAISE EXCEPTION 'IMMUTABLE_CUTOVER_TRANSPORT' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_project_guard BEFORE INSERT OR UPDATE OF "conversationId" ON "project" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_cutover_project();
CREATE FUNCTION incommon_guard_native_cutover_member_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind TEXT;
BEGIN
  IF NEW.status='active' THEN
    SELECT type INTO kind FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") AND
      (NEW.role NOT IN ('owner','admin','moderator','member') OR (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=NEW."conversationId" AND status='active' AND "userId"<>NEW."userId") >= CASE WHEN kind='dm' THEN 2 ELSE 4 END) THEN
      RAISE EXCEPTION 'NATIVE_CUTOVER_ROSTER_LIMIT' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_cutover_member_limit BEFORE INSERT OR UPDATE OF "conversationId","userId",status,role ON "conversation_participant" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_cutover_member_limit();
COMMIT;
