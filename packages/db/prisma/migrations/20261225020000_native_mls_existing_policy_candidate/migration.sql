BEGIN;

CREATE TABLE "native_mls_existing_policy" (
  "id" TEXT NOT NULL PRIMARY KEY CHECK (id='private-human-v1'),
  "state" TEXT NOT NULL DEFAULT 'disabled',
  "frozenAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  CHECK ((state='disabled' AND "frozenAt" IS NULL AND "completedAt" IS NULL) OR
    (state='frozen' AND "frozenAt" IS NOT NULL AND "completedAt" IS NULL) OR
    (state='complete' AND "frozenAt" IS NOT NULL AND "completedAt" IS NOT NULL AND "completedAt">="frozenAt"))
);
INSERT INTO "native_mls_existing_policy" (id) VALUES ('private-human-v1');

CREATE TABLE "native_mls_existing_required" (
  "conversationId" TEXT NOT NULL PRIMARY KEY,
  "policyId" TEXT NOT NULL,
  "archiveClosedAt" TIMESTAMP(3) NOT NULL,
  "requiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "legacyUploadDrainUntil" TIMESTAMP(3),
  "predecessorGeneration" INTEGER,
  "predecessorGroupId" TEXT,
  "predecessorRosterHash" TEXT,
  "creationWitness" TEXT NOT NULL,
  CHECK (("predecessorGeneration" IS NULL AND "predecessorGroupId" IS NULL AND "predecessorRosterHash" IS NULL) OR
    ("predecessorGeneration" BETWEEN 1 AND 8 AND "predecessorGroupId" IS NOT NULL AND "predecessorRosterHash" IS NOT NULL))
);
CREATE INDEX "native_mls_existing_required_policyId_idx" ON "native_mls_existing_required"("policyId");
ALTER TABLE "native_mls_existing_required" ADD CONSTRAINT "native_mls_existing_required_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"(id) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_existing_required" ADD CONSTRAINT "native_mls_existing_required_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "native_mls_existing_policy"(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "native_mls_existing_archive_audience" (
  "conversationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "entitlementAtFence" TEXT NOT NULL CHECK ("entitlementAtFence" IN ('active','dm-request')),
  PRIMARY KEY ("conversationId","userId")
);
CREATE INDEX "native_mls_existing_archive_audience_userId_conversationId_idx" ON "native_mls_existing_archive_audience"("userId","conversationId");
ALTER TABLE "native_mls_existing_archive_audience" ADD CONSTRAINT "native_mls_existing_archive_audience_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "native_mls_existing_required"("conversationId") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "native_mls_canceled_schedule" (
  "messageId" TEXT NOT NULL PRIMARY KEY,
  "conversationId" TEXT NOT NULL,
  "senderId" TEXT NOT NULL,
  "policyId" TEXT NOT NULL,
  "canceledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reason" TEXT NOT NULL CHECK (reason='mandatory-encryption')
);
CREATE INDEX "native_mls_canceled_schedule_senderId_conversationId_idx" ON "native_mls_canceled_schedule"("senderId","conversationId");
CREATE INDEX "native_mls_canceled_schedule_conversationId_idx" ON "native_mls_canceled_schedule"("conversationId");
CREATE INDEX "native_mls_canceled_schedule_policyId_idx" ON "native_mls_canceled_schedule"("policyId");
ALTER TABLE "native_mls_canceled_schedule" ADD CONSTRAINT "native_mls_canceled_schedule_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "message"(id) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_canceled_schedule" ADD CONSTRAINT "native_mls_canceled_schedule_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "native_mls_existing_required"("conversationId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_canceled_schedule" ADD CONSTRAINT "native_mls_canceled_schedule_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "native_mls_existing_policy"(id) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Eligibility is intentionally independent of MLS roster size or device
-- availability. Existing closed transports stay independently selected.
CREATE FUNCTION incommon_native_existing_eligible(cid TEXT) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "conversation" c WHERE c.id=cid AND c.type IN ('dm','group') AND NOT c."isPublic" AND c."spaceId" IS NULL
    AND NOT c."plaintextWritesClosed" AND NOT EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=c.id)
    AND NOT EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=c.id)
    AND NOT EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=c.id))
$$;

-- An explicitly authorized local operator may freeze the database only after
-- the durable new-birth gate is already active. The activation holds the
-- policy row exclusively and never scans/locks conversation parents. A
-- completion scan is read-only while all mutating admissions are excluded.
CREATE FUNCTION incommon_guard_native_existing_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'NATIVE_EXISTING_POLICY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN RETURN OLD; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW."frozenAt" IS DISTINCT FROM OLD."frozenAt" OR NEW."completedAt" IS DISTINCT FROM OLD."completedAt" THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_POLICY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF OLD.state='disabled' AND NEW.state='frozen' THEN
    IF NOT EXISTS (SELECT 1 FROM "native_mls_creation_policy" WHERE id='private-human' AND enabled) THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_REQUIRES_BIRTH_POLICY' USING ERRCODE='23514'; END IF;
    NEW."frozenAt":=clock_timestamp() AT TIME ZONE 'UTC';
  ELSIF OLD.state='frozen' AND NEW.state='complete' THEN
    IF EXISTS (SELECT 1 FROM "conversation" c WHERE incommon_native_existing_eligible(c.id)) THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_CONVERSION_PENDING' USING ERRCODE='23514'; END IF;
    NEW."completedAt":=clock_timestamp() AT TIME ZONE 'UTC';
  ELSE RAISE EXCEPTION 'NATIVE_EXISTING_POLICY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_existing_policy"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_existing_policy();

-- Read predicates do not themselves authorize archive access or device use.
CREATE FUNCTION incommon_native_existing_frozen(cid TEXT) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=cid)
    OR (EXISTS (SELECT 1 FROM "native_mls_existing_policy" WHERE id='private-human-v1' AND state IN ('frozen','complete'))
      AND incommon_native_existing_eligible(cid))
$$;
CREATE FUNCTION incommon_effective_plaintext_closed(cid TEXT) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT "plaintextWritesClosed" FROM "conversation" WHERE id=cid),true) OR incommon_native_existing_frozen(cid)
$$;

-- All mutating ordinary admissions serialize parent -> new-birth policy
-- shared -> existing policy shared, even when disabled. Old repeatable-read
-- snapshots cannot cross a committed policy change via SELECT ... FOR SHARE.
CREATE FUNCTION incommon_lock_native_existing_policy() RETURNS "native_mls_existing_policy" LANGUAGE plpgsql AS $$
DECLARE p "native_mls_existing_policy"%ROWTYPE;
BEGIN
  PERFORM id FROM "native_mls_creation_policy" WHERE id='private-human' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_REQUIRED_POLICY_MISSING' USING ERRCODE='23514'; END IF;
  SELECT * INTO p FROM "native_mls_existing_policy" WHERE id='private-human-v1' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_EXISTING_POLICY_MISSING' USING ERRCODE='23514'; END IF;
  RETURN p;
END $$;
-- Mutating callers hold the actual parent lock first. Use the row returned
-- by SELECT FOR SHARE, not a read predicate's possibly older statement snapshot.
CREATE FUNCTION incommon_native_existing_frozen_locked(cid TEXT) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE p "native_mls_existing_policy"%ROWTYPE;
BEGIN
  p:=incommon_lock_native_existing_policy();
  RETURN EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=cid)
    OR (p.state IN ('frozen','complete') AND incommon_native_existing_eligible(cid));
END $$;
CREATE FUNCTION incommon_native_existing_migrating_locked(cid TEXT) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  RETURN incommon_native_existing_frozen_locked(cid) AND NOT EXISTS
    (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=cid AND "creationWitness"<>pg_current_xact_id()::text);
END $$;
CREATE FUNCTION incommon_locked_effective_plaintext_closed(cid TEXT) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE closed boolean;
DECLARE frozen boolean;
BEGIN
  SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id=cid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN true; END IF;
  frozen:=incommon_native_existing_frozen_locked(cid);
  RETURN closed OR frozen;
END $$;

-- Distinguish publication from a due timestamp. A side row with mismatched
-- parent/sender is not proof of actual delivery.
CREATE FUNCTION incommon_native_existing_delivered(mid TEXT, cutoff TIMESTAMP) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "message" m WHERE m.id=mid AND m."createdAt"<=cutoff
    AND (m."scheduledAt" IS NULL OR (m."scheduledAt"<=cutoff AND EXISTS
      (SELECT 1 FROM "message_meta" s WHERE s."messageId"=m.id AND s."conversationId"=m."conversationId" AND s."senderId"=m."senderId" AND s."publishedAt"<=cutoff))))
$$;
CREATE FUNCTION incommon_native_existing_published(mid TEXT) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "message" m JOIN "native_mls_existing_required" r ON r."conversationId"=m."conversationId" WHERE m.id=mid
    AND incommon_native_existing_delivered(m.id,r."archiveClosedAt")
    AND NOT EXISTS (SELECT 1 FROM "native_mls_canceled_schedule" t WHERE t."messageId"=m.id))
$$;
CREATE FUNCTION incommon_native_existing_held(mid TEXT) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM "native_mls_canceled_schedule" WHERE "messageId"=mid)
    OR EXISTS (SELECT 1 FROM "message" m JOIN "native_mls_existing_policy" p ON p.id='private-human-v1'
      WHERE m.id=mid AND m."scheduledAt" IS NOT NULL AND m."deletedAt" IS NULL AND p.state IN ('frozen','complete')
        AND incommon_native_existing_eligible(m."conversationId") AND NOT incommon_native_existing_delivered(m.id,p."frozenAt"))
$$;

-- Canonical predecessor high-water metadata. Actual group identity is never
-- reconstructed from plaintext or fabricated by the policy conversion.
CREATE FUNCTION incommon_native_existing_predecessor(cid TEXT)
RETURNS TABLE(generation INTEGER,"groupId" TEXT,"rosterHash" TEXT) LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "native_mls_v3_head" WHERE "conversationId"=cid) THEN
    RETURN QUERY SELECT g.generation,g."groupId",g."rosterHash" FROM "native_mls_v3_head" h JOIN "native_mls_v3_generation" g
      ON g."conversationId"=h."conversationId" AND g.generation=h.generation WHERE h."conversationId"=cid;
    IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_EXISTING_PREDECESSOR_MISSING' USING ERRCODE='23514'; END IF;
  ELSIF EXISTS (SELECT 1 FROM "native_mls_dm_v2_head" WHERE "conversationId"=cid) THEN
    RETURN QUERY SELECT g.generation,g."groupId",g."rosterHash" FROM "native_mls_dm_v2_head" h JOIN "native_mls_dm_v2_generation" g
      ON g."conversationId"=h."conversationId" AND g.generation=h.generation WHERE h."conversationId"=cid;
    IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_EXISTING_PREDECESSOR_MISSING' USING ERRCODE='23514'; END IF;
  ELSE
    RETURN QUERY SELECT g.generation,g."groupId",g."rosterHash" FROM "native_mls_dm_v1_predecessor" g WHERE g."conversationId"=cid;
  END IF;
END $$;

CREATE FUNCTION incommon_guard_native_existing_required() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "conversation"%ROWTYPE;
DECLARE p "native_mls_existing_policy"%ROWTYPE;
DECLARE prior RECORD;
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN RAISE EXCEPTION 'NATIVE_EXISTING_MARKER_IMMUTABLE' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'NATIVE_EXISTING_MARKER_IMMUTABLE' USING ERRCODE='23514'; END IF;
  SELECT * INTO c FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_EXISTING_SCOPE' USING ERRCODE='23514'; END IF;
  p:=incommon_lock_native_existing_policy();
  SELECT * INTO prior FROM incommon_native_existing_predecessor(c.id);
  IF p.state NOT IN ('frozen','complete') OR NOT incommon_native_existing_eligible(c.id)
    OR EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=c.id)
    OR NEW."policyId"<>p.id OR NEW."archiveClosedAt" IS DISTINCT FROM p."frozenAt"
    OR NEW."legacyUploadDrainUntil" IS DISTINCT FROM c."legacyChatUploadUntil"
    OR NEW."creationWitness" IS DISTINCT FROM pg_current_xact_id()::text
    OR (NEW."predecessorGeneration",NEW."predecessorGroupId",NEW."predecessorRosterHash") IS DISTINCT FROM (prior.generation,prior."groupId",prior."rosterHash")
  THEN RAISE EXCEPTION 'NATIVE_EXISTING_MARKER_SCOPE' USING ERRCODE='23514'; END IF;
  NEW."requiredAt":=clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_marker_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_existing_required"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_existing_required();

CREATE FUNCTION incommon_native_existing_expected_audience(cid TEXT)
RETURNS TABLE("userId" TEXT,"entitlementAtFence" TEXT) LANGUAGE sql STABLE AS $$
  SELECT p."userId",CASE WHEN p.status='active' THEN 'active' ELSE 'dm-request' END
  FROM "conversation_participant" p JOIN "conversation" c ON c.id=p."conversationId"
  WHERE c.id=cid AND (p.status='active' OR (c.type='dm' AND p.status='request'))
$$;
CREATE FUNCTION incommon_native_existing_expected_holds(cid TEXT,cutoff TIMESTAMP)
RETURNS TABLE("messageId" TEXT,"senderId" TEXT) LANGUAGE sql STABLE AS $$
  SELECT m.id,m."senderId" FROM "message" m WHERE m."conversationId"=cid AND m."deletedAt" IS NULL
    AND m."scheduledAt" IS NOT NULL AND NOT incommon_native_existing_delivered(m.id,cutoff)
$$;
CREATE FUNCTION incommon_guard_native_existing_audience() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "native_mls_existing_required"%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN RAISE EXCEPTION 'NATIVE_EXISTING_AUDIENCE_IMMUTABLE' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'NATIVE_EXISTING_AUDIENCE_IMMUTABLE' USING ERRCODE='23514'; END IF;
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  SELECT * INTO r FROM "native_mls_existing_required" WHERE "conversationId"=NEW."conversationId";
  IF NOT FOUND OR r."creationWitness" IS DISTINCT FROM pg_current_xact_id()::text OR
    NOT EXISTS (SELECT 1 FROM incommon_native_existing_expected_audience(NEW."conversationId") a
      WHERE a."userId"=NEW."userId" AND a."entitlementAtFence"=NEW."entitlementAtFence")
  THEN RAISE EXCEPTION 'NATIVE_EXISTING_AUDIENCE_SCOPE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_audience_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_existing_archive_audience"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_existing_audience();

CREATE FUNCTION incommon_guard_native_existing_canceled_schedule() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "native_mls_existing_required"%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") AND EXISTS (SELECT 1 FROM "message" WHERE id=OLD."messageId") THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_SCHEDULE_IMMUTABLE' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'NATIVE_EXISTING_SCHEDULE_IMMUTABLE' USING ERRCODE='23514'; END IF;
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  SELECT * INTO r FROM "native_mls_existing_required" WHERE "conversationId"=NEW."conversationId";
  IF NOT FOUND OR r."creationWitness" IS DISTINCT FROM pg_current_xact_id()::text OR r."policyId"<>NEW."policyId" OR NEW.reason<>'mandatory-encryption'
    OR NOT EXISTS (SELECT 1 FROM incommon_native_existing_expected_holds(NEW."conversationId",r."archiveClosedAt") h
      WHERE h."messageId"=NEW."messageId" AND h."senderId"=NEW."senderId")
  THEN RAISE EXCEPTION 'NATIVE_EXISTING_SCHEDULE_SCOPE' USING ERRCODE='23514'; END IF;
  NEW."canceledAt":=r."requiredAt";
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_canceled_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_canceled_schedule"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_existing_canceled_schedule();

-- Same-transaction initialization, exact immutable audience and all pending
-- publication holds. Compare both directions; no injected audience or missing
-- hold can authorize physical closure. Check again at commit.
CREATE FUNCTION incommon_check_native_existing_marker(cid TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r "native_mls_existing_required"%ROWTYPE;
DECLARE c "conversation"%ROWTYPE;
BEGIN
  SELECT * INTO c FROM "conversation" WHERE id=cid FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT * INTO r FROM "native_mls_existing_required" WHERE "conversationId"=cid;
  IF NOT FOUND OR r."creationWitness" IS DISTINCT FROM pg_current_xact_id()::text
    OR c.type NOT IN ('dm','group') OR c."isPublic" OR c."spaceId" IS NOT NULL
    OR EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=cid)
    OR EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=cid)
    OR EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=cid)
    OR EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=cid)
    OR c."legacyChatUploadUntil" IS DISTINCT FROM r."legacyUploadDrainUntil"
    OR EXISTS ((SELECT * FROM incommon_native_existing_expected_audience(cid))
      EXCEPT (SELECT "userId","entitlementAtFence" FROM "native_mls_existing_archive_audience" WHERE "conversationId"=cid))
    OR EXISTS ((SELECT "userId","entitlementAtFence" FROM "native_mls_existing_archive_audience" WHERE "conversationId"=cid)
      EXCEPT (SELECT * FROM incommon_native_existing_expected_audience(cid)))
    OR EXISTS ((SELECT * FROM incommon_native_existing_expected_holds(cid,r."archiveClosedAt"))
      EXCEPT (SELECT "messageId","senderId" FROM "native_mls_canceled_schedule" WHERE "conversationId"=cid))
    OR EXISTS ((SELECT "messageId","senderId" FROM "native_mls_canceled_schedule" WHERE "conversationId"=cid)
      EXCEPT (SELECT * FROM incommon_native_existing_expected_holds(cid,r."archiveClosedAt")))
  THEN RAISE EXCEPTION 'NATIVE_EXISTING_MARKER_INCOMPLETE' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION incommon_require_native_existing_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "conversation" WHERE id=NEW."conversationId") THEN RETURN NULL; END IF;
  PERFORM incommon_check_native_existing_marker(NEW."conversationId");
  IF NOT EXISTS (SELECT 1 FROM "conversation" WHERE id=NEW."conversationId" AND "plaintextWritesClosed") THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_REQUIRES_FENCE' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_existing_requires_fence AFTER INSERT ON "native_mls_existing_required"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_require_native_existing_fence();

-- Caller is a trusted bounded operator/worker, never a participant endpoint.
-- All evidence derives from database rows; no user supplied audience/cutoff.
-- SKIP LOCKED on parent/accounts and NOWAIT on scheduled child keys avoids
-- parent/child inversion against a stale scheduler or account mutation.
CREATE FUNCTION incommon_convert_native_existing_required(cid TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE c "conversation"%ROWTYPE;
DECLARE p "native_mls_existing_policy"%ROWTYPE;
DECLARE prior RECORD;
DECLARE member_id TEXT;
DECLARE pending_id TEXT;
BEGIN
  SELECT * INTO c FROM "conversation" WHERE id=cid FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=cid) THEN RETURN 'blocked'; END IF;
    RETURN 'skipped';
  END IF;
  p:=incommon_lock_native_existing_policy();
  IF p.state NOT IN ('frozen','complete') THEN RETURN 'blocked'; END IF;
  IF EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=cid) THEN
    IF c."plaintextWritesClosed" THEN RETURN 'already'; END IF;
    RAISE EXCEPTION 'NATIVE_EXISTING_REQUIRES_FENCE' USING ERRCODE='23514';
  END IF;
  IF NOT incommon_native_existing_eligible(cid) THEN RETURN 'skipped'; END IF;
  IF EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=cid) THEN RETURN 'blocked'; END IF;
  FOR member_id IN SELECT a."userId" FROM incommon_native_existing_expected_audience(cid) a ORDER BY a."userId" COLLATE "C"
  LOOP
    PERFORM id FROM "user" WHERE id=member_id FOR NO KEY UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN 'blocked'; END IF;
  END LOOP;
  BEGIN
    FOR pending_id IN SELECT h."messageId" FROM incommon_native_existing_expected_holds(cid,p."frozenAt") h ORDER BY h."messageId" COLLATE "C"
    LOOP
      PERFORM id FROM "message" WHERE id=pending_id FOR KEY SHARE NOWAIT;
      IF NOT FOUND THEN RETURN 'blocked'; END IF;
    END LOOP;
  EXCEPTION WHEN lock_not_available THEN RETURN 'blocked';
  END;
  SELECT * INTO prior FROM incommon_native_existing_predecessor(cid);
  INSERT INTO "native_mls_existing_required" ("conversationId","policyId","archiveClosedAt","legacyUploadDrainUntil","predecessorGeneration","predecessorGroupId","predecessorRosterHash","creationWitness")
    VALUES (cid,p.id,p."frozenAt",c."legacyChatUploadUntil",prior.generation,prior."groupId",prior."rosterHash",pg_current_xact_id()::text);
  INSERT INTO "native_mls_existing_archive_audience" ("conversationId","userId","entitlementAtFence")
    SELECT cid,a."userId",a."entitlementAtFence" FROM incommon_native_existing_expected_audience(cid) a;
  INSERT INTO "native_mls_canceled_schedule" ("messageId","conversationId","senderId","policyId",reason)
    SELECT h."messageId",cid,h."senderId",p.id,'mandatory-encryption' FROM incommon_native_existing_expected_holds(cid,p."frozenAt") h;
  UPDATE "conversation" SET "plaintextWritesClosed"=true WHERE id=cid;
  RETURN 'converted';
END $$;

CREATE OR REPLACE FUNCTION incommon_close_legacy_writes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE native_marker "native_mls_cutover"%ROWTYPE;
BEGIN
  IF OLD."plaintextWritesClosed" AND NOT NEW."plaintextWritesClosed" THEN RAISE EXCEPTION 'LEGACY_WRITES_CANNOT_REOPEN' USING ERRCODE='23514'; END IF;
  IF OLD."plaintextWritesClosed" OR NOT NEW."plaintextWritesClosed" THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'LEGACY_CLOSURE_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
  IF TG_TABLE_NAME='conversation' THEN
    IF EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=OLD.id) THEN
      IF (OLD.type,OLD."isPublic",OLD."spaceId",OLD."legacyChatUploadUntil") IS DISTINCT FROM (NEW.type,NEW."isPublic",NEW."spaceId",NEW."legacyChatUploadUntil") THEN
        RAISE EXCEPTION 'NATIVE_EXISTING_MARKER_SCOPE' USING ERRCODE='23514'; END IF;
      PERFORM incommon_check_native_existing_marker(OLD.id);
      RETURN NEW;
    END IF;
    PERFORM incommon_lock_native_existing_policy();
    IF incommon_native_existing_frozen_locked(OLD.id) THEN RAISE EXCEPTION 'NATIVE_EXISTING_POLICY_PENDING' USING ERRCODE='23514'; END IF;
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

CREATE OR REPLACE FUNCTION incommon_require_legacy_writer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
DECLARE tracked_ordinary boolean;
BEGIN
  IF TG_TABLE_NAME='bot_message' THEN
    SELECT "plaintextWritesClosed" INTO closed FROM "bot_conversation" WHERE id=NEW."conversationId" FOR NO KEY UPDATE;
  ELSIF TG_TABLE_NAME='live_room_message' THEN
    SELECT "plaintextWritesClosed" INTO closed FROM "live_room" WHERE id=NEW."roomId" FOR NO KEY UPDATE;
  ELSE
    SELECT c."plaintextWritesClosed",CASE WHEN c."nativeMlsCreationWitness" IS NOT NULL AND c.type IN ('dm','group') AND NOT c."isPublic" AND c."spaceId" IS NULL
      THEN NOT EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=c.id) ELSE false END
      INTO closed,tracked_ordinary FROM "conversation" c WHERE id=NEW."conversationId" FOR NO KEY UPDATE OF c;
  END IF;
  IF TG_TABLE_NAME NOT IN ('bot_message','live_room_message') THEN
    PERFORM incommon_lock_native_existing_policy();
    closed:=closed OR incommon_native_existing_frozen_locked(NEW."conversationId");
  END IF;
  IF closed IS DISTINCT FROM false OR tracked_ordinary IS TRUE THEN
    RAISE EXCEPTION 'LEGACY_PLAINTEXT_WRITE_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION incommon_archive_message_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id=OLD."conversationId" FOR NO KEY UPDATE;
  IF closed IS DISTINCT FROM true AND TG_TABLE_NAME<>'message' THEN
    SELECT c."plaintextWritesClosed" INTO closed FROM "message" m JOIN "conversation" c ON c.id=m."conversationId"
      WHERE m.id=OLD."messageId" FOR NO KEY UPDATE OF c;
  END IF;
  PERFORM incommon_lock_native_existing_policy();
  closed:=COALESCE(closed,false) OR incommon_native_existing_frozen_locked(OLD."conversationId");
  IF TG_TABLE_NAME<>'message' THEN
    closed:=closed OR EXISTS (SELECT 1 FROM "message" m WHERE m.id=OLD."messageId" AND incommon_native_existing_frozen_locked(m."conversationId"));
  END IF;
  IF closed IS DISTINCT FROM true THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='message' THEN
    IF (to_jsonb(NEW)-ARRAY['content','mediaUrl','sticker','deletedAt','replyToId','forwardedFromId'])
       IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['content','mediaUrl','sticker','deletedAt','replyToId','forwardedFromId'])
       OR (NEW.content IS DISTINCT FROM OLD.content AND NEW.content IS NOT NULL)
       OR (NEW."mediaUrl" IS DISTINCT FROM OLD."mediaUrl" AND NEW."mediaUrl" IS NOT NULL)
       OR (NEW.sticker IS DISTINCT FROM OLD.sticker AND NEW.sticker IS NOT NULL)
       OR (NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" AND (NEW."deletedAt" IS NULL OR OLD."deletedAt" IS NOT NULL))
       OR (NEW."replyToId" IS DISTINCT FROM OLD."replyToId" AND NEW."replyToId" IS NOT NULL)
       OR (NEW."forwardedFromId" IS DISTINCT FROM OLD."forwardedFromId" AND NEW."forwardedFromId" IS NOT NULL)
       THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='message_meta' THEN
    IF (to_jsonb(NEW)-ARRAY['mediaKey','updatedAt']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['mediaKey','updatedAt'])
       OR (NEW."mediaKey" IS DISTINCT FROM OLD."mediaKey" AND NEW."mediaKey" IS NOT NULL)
       THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION incommon_archive_side_reference_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  IF TG_OP='UPDATE' AND NEW."messageId"=OLD."messageId" AND NEW."conversationId"=OLD."conversationId" THEN
    RETURN NEW; -- archive update guard checks the unchanged parent below
  END IF;
  SELECT c."plaintextWritesClosed" INTO closed FROM "message" m
    JOIN "conversation" c ON c.id=m."conversationId"
    WHERE m.id=NEW."messageId" FOR NO KEY UPDATE OF c;
  PERFORM incommon_lock_native_existing_policy();
  closed:=COALESCE(closed,false) OR EXISTS (SELECT 1 FROM "message" m WHERE m.id=NEW."messageId" AND incommon_native_existing_frozen_locked(m."conversationId"));
  IF closed IS TRUE THEN
    RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION incommon_archive_side_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT c."plaintextWritesClosed" INTO closed FROM "message" m JOIN "conversation" c ON c.id=m."conversationId"
    WHERE m.id=NEW."messageId" FOR NO KEY UPDATE OF c;
  PERFORM incommon_lock_native_existing_policy();
  closed:=closed OR EXISTS (SELECT 1 FROM "message" m WHERE m.id=NEW."messageId" AND incommon_native_existing_frozen_locked(m."conversationId"));
  IF closed IS DISTINCT FROM false THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' THEN
    SELECT c."plaintextWritesClosed" INTO closed FROM "message" m JOIN "conversation" c ON c.id=m."conversationId"
      WHERE m.id=OLD."messageId" FOR NO KEY UPDATE OF c;
    closed:=closed OR EXISTS (SELECT 1 FROM "message" m WHERE m.id=OLD."messageId" AND incommon_native_existing_frozen_locked(m."conversationId"));
    IF closed IS DISTINCT FROM false THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION incommon_guard_legacy_upload_lease() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM incommon_lock_native_existing_policy();
  IF NEW."legacyChatUploadUntil" IS DISTINCT FROM OLD."legacyChatUploadUntil" AND (
    incommon_native_existing_frozen_locked(OLD.id) OR
    NEW."plaintextWritesClosed" OR (OLD."legacyChatUploadUntil" > (clock_timestamp() AT TIME ZONE 'UTC')
      AND (NEW."legacyChatUploadUntil" IS NULL OR NEW."legacyChatUploadUntil" < OLD."legacyChatUploadUntil"))) THEN
    RAISE EXCEPTION 'LEGACY_UPLOAD_LEASE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- Even a stale server copying a reference into an otherwise open destination
-- cannot implicitly forward/reply with archived plaintext. Skip a contended
-- source lock rather than wait while holding a different destination parent.
CREATE FUNCTION incommon_guard_existing_message_reference() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_id TEXT;
DECLARE source_parent TEXT;
DECLARE refs TEXT[];
BEGIN
  IF TG_OP='UPDATE' THEN
    refs:=ARRAY[CASE WHEN NEW."replyToId" IS DISTINCT FROM OLD."replyToId" THEN NEW."replyToId" END,
      CASE WHEN NEW."forwardedFromId" IS DISTINCT FROM OLD."forwardedFromId" THEN NEW."forwardedFromId" END];
  ELSE refs:=ARRAY[NEW."replyToId",NEW."forwardedFromId"]; END IF;
  FOR source_id IN SELECT DISTINCT x FROM unnest(refs) x WHERE x IS NOT NULL
  LOOP
    SELECT "conversationId" INTO source_parent FROM "message" WHERE id=source_id;
    IF FOUND THEN
      PERFORM id FROM "conversation" WHERE id=source_parent FOR NO KEY UPDATE SKIP LOCKED;
      IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_EXISTING_REFERENCE_CONTENDED' USING ERRCODE='23514'; END IF;
      PERFORM incommon_lock_native_existing_policy();
      IF incommon_locked_effective_plaintext_closed(source_parent) THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514'; END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_message_reference_guard BEFORE INSERT OR UPDATE OF "replyToId","forwardedFromId" ON "message"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_message_reference();

-- A stale expiry worker may try a physical DELETE. Retain unpublished held
-- drafts unless the sender explicitly erased the row or normal account/thread
-- cascade removes its parent. Do not prohibit one-way authorized erasure.
CREATE FUNCTION incommon_guard_existing_held_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "conversation" WHERE id=OLD."conversationId" FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN OLD; END IF;
  PERFORM incommon_lock_native_existing_policy();
  IF OLD."deletedAt" IS NULL AND EXISTS (SELECT 1 FROM "user" WHERE id=OLD."senderId") AND
    (EXISTS (SELECT 1 FROM "native_mls_canceled_schedule" WHERE "messageId"=OLD.id) OR
      (OLD."scheduledAt" IS NOT NULL AND incommon_native_existing_migrating_locked(OLD."conversationId") AND NOT
        incommon_native_existing_delivered(OLD.id,(SELECT "frozenAt" FROM "native_mls_existing_policy" WHERE id='private-human-v1')))) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_HELD_SCHEDULE' USING ERRCODE='23514'; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER native_existing_held_delete_guard BEFORE DELETE ON "message"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_held_delete();
CREATE FUNCTION incommon_guard_existing_held_meta_delete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m "message"%ROWTYPE;
BEGIN
  SELECT * INTO m FROM "message" WHERE id=OLD."messageId";
  IF NOT FOUND OR m."deletedAt" IS NOT NULL THEN RETURN OLD; END IF;
  PERFORM id FROM "conversation" WHERE id=m."conversationId" FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN OLD; END IF;
  PERFORM incommon_lock_native_existing_policy();
  IF EXISTS (SELECT 1 FROM "user" WHERE id=m."senderId") AND
    (EXISTS (SELECT 1 FROM "native_mls_canceled_schedule" WHERE "messageId"=m.id) OR
      (m."scheduledAt" IS NOT NULL AND incommon_native_existing_migrating_locked(m."conversationId") AND NOT
        incommon_native_existing_delivered(m.id,(SELECT "frozenAt" FROM "native_mls_existing_policy" WHERE id='private-human-v1')))) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_HELD_SCHEDULE' USING ERRCODE='23514'; END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER native_existing_held_meta_delete_guard BEFORE DELETE ON "message_meta"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_held_meta_delete();

CREATE FUNCTION incommon_guard_existing_conversation_class() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p "native_mls_existing_policy"%ROWTYPE;
DECLARE old_target boolean;
DECLARE new_target boolean;
BEGIN
  p:=incommon_lock_native_existing_policy();
  IF TG_OP='INSERT' THEN RETURN NEW; END IF;
  IF p.state NOT IN ('frozen','complete') THEN RETURN NEW; END IF;
  old_target:=incommon_native_existing_frozen_locked(OLD.id);
  new_target:=NEW.type IN ('dm','group') AND NOT NEW."isPublic" AND NEW."spaceId" IS NULL AND NOT NEW."plaintextWritesClosed"
    AND NOT EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=OLD.id);
  IF (NEW.id,NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.id,OLD.type,OLD."isPublic",OLD."spaceId") AND (old_target OR new_target) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_CLASS_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_class_guard BEFORE INSERT OR UPDATE OF id,type,"isPublic","spaceId" ON "conversation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_conversation_class();

-- Project association is measured from the actual relation, not a label.
-- A newly-detached ordinary private orphan cannot become writable. Defer the
-- detach check so a lawful transaction deleting the whole parent still works.
CREATE FUNCTION incommon_guard_existing_project_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."conversationId" IS NOT NULL THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    PERFORM incommon_lock_native_existing_policy();
    IF incommon_native_existing_frozen_locked(NEW."conversationId") THEN RAISE EXCEPTION 'NATIVE_EXISTING_CLASS_IMMUTABLE' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_project_link_guard BEFORE INSERT OR UPDATE OF "conversationId" ON "project"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_project_link();
CREATE FUNCTION incommon_check_existing_project_detach() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."conversationId" IS NOT NULL AND (TG_OP='DELETE' OR NEW."conversationId" IS DISTINCT FROM OLD."conversationId") THEN
    PERFORM id FROM "conversation" WHERE id=OLD."conversationId" FOR UPDATE;
    IF FOUND THEN
      PERFORM incommon_lock_native_existing_policy();
      IF incommon_native_existing_frozen_locked(OLD."conversationId") AND NOT EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=OLD."conversationId") THEN
        RAISE EXCEPTION 'NATIVE_EXISTING_CLASS_IMMUTABLE' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_existing_project_detach_guard AFTER UPDATE OF "conversationId" OR DELETE ON "project"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_check_existing_project_detach();

-- Pre-marker audience can shrink but cannot broaden. Serialize even while
-- policy disabled, so the freeze timestamp has a coherent membership boundary.
CREATE FUNCTION incommon_guard_existing_membership() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE gap boolean;
DECLARE candidate TEXT;
BEGIN
  IF TG_OP='DELETE' THEN candidate:=OLD."conversationId"; ELSE candidate:=NEW."conversationId"; END IF;
  PERFORM id FROM "conversation" WHERE id=candidate FOR UPDATE;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
  PERFORM incommon_lock_native_existing_policy();
  gap:=incommon_native_existing_migrating_locked(candidate);
  IF EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=candidate AND "creationWitness"=pg_current_xact_id()::text) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_MEMBERSHIP_PENDING' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND OLD."conversationId" IS DISTINCT FROM NEW."conversationId" THEN
    PERFORM id FROM "conversation" WHERE id=OLD."conversationId" FOR UPDATE SKIP LOCKED;
    IF NOT FOUND OR incommon_native_existing_migrating_locked(OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_MEMBERSHIP_PENDING' USING ERRCODE='23514'; END IF;
  END IF;
  IF gap AND (TG_OP='INSERT' OR (NEW."conversationId",NEW."userId",NEW.role) IS DISTINCT FROM (OLD."conversationId",OLD."userId",OLD.role)
    OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('left','removed'))) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_MEMBERSHIP_PENDING' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_membership_guard BEFORE INSERT OR UPDATE OF "conversationId","userId",status,role OR DELETE ON "conversation_participant"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_membership();
CREATE FUNCTION incommon_guard_existing_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE candidate TEXT;
BEGIN
  IF TG_OP='DELETE' THEN candidate:=OLD."conversationId"; ELSE candidate:=NEW."conversationId"; END IF;
  PERFORM id FROM "conversation" WHERE id=candidate FOR UPDATE;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
  PERFORM incommon_lock_native_existing_policy();
  IF EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=candidate AND "creationWitness"=pg_current_xact_id()::text) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_MEMBERSHIP_PENDING' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='UPDATE' AND OLD."conversationId" IS DISTINCT FROM NEW."conversationId" THEN
    PERFORM id FROM "conversation" WHERE id=OLD."conversationId" FOR UPDATE SKIP LOCKED;
    IF NOT FOUND OR incommon_native_existing_migrating_locked(OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_MEMBERSHIP_PENDING' USING ERRCODE='23514'; END IF;
  END IF;
  IF incommon_native_existing_migrating_locked(candidate)
    AND (TG_OP='INSERT' OR (NEW."conversationId",NEW."recipientId",NEW."inviterId") IS DISTINCT FROM (OLD."conversationId",OLD."recipientId",OLD."inviterId")
      OR NEW.status IN ('pending','accepted')) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_MEMBERSHIP_PENDING' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_invitation_guard BEFORE INSERT OR UPDATE OF "conversationId","recipientId","inviterId",status,"expiresAt" OR DELETE ON "conversation_join_request"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_invitation();

CREATE FUNCTION incommon_guard_existing_new_members() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind TEXT;
BEGIN
  IF NEW.status='active' AND EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=NEW."conversationId") THEN
    SELECT type INTO kind FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    -- Oversized historical rosters convert without ejecting anyone. Only
    -- new active admissions face the current pilot cap.
    IF (TG_OP='INSERT' OR OLD.status<>'active' OR (OLD."conversationId",OLD."userId") IS DISTINCT FROM (NEW."conversationId",NEW."userId")) AND
      (NEW.role NOT IN ('owner','admin','moderator','member') OR (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=NEW."conversationId" AND status='active' AND "userId"<>NEW."userId") >= CASE WHEN kind='dm' THEN 2 ELSE 4 END) THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_ROSTER_LIMIT' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_member_limit BEFORE INSERT OR UPDATE OF "conversationId","userId",status,role ON "conversation_participant"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_new_members();

CREATE FUNCTION incommon_guard_existing_legacy_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM incommon_lock_native_existing_policy();
  IF incommon_native_existing_frozen_locked(OLD.id) AND
    ((NEW.announcement IS DISTINCT FROM OLD.announcement AND NEW.announcement IS NOT NULL) OR
      (NEW."disappearingSeconds" IS DISTINCT FROM OLD."disappearingSeconds" AND NEW."disappearingSeconds" IS NOT NULL)) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_LEGACY_SETTINGS' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_legacy_settings_guard BEFORE UPDATE OF announcement,"disappearingSeconds" ON "conversation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_legacy_settings();

-- Old Matrix, v1/v2 and historic-cutover allocations/votes cannot compete
-- with the global freeze or final existing-archive selection.
CREATE FUNCTION incommon_fence_native_existing_competitor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  PERFORM incommon_lock_native_existing_policy();
  IF incommon_native_existing_frozen_locked(NEW."conversationId") THEN
    -- Restrictive retirement of a pre-existing, open competing Matrix
    -- configuration remains possible for leave/block/account deletion.
    IF TG_OP='UPDATE' AND TG_TABLE_NAME='secure_conversation_generation' AND to_jsonb(NEW)->>'status'='invalidated'
      AND (to_jsonb(NEW)-ARRAY['status','invalidatedAt'])=(to_jsonb(OLD)-ARRAY['status','invalidatedAt']) THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND TG_TABLE_NAME='secure_conversation' AND (to_jsonb(NEW)-'epoch')=(to_jsonb(OLD)-'epoch')
      AND (to_jsonb(NEW)->>'epoch')::integer=(to_jsonb(OLD)->>'epoch')::integer+1
      AND EXISTS (SELECT 1 FROM "secure_conversation_generation" WHERE "conversationId"=NEW."conversationId" AND epoch=(to_jsonb(OLD)->>'epoch')::integer AND status='invalidated') THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'NATIVE_EXISTING_COMPETING_TRANSPORT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_existing_matrix_parent_fence BEFORE INSERT OR UPDATE ON "secure_conversation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_existing_competitor();
CREATE TRIGGER native_existing_matrix_generation_fence BEFORE INSERT OR UPDATE ON "secure_conversation_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_existing_competitor();
CREATE TRIGGER native_existing_matrix_consent_fence BEFORE INSERT OR UPDATE ON "secure_conversation_consent" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_existing_competitor();
CREATE TRIGGER native_existing_cutover_fence BEFORE INSERT OR UPDATE ON "native_mls_cutover" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_existing_competitor();
CREATE TRIGGER native_existing_cutover_approval_fence BEFORE INSERT OR UPDATE ON "native_mls_cutover_approval" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_existing_competitor();
CREATE TRIGGER native_existing_cutover_receipt_fence BEFORE INSERT OR UPDATE ON "native_mls_cutover_receipt" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_existing_competitor();

-- All old native writes stop in the freeze gap. Allow exact terminal
-- invalidation for lifecycle/physical fence and retired storage cleanup.
-- Once converted, only strictly newer V3 generations can mutate transport.
CREATE FUNCTION incommon_guard_existing_native_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r "native_mls_existing_required"%ROWTYPE;
DECLARE g INTEGER;
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  PERFORM incommon_lock_native_existing_policy();
  IF NOT incommon_native_existing_frozen_locked(NEW."conversationId") THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND TG_TABLE_NAME IN ('native_mls_dm_generation','native_mls_dm_v2_generation','native_mls_v3_generation') THEN
    IF to_jsonb(NEW)->>'state'='invalidated' AND (to_jsonb(NEW)-'state')=(to_jsonb(OLD)-'state') THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP='UPDATE' AND TG_TABLE_NAME='native_mls_media_object' AND to_jsonb(NEW)->>'state'='retired' THEN RETURN NEW; END IF;
  SELECT * INTO r FROM "native_mls_existing_required" WHERE "conversationId"=NEW."conversationId";
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_EXISTING_POLICY_PENDING' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='native_mls_media_object' THEN
    IF (to_jsonb(NEW)->>'protocol')::integer<>3 OR (r."legacyUploadDrainUntil" IS NOT NULL AND r."legacyUploadDrainUntil">(clock_timestamp() AT TIME ZONE 'UTC')) THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_MEDIA_DRAIN' USING ERRCODE='23514'; END IF;
  ELSIF TG_TABLE_NAME NOT LIKE 'native_mls_v3_%' THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_COMPETING_TRANSPORT' USING ERRCODE='23514';
  END IF;
  IF TG_TABLE_NAME='native_mls_v3_generation' AND TG_OP='INSERT' AND
    ((to_jsonb(NEW)->>'requestPayload')::jsonb->'nativeRequiredLegacyPolicy') IS DISTINCT FROM
      jsonb_build_object('policyId',r."policyId",'archiveClosedAt',to_char(r."archiveClosedAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_REQUEST_BINDING' USING ERRCODE='23514';
  END IF;
  g:=(to_jsonb(NEW)->>'generation')::integer;
  IF g IS NOT NULL AND g<=COALESCE(r."predecessorGeneration",0) THEN
    RAISE EXCEPTION 'NATIVE_EXISTING_PREDECESSOR_FENCED' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'native_mls_dm_generation','native_mls_dm_approval','native_mls_dm_package','native_mls_dm_envelope','native_mls_operation_challenge',
    'native_mls_dm_v2_head','native_mls_dm_v2_generation','native_mls_dm_v2_approval','native_mls_dm_v2_package','native_mls_dm_v2_envelope','native_mls_dm_v2_challenge',
    'native_mls_v3_head','native_mls_v3_generation','native_mls_v3_member','native_mls_v3_approval','native_mls_v3_package','native_mls_v3_envelope','native_mls_v3_challenge',
    'native_mls_media_object'
  ] LOOP
    EXECUTE format('CREATE TRIGGER native_existing_native_write_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION incommon_guard_existing_native_write()',tbl);
  END LOOP;
END $$;

-- Existing closed V3 selection guard recognizes the third immutable marker.
CREATE OR REPLACE FUNCTION incommon_fence_native_cutover_v3() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF closed AND ((NOT EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") AND
    NOT EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW."conversationId") AND
    NOT EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=NEW."conversationId")) OR
    EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=NEW."conversationId")) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_COMPETING_TRANSPORT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
COMMIT;
