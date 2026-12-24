-- Isolated non-production native MLS fixed-pair preview. Ordinary/Matrix writes unchanged.
BEGIN;
CREATE TABLE "native_mls_dm_generation" (
  "conversationId" TEXT PRIMARY KEY,
  "generation" INTEGER NOT NULL DEFAULT 1 CHECK ("generation" = 1),
  "groupId" TEXT NOT NULL CHECK ("groupId" ~ '^icmls_[0-9a-f]{32}$'),
  "coordinatorDeviceId" TEXT NOT NULL,
  "peerDeviceId" TEXT NOT NULL,
  "rosterHash" TEXT NOT NULL CHECK ("rosterHash" ~ '^[A-Za-z0-9_-]{43}$'),
  "state" TEXT NOT NULL DEFAULT 'pending' CHECK ("state" IN ('pending','quarantined','active','invalidated')),
  "epoch" INTEGER NOT NULL DEFAULT 0 CHECK ("epoch" IN (0,1)),
  "seq" INTEGER NOT NULL DEFAULT 0 CHECK ("seq" BETWEEN 0 AND 2048),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("coordinatorDeviceId" <> "peerDeviceId"),
  CHECK (("state" = 'pending' AND "epoch" = 0 AND "seq" = 0) OR
    ("state" IN ('quarantined','active') AND "epoch" = 1 AND "seq" >= 1) OR "state" = 'invalidated')
);
CREATE UNIQUE INDEX "native_mls_dm_generation_groupId_key" ON "native_mls_dm_generation"("groupId");
CREATE INDEX "native_mls_dm_generation_coordinatorDeviceId_idx" ON "native_mls_dm_generation"("coordinatorDeviceId");
CREATE INDEX "native_mls_dm_generation_peerDeviceId_idx" ON "native_mls_dm_generation"("peerDeviceId");
ALTER TABLE "native_mls_dm_generation" ADD CONSTRAINT "native_mls_dm_generation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_dm_generation" ADD CONSTRAINT "native_mls_dm_generation_coordinatorDeviceId_fkey" FOREIGN KEY ("coordinatorDeviceId") REFERENCES "native_mls_device"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_dm_generation" ADD CONSTRAINT "native_mls_dm_generation_peerDeviceId_fkey" FOREIGN KEY ("peerDeviceId") REFERENCES "native_mls_device"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_approval" (
  "conversationId" TEXT NOT NULL,
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "action" TEXT NOT NULL CHECK ("action" IN ('consent','confirm')),
  "payload" TEXT NOT NULL CHECK (octet_length("payload") BETWEEN 1 AND 1024),
  "transcript" TEXT NOT NULL CHECK (octet_length("transcript") BETWEEN 1 AND 2048),
  "signature" TEXT NOT NULL CHECK ("signature" ~ '^[A-Za-z0-9_-]{86}$'),
  PRIMARY KEY ("conversationId","deviceId","action")
);
ALTER TABLE "native_mls_dm_approval" ADD CONSTRAINT "native_mls_dm_approval_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "native_mls_dm_generation"("conversationId") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_package" (
  "digest" TEXT PRIMARY KEY CHECK ("digest" ~ '^[A-Za-z0-9_-]{43}$'),
  "deviceId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "generation" INTEGER NOT NULL CHECK ("generation" = 1),
  "bytes" TEXT NOT NULL CHECK (octet_length("bytes") BETWEEN 1 AND 87382),
  "signature" TEXT NOT NULL CHECK ("signature" ~ '^[A-Za-z0-9_-]{86}$'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "claimedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "native_mls_dm_package_conversationId_generation_key" ON "native_mls_dm_package"("conversationId","generation");
CREATE INDEX "native_mls_dm_package_deviceId_idx" ON "native_mls_dm_package"("deviceId");
ALTER TABLE "native_mls_dm_package" ADD CONSTRAINT "native_mls_dm_package_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "native_mls_device"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_dm_envelope" (
  "conversationId" TEXT NOT NULL,
  "seq" INTEGER NOT NULL CHECK ("seq" BETWEEN 1 AND 2048),
  "deviceId" TEXT NOT NULL CHECK ("deviceId" ~ '^[0-9a-f]{16}$'),
  "receipt" TEXT NOT NULL CHECK (char_length("receipt") BETWEEN 1 AND 64),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('commit','application')),
  "bytes" TEXT NOT NULL CHECK (octet_length("bytes") BETWEEN 1 AND 87382),
  "welcome" TEXT CHECK (octet_length("welcome") BETWEEN 1 AND 87382),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("conversationId","seq"),
  CHECK (("kind" = 'commit' AND "seq" = 1 AND "welcome" IS NOT NULL) OR
    ("kind" = 'application' AND "seq" > 1 AND "welcome" IS NULL))
);
CREATE UNIQUE INDEX "native_mls_dm_envelope_conversationId_deviceId_receipt_key" ON "native_mls_dm_envelope"("conversationId","deviceId","receipt");
ALTER TABLE "native_mls_dm_envelope" ADD CONSTRAINT "native_mls_dm_envelope_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "native_mls_dm_generation"("conversationId") ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE TABLE "native_mls_operation_challenge" (
  "id" TEXT PRIMARY KEY CHECK ("id" ~ '^[A-Za-z0-9_-]{43}$'),
  "deviceId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "action" TEXT NOT NULL CHECK ("action" IN ('status','request','consent','publishPackage','claimPackage','commit','read','confirm','send')),
  "origin" TEXT NOT NULL CHECK (char_length("origin") BETWEEN 1 AND 512),
  "payloadDigest" TEXT NOT NULL CHECK ("payloadDigest" ~ '^[A-Za-z0-9_-]{43}$'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + interval '2 minutes')
);
CREATE INDEX "native_mls_operation_challenge_deviceId_expiresAt_idx" ON "native_mls_operation_challenge"("deviceId","expiresAt");
CREATE INDEX "native_mls_operation_challenge_sessionId_idx" ON "native_mls_operation_challenge"("sessionId");
CREATE INDEX "native_mls_operation_challenge_conversationId_idx" ON "native_mls_operation_challenge"("conversationId");
ALTER TABLE "native_mls_operation_challenge" ADD CONSTRAINT "native_mls_operation_challenge_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "native_mls_device"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_operation_challenge" ADD CONSTRAINT "native_mls_operation_challenge_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "session"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_operation_challenge" ADD CONSTRAINT "native_mls_operation_challenge_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
-- A candidate never changes its transport identity, fixed roster, or restarts an invalidated epoch.
CREATE FUNCTION incommon_guard_native_dm_generation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."conversationId",NEW."generation",NEW."groupId",NEW."coordinatorDeviceId",NEW."peerDeviceId",NEW."rosterHash",NEW."createdAt")
    IS DISTINCT FROM (OLD."conversationId",OLD."generation",OLD."groupId",OLD."coordinatorDeviceId",OLD."peerDeviceId",OLD."rosterHash",OLD."createdAt")
    OR (OLD.state='invalidated' AND NEW IS DISTINCT FROM OLD)
    OR (OLD.state='active' AND NEW.state NOT IN ('active','invalidated'))
    OR (OLD.state='pending' AND NEW.state NOT IN ('pending','quarantined','invalidated'))
    OR (OLD.state='quarantined' AND NEW.state NOT IN ('quarantined','active','invalidated'))
    OR NEW.seq<OLD.seq OR NEW.seq>OLD.seq+1 OR NEW.epoch<OLD.epoch THEN
    RAISE EXCEPTION 'NATIVE_DM_GENERATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_generation_guard BEFORE UPDATE ON "native_mls_dm_generation" FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_dm_generation();

-- Existing conversation participant writes already serialize on the same
-- conversation parent. Retire this independent preview snapshot on changes.
CREATE FUNCTION incommon_invalidate_native_dm_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD."conversationId",OLD."userId",OLD.status,OLD.role)
    IS NOT DISTINCT FROM (NEW."conversationId",NEW."userId",NEW.status,NEW.role) THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=OLD."conversationId" AND state<>'invalidated';
  END IF;
  IF TG_OP<>'DELETE' THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER native_dm_membership_invalidate AFTER INSERT OR UPDATE OF "conversationId","userId",status,role OR DELETE
ON "conversation_participant" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_membership();

CREATE FUNCTION incommon_invalidate_native_dm_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.type,OLD."isPublic",OLD."spaceId",OLD."plaintextWritesClosed")
    IS DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId",NEW."plaintextWritesClosed") THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW.id AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_transport_invalidate AFTER UPDATE OF type,"isPublic","spaceId","plaintextWritesClosed"
ON "conversation" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_conversation();

CREATE FUNCTION incommon_invalidate_native_dm_device() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."revokedAt" IS NOT NULL AND OLD."revokedAt" IS NULL THEN
    UPDATE "native_mls_dm_generation" SET state='invalidated'
      WHERE (NEW.id="coordinatorDeviceId" OR NEW.id="peerDeviceId") AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_device_invalidate AFTER UPDATE OF "revokedAt" ON "native_mls_device"
FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_device();

CREATE FUNCTION incommon_invalidate_native_dm_owner(owner_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- Lifecycle tables may not have a user FK. Take the admission lock
  -- explicitly so a concurrent first generation cannot escape retirement.
  PERFORM id FROM "user" WHERE id=owner_id FOR UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated'
  WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_device" d
    WHERE d."ownerId"=owner_id AND d.id IN (g."coordinatorDeviceId",g."peerDeviceId"));
END $$;
CREATE FUNCTION incommon_invalidate_native_dm_account_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."deactivatedAt" IS NOT NULL THEN PERFORM incommon_invalidate_native_dm_owner(NEW."userId"); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_account_deactivated AFTER INSERT OR UPDATE OF "deactivatedAt" ON "account_state"
FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_account_state();
CREATE FUNCTION incommon_invalidate_native_dm_account_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."cancelledAt" IS NULL AND NEW."completedAt" IS NULL THEN PERFORM incommon_invalidate_native_dm_owner(NEW."userId"); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_account_deleting AFTER INSERT OR UPDATE OF "cancelledAt","completedAt" ON "account_deletion"
FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_account_deletion();
CREATE FUNCTION incommon_invalidate_native_dm_user_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD."suspendedUntil",OLD."chatWhoCanMessage",OLD."isPrivate") IS DISTINCT FROM
    (NEW."suspendedUntil",NEW."chatWhoCanMessage",NEW."isPrivate") THEN
    PERFORM incommon_invalidate_native_dm_owner(NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_user_policy AFTER UPDATE OF "suspendedUntil","chatWhoCanMessage","isPrivate" ON "user"
FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_user_policy();

CREATE FUNCTION incommon_invalidate_native_dm_pair(a TEXT,b TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id IN (a,b) ORDER BY id FOR UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated' FROM "native_mls_device" x,"native_mls_device" y
  WHERE g.state<>'invalidated' AND x.id=g."coordinatorDeviceId" AND y.id=g."peerDeviceId"
    AND ((x."ownerId"=a AND y."ownerId"=b) OR (x."ownerId"=b AND y."ownerId"=a));
END $$;
CREATE FUNCTION incommon_invalidate_native_dm_block() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM incommon_invalidate_native_dm_pair(NEW."blockerId",NEW."blockedId"); RETURN NEW; END $$;
CREATE TRIGGER native_dm_block_invalidate AFTER INSERT ON "blocked_user" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_block();

-- Removing a relationship may tighten either peer's DM policy. Conservative
-- restart is needed even if a different policy would still permit messages.
CREATE FUNCTION incommon_invalidate_native_dm_unfollow() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM incommon_invalidate_native_dm_pair(OLD."followerId",OLD."followingId"); RETURN OLD; END $$;
CREATE TRIGGER native_dm_follow_invalidate AFTER DELETE ON "follow" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_unfollow();

CREATE FUNCTION incommon_invalidate_native_dm_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status='pending' THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    UPDATE "native_mls_dm_generation" SET state='invalidated' WHERE "conversationId"=NEW."conversationId" AND state<>'invalidated';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_dm_pending_invitation AFTER INSERT OR UPDATE OF status,"conversationId" ON "conversation_join_request"
FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_native_dm_invitation();
COMMIT;
