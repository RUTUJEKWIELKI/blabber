-- Ordinary private conversation cutover: append-only generation/consent records
-- and a one-way legacy write fence. No key material or message content is copied.
BEGIN;

ALTER TABLE "conversation" ADD COLUMN "legacyChatUploadUntil" TIMESTAMP(3);

CREATE TABLE "secure_conversation" (
  "conversationId" TEXT PRIMARY KEY,
  "epoch" INTEGER NOT NULL DEFAULT 1 CHECK (epoch > 0),
  "archiveMemberIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "archiveClosedAt" TIMESTAMP(3),
  CHECK (("archiveClosedAt" IS NULL AND cardinality("archiveMemberIds")=0) OR
    ("archiveClosedAt" IS NOT NULL AND cardinality("archiveMemberIds") BETWEEN 2 AND 8
     AND array_position("archiveMemberIds",NULL) IS NULL)),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
);
CREATE TABLE "secure_conversation_generation" (
  "conversationId" TEXT NOT NULL,
  "epoch" INTEGER NOT NULL CHECK (epoch > 0),
  "memberIds" TEXT[] NOT NULL,
  "mxids" TEXT[] NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "roomId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
  "activatedAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "pendingSendId" TEXT,
  "pendingSendAt" TIMESTAMP(3),
  PRIMARY KEY ("conversationId", "epoch"),
  CHECK (cardinality("memberIds") BETWEEN 2 AND 8
    AND cardinality("memberIds") = cardinality(mxids)
    AND array_position("memberIds", NULL) IS NULL
    AND array_position(mxids, NULL) IS NULL),
  CHECK ((status = 'pending' AND "roomId" IS NULL AND "activatedAt" IS NULL AND "invalidatedAt" IS NULL)
    OR (status = 'active' AND "roomId" IS NOT NULL AND "activatedAt" IS NOT NULL AND "invalidatedAt" IS NULL)
    OR (status = 'invalidated' AND "invalidatedAt" IS NOT NULL AND (("roomId" IS NULL AND "activatedAt" IS NULL)
      OR ("roomId" IS NOT NULL AND "activatedAt" IS NOT NULL)))),
  CHECK (("pendingSendId" IS NULL) = ("pendingSendAt" IS NULL)),
  CHECK ("roomId" IS NULL OR (left("roomId",1) = '!' AND char_length("roomId") BETWEEN 2 AND 255))
);
CREATE TABLE "secure_conversation_consent" (
  "conversationId" TEXT NOT NULL,
  "epoch" INTEGER NOT NULL,
  "userId" TEXT NOT NULL,
  "mxid" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
  PRIMARY KEY ("conversationId", "epoch", "userId")
);


CREATE UNIQUE INDEX "secure_conversation_generation_roomId_key" ON "secure_conversation_generation"("roomId");
ALTER TABLE "secure_conversation" ADD CONSTRAINT "secure_conversation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversation"("id") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "secure_conversation_generation" ADD CONSTRAINT "secure_conversation_generation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "secure_conversation"("conversationId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "secure_conversation_consent" ADD CONSTRAINT "secure_conversation_consent_conversationId_epoch_fkey" FOREIGN KEY ("conversationId","epoch") REFERENCES "secure_conversation_generation"("conversationId","epoch") ON DELETE CASCADE ON UPDATE RESTRICT;

-- A scheduled message not yet published cannot become historical simply
-- because its due date has passed. The scheduler's publication receipt matters.
CREATE FUNCTION incommon_cutover_has_pending_messages(cid TEXT) RETURNS boolean LANGUAGE sql VOLATILE AS $$
  SELECT EXISTS (
    SELECT 1 FROM "message" m LEFT JOIN "message_meta" s ON s."messageId"=m.id
    WHERE m."conversationId"=cid AND m."deletedAt" IS NULL AND m."scheduledAt" IS NOT NULL
      AND (m."scheduledAt" > (clock_timestamp() AT TIME ZONE 'UTC') OR s."publishedAt" IS NULL)
  );
$$;

-- The canonical conversation row is the serialization point for cutover,
-- plaintext writers, membership edits, account retirement and send admission.
CREATE FUNCTION incommon_check_secure_roster(cid TEXT, members TEXT[], identities TEXT[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actual_members TEXT[]; actual_identities TEXT[]; kind TEXT; public_room boolean; space_id TEXT;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_READ_COMMITTED' USING ERRCODE='25000';
  END IF;
  SELECT type, "isPublic", "spaceId" INTO kind, public_room, space_id FROM "conversation" WHERE id=cid FOR UPDATE;
  IF kind NOT IN ('dm','group') OR public_room IS DISTINCT FROM false OR space_id IS NOT NULL THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_PRIVATE_HUMAN_THREAD' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "conversation_participant" WHERE "conversationId"=cid
      AND ((status='active' AND role='subscriber') OR status IN ('request','invited')))
     OR EXISTS (SELECT 1 FROM "conversation_join_request" WHERE "conversationId"=cid AND status='pending'
       AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')) THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_SETTLED_MEMBERSHIP' USING ERRCODE='23514';
  END IF;
  -- Hold the identities stable until commit. A simultaneous retirement may
  -- deadlock with the conversation lock; PostgreSQL aborts a contender safely.
  PERFORM i.mxid FROM "secure_inbox_identity" i WHERE i.mxid = ANY(identities)
    ORDER BY i.mxid FOR SHARE;
  SELECT array_agg(p."userId" ORDER BY p."userId" COLLATE "C"), array_agg(i.mxid ORDER BY p."userId" COLLATE "C")
    INTO actual_members, actual_identities
    FROM "conversation_participant" p LEFT JOIN "secure_inbox_identity" i
      ON i."ownerId"=p."userId" AND i."retiredAt" IS NULL
    WHERE p."conversationId"=cid AND p.status='active';
  IF members IS DISTINCT FROM actual_members OR identities IS DISTINCT FROM actual_identities
      OR cardinality(members) NOT BETWEEN 2 AND 8 OR (kind='dm' AND cardinality(members)<>2)
      OR array_position(identities,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'CUTOVER_ROSTER_CHANGED' USING ERRCODE='23514';
  END IF;
END $$;

CREATE FUNCTION incommon_secure_generation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE current_epoch INTEGER;
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  SELECT epoch INTO current_epoch FROM "secure_conversation" WHERE "conversationId"=NEW."conversationId";
  IF TG_OP='UPDATE' THEN
    IF NEW."conversationId" IS DISTINCT FROM OLD."conversationId" OR NEW.epoch IS DISTINCT FROM OLD.epoch OR
       NEW."memberIds" IS DISTINCT FROM OLD."memberIds" OR NEW.mxids IS DISTINCT FROM OLD.mxids OR
       NEW."createdAt" IS DISTINCT FROM OLD."createdAt" OR
       (OLD."roomId" IS NOT NULL AND NEW."roomId" IS DISTINCT FROM OLD."roomId") OR
       (OLD."activatedAt" IS NOT NULL AND NEW."activatedAt" IS DISTINCT FROM OLD."activatedAt") OR
       (OLD.status='invalidated' AND NEW IS DISTINCT FROM OLD) OR
       (OLD.status='active' AND NEW.status NOT IN ('active','invalidated')) THEN
      RAISE EXCEPTION 'IMMUTABLE_CUTOVER_GENERATION' USING ERRCODE='23514';
    END IF;
    IF NEW.status='invalidated' THEN
      IF (NEW."pendingSendId",NEW."pendingSendAt",NEW."roomId",NEW."activatedAt") IS DISTINCT FROM
         (OLD."pendingSendId",OLD."pendingSendAt",OLD."roomId",OLD."activatedAt") THEN
        RAISE EXCEPTION 'IMMUTABLE_CUTOVER_GENERATION' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF OLD."pendingSendId" IS NOT NULL AND NEW."pendingSendId" IS NOT NULL AND
       (OLD."pendingSendId",OLD."pendingSendAt") IS DISTINCT FROM (NEW."pendingSendId",NEW."pendingSendAt") THEN
      RAISE EXCEPTION 'CUTOVER_PENDING_SEND_IMMUTABLE' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.status<>'pending' THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_PENDING_GENERATION' USING ERRCODE='23514';
  END IF;
  IF current_epoch IS DISTINCT FROM NEW.epoch THEN
    RAISE EXCEPTION 'STALE_CUTOVER_GENERATION' USING ERRCODE='23514';
  END IF;
  IF NEW."pendingSendId" IS NOT NULL AND NEW.status<>'active' THEN
    RAISE EXCEPTION 'CUTOVER_SEND_REQUIRES_ACTIVE_GENERATION' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' OR (OLD.status='pending' AND NEW.status='active') THEN
    PERFORM incommon_check_secure_roster(NEW."conversationId",NEW."memberIds",NEW.mxids);
  END IF;
  IF TG_OP='UPDATE' AND OLD.status='pending' AND NEW.status='active' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=NEW."conversationId" AND "legacyChatUploadUntil" > (clock_timestamp() AT TIME ZONE 'UTC')) THEN
      RAISE EXCEPTION 'CUTOVER_PENDING_LEGACY_UPLOAD' USING ERRCODE='23514';
    END IF;
    IF incommon_cutover_has_pending_messages(NEW."conversationId") THEN
      RAISE EXCEPTION 'CUTOVER_PENDING_SCHEDULED_MESSAGES' USING ERRCODE='23514';
    END IF;
    IF (SELECT count(*) FROM "secure_conversation_consent" s WHERE s."conversationId"=NEW."conversationId" AND s.epoch=NEW.epoch
         AND s.mxid=NEW.mxids[array_position(NEW."memberIds",s."userId")]) <> cardinality(NEW."memberIds") THEN
      RAISE EXCEPTION 'CUTOVER_REQUIRES_UNANIMOUS_CONSENT' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER secure_generation_guard BEFORE INSERT OR UPDATE ON "secure_conversation_generation"
FOR EACH ROW EXECUTE FUNCTION incommon_secure_generation_guard();

CREATE FUNCTION incommon_secure_consent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE g "secure_conversation_generation"%ROWTYPE;
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF TG_OP='UPDATE' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'IMMUTABLE_CUTOVER_CONSENT' USING ERRCODE='23514';
  END IF;
  SELECT gen.* INTO g FROM "secure_conversation_generation" gen JOIN "secure_conversation" s
    ON s."conversationId"=gen."conversationId" AND s.epoch=gen.epoch
    WHERE gen."conversationId"=NEW."conversationId" AND gen.epoch=NEW.epoch AND gen.status='pending';
  IF NOT FOUND OR NEW.mxid IS DISTINCT FROM g.mxids[array_position(g."memberIds",NEW."userId")] THEN
    RAISE EXCEPTION 'CUTOVER_INVALID_CONSENT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER secure_consent_guard BEFORE INSERT OR UPDATE ON "secure_conversation_consent"
FOR EACH ROW EXECUTE FUNCTION incommon_secure_consent_guard();

-- Neither active linkage without a closed fence nor an active stale epoch is
-- allowed at commit. A broker can set the room binding then close in one tx.
CREATE FUNCTION incommon_assert_secure_commit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
      SELECT 1 FROM "secure_conversation_generation" g
      JOIN "secure_conversation" s USING ("conversationId")
      JOIN "conversation" c ON c.id=s."conversationId"
      WHERE g."conversationId"=NEW."conversationId" AND g.status='active'
      AND (NOT c."plaintextWritesClosed" OR g.epoch<>s.epoch OR s."archiveClosedAt" IS NULL)
    ) THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_CLOSED_CURRENT_EPOCH' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER secure_generation_commit AFTER INSERT OR UPDATE ON "secure_conversation_generation"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_assert_secure_commit();
CREATE CONSTRAINT TRIGGER secure_epoch_commit AFTER UPDATE ON "secure_conversation"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_assert_secure_commit();

-- Update the original fence instead of weakening it universally. Only an
-- explicitly approved current active generation may close a non-empty legacy
-- thread; ordinary pre-existing history remains as plaintext, never backfilled.
CREATE OR REPLACE FUNCTION incommon_close_legacy_writes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."plaintextWritesClosed" AND NOT NEW."plaintextWritesClosed" THEN
    RAISE EXCEPTION 'LEGACY_WRITES_CANNOT_REOPEN' USING ERRCODE='23514';
  END IF;
  IF OLD."plaintextWritesClosed" OR NOT NEW."plaintextWritesClosed" THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'LEGACY_CLOSURE_REQUIRES_READ_COMMITTED' USING ERRCODE='25000';
  END IF;
  IF TG_TABLE_NAME='conversation' THEN
    IF OLD."legacyChatUploadUntil" > (clock_timestamp() AT TIME ZONE 'UTC') THEN
      RAISE EXCEPTION 'CUTOVER_PENDING_LEGACY_UPLOAD' USING ERRCODE='23514';
    END IF;
    IF incommon_cutover_has_pending_messages(OLD.id) THEN
      RAISE EXCEPTION 'CUTOVER_PENDING_SCHEDULED_MESSAGES' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "secure_conversation_generation" g JOIN "secure_conversation" s
      ON s."conversationId"=g."conversationId" AND s.epoch=g.epoch
      WHERE g."conversationId"=OLD.id AND g.status='active')
      AND (EXISTS (SELECT 1 FROM "message" WHERE "conversationId"=OLD.id)
      OR EXISTS (SELECT 1 FROM "message_meta" WHERE "conversationId"=OLD.id)
      OR EXISTS (SELECT 1 FROM "channel_comment" WHERE "conversationId"=OLD.id)) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='bot_conversation' THEN
    IF EXISTS (SELECT 1 FROM "bot_message" WHERE "conversationId"=OLD.id) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='live_room' THEN
    IF EXISTS (SELECT 1 FROM "live_room_message" WHERE "roomId"=OLD.id) THEN
      RAISE EXCEPTION 'LEGACY_HISTORY_REQUIRES_SEPARATE_THREAD' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Existing content is an archive, including legacy metadata and polls.
-- Allow one-way erasure and FK cleanup, never new content or rescheduling.
CREATE FUNCTION incommon_archive_message_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id=OLD."conversationId" FOR NO KEY UPDATE;
  IF closed IS DISTINCT FROM true AND TG_TABLE_NAME<>'message' THEN
    SELECT c."plaintextWritesClosed" INTO closed FROM "message" m JOIN "conversation" c ON c.id=m."conversationId"
      WHERE m.id=OLD."messageId" FOR NO KEY UPDATE OF c;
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
CREATE TRIGGER message_archive_guard BEFORE UPDATE ON "message" FOR EACH ROW EXECUTE FUNCTION incommon_archive_message_guard();
CREATE TRIGGER message_meta_archive_guard BEFORE UPDATE ON "message_meta" FOR EACH ROW EXECUTE FUNCTION incommon_archive_message_guard();
CREATE TRIGGER channel_comment_archive_guard BEFORE UPDATE ON "channel_comment" FOR EACH ROW EXECUTE FUNCTION incommon_archive_message_guard();

-- Side rows predate FK constraints. A stale writer could otherwise name an
-- open conversation plus an archived message ID and add metadata to its old
-- history. Lock the actual message's parent as well as the declared parent.
CREATE FUNCTION incommon_archive_side_reference_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  IF TG_OP='UPDATE' AND NEW."messageId"=OLD."messageId" AND NEW."conversationId"=OLD."conversationId" THEN
    RETURN NEW; -- archive update guard checks the unchanged parent below
  END IF;
  SELECT c."plaintextWritesClosed" INTO closed FROM "message" m
    JOIN "conversation" c ON c.id=m."conversationId"
    WHERE m.id=NEW."messageId" FOR NO KEY UPDATE OF c;
  IF closed IS TRUE THEN
    RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER message_meta_archive_reference BEFORE INSERT OR UPDATE OF "messageId","conversationId"
  ON "message_meta" FOR EACH ROW EXECUTE FUNCTION incommon_archive_side_reference_guard();
CREATE TRIGGER channel_comment_archive_reference BEFORE INSERT OR UPDATE OF "messageId","conversationId"
  ON "channel_comment" FOR EACH ROW EXECUTE FUNCTION incommon_archive_side_reference_guard();

CREATE FUNCTION incommon_archive_side_write_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT c."plaintextWritesClosed" INTO closed FROM "message" m JOIN "conversation" c ON c.id=m."conversationId"
    WHERE m.id=NEW."messageId" FOR NO KEY UPDATE OF c;
  IF closed IS DISTINCT FROM false THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' THEN
    SELECT c."plaintextWritesClosed" INTO closed FROM "message" m JOIN "conversation" c ON c.id=m."conversationId"
      WHERE m.id=OLD."messageId" FOR NO KEY UPDATE OF c;
    IF closed IS DISTINCT FROM false THEN RAISE EXCEPTION 'LEGACY_ARCHIVE_READ_ONLY' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER reaction_archive_guard BEFORE INSERT OR UPDATE ON "message_reaction" FOR EACH ROW EXECUTE FUNCTION incommon_archive_side_write_guard();
CREATE TRIGGER favorite_archive_guard BEFORE INSERT OR UPDATE ON "favorite_message" FOR EACH ROW EXECUTE FUNCTION incommon_archive_side_write_guard();

CREATE FUNCTION incommon_invalidate_secure_conversation(cid TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE prior INTEGER;
BEGIN
  PERFORM id FROM "conversation" WHERE id=cid FOR UPDATE;
  -- A snapshot taken before the secure parent was created could miss it.
  -- Fail closed even when this transaction sees no current epoch.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_READ_COMMITTED' USING ERRCODE='25000';
  END IF;
  SELECT epoch INTO prior FROM "secure_conversation" WHERE "conversationId"=cid;
  IF prior IS NULL THEN RETURN; END IF;
  UPDATE "secure_conversation_generation" SET status='invalidated',"invalidatedAt"=(clock_timestamp() AT TIME ZONE 'UTC')
    WHERE "conversationId"=cid AND epoch=prior AND status IN ('pending','active');
  IF FOUND THEN
    UPDATE "secure_conversation" SET epoch=epoch+1 WHERE "conversationId"=cid;
  END IF;
END $$;
CREATE FUNCTION incommon_invalidate_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD."conversationId",OLD."userId",OLD.status,OLD.role)
     IS NOT DISTINCT FROM (NEW."conversationId",NEW."userId",NEW.status,NEW.role) THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN PERFORM incommon_invalidate_secure_conversation(OLD."conversationId"); END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW."conversationId" IS DISTINCT FROM OLD."conversationId") THEN
    PERFORM incommon_invalidate_secure_conversation(NEW."conversationId");
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  -- A closed human group can never accept a ninth active participant: it
  -- would exceed the sealed Matrix room roster and strand the whole thread.
  IF NEW.status='active' AND EXISTS (SELECT 1 FROM "conversation"
      WHERE id=NEW."conversationId" AND type='group' AND "plaintextWritesClosed")
    AND (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=NEW."conversationId"
       AND status='active' AND "userId"<>NEW."userId") >= 8 THEN
    RAISE EXCEPTION 'CUTOVER_ROSTER_LIMIT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invalidate_secure_membership BEFORE INSERT OR UPDATE OF "conversationId","userId",status,role OR DELETE
ON "conversation_participant" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_membership();

CREATE FUNCTION incommon_invalidate_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid TEXT;
BEGIN
  IF TG_OP='UPDATE' AND NEW."retiredAt" IS NOT DISTINCT FROM OLD."retiredAt" THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'CUTOVER_REQUIRES_READ_COMMITTED' USING ERRCODE='25000';
  END IF;
  FOR cid IN SELECT g."conversationId" FROM "secure_conversation_generation" g JOIN "secure_conversation" s
    ON s."conversationId"=g."conversationId" AND s.epoch=g.epoch
    WHERE g.status IN ('active','pending') AND OLD.mxid=ANY(g.mxids) ORDER BY g."conversationId"
  LOOP PERFORM incommon_invalidate_secure_conversation(cid); END LOOP;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invalidate_secure_identity BEFORE UPDATE OF "retiredAt" OR DELETE
ON "secure_inbox_identity" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_identity();

-- A private thread may not become public, a channel or otherwise change
-- transport identity once enrolled. Space and display metadata are separate.
CREATE FUNCTION incommon_secure_conversation_type_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.type,OLD."isPublic",OLD."spaceId")
    AND EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=OLD.id)
    THEN RAISE EXCEPTION 'IMMUTABLE_CUTOVER_TRANSPORT' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER secure_conversation_type_guard BEFORE UPDATE OF type,"isPublic","spaceId" ON "conversation"
FOR EACH ROW EXECUTE FUNCTION incommon_secure_conversation_type_guard();
-- Keep the legacy history audience immutable. A future participant never
-- inherits archive access simply by accepting a new encrypted generation.
CREATE FUNCTION incommon_secure_epoch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE first_roster TEXT[];
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF TG_OP='INSERT' THEN
    IF NEW.epoch<>1 OR NEW."archiveClosedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'CUTOVER_INVALID_INITIAL_EPOCH' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."conversationId"<>OLD."conversationId" OR NEW."createdAt"<>OLD."createdAt"
    OR (NEW.epoch<>OLD.epoch AND (NEW.epoch::bigint<>OLD.epoch::bigint+1 OR EXISTS (
      SELECT 1 FROM "secure_conversation_generation" WHERE "conversationId"=OLD."conversationId"
       AND epoch=OLD.epoch AND status IN ('active','pending')))) THEN
    RAISE EXCEPTION 'CUTOVER_INVALID_EPOCH_TRANSITION' USING ERRCODE='23514';
  END IF;
  IF OLD."archiveClosedAt" IS NOT NULL AND (NEW."archiveMemberIds",NEW."archiveClosedAt")
       IS DISTINCT FROM (OLD."archiveMemberIds",OLD."archiveClosedAt") THEN
    RAISE EXCEPTION 'IMMUTABLE_ARCHIVE_AUDIENCE' USING ERRCODE='23514';
  END IF;
  IF OLD."archiveClosedAt" IS NULL AND NEW."archiveClosedAt" IS NOT NULL THEN
    SELECT "memberIds" INTO first_roster FROM "secure_conversation_generation"
      WHERE "conversationId"=NEW."conversationId" AND epoch=NEW.epoch AND status='active';
    IF first_roster IS DISTINCT FROM NEW."archiveMemberIds" THEN
      RAISE EXCEPTION 'CUTOVER_ARCHIVE_AUDIENCE_MISMATCH' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER secure_epoch_guard BEFORE INSERT OR UPDATE ON "secure_conversation"
FOR EACH ROW EXECUTE FUNCTION incommon_secure_epoch_guard();

-- Generation and consent metadata must survive a simple API deletion attempt;
-- a deliberate deletion of the entire conversation still cascades its rows.
CREATE FUNCTION incommon_secure_record_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
    RAISE EXCEPTION 'CUTOVER_METADATA_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER secure_parent_delete_guard BEFORE DELETE ON "secure_conversation"
 FOR EACH ROW EXECUTE FUNCTION incommon_secure_record_delete_guard();
CREATE TRIGGER secure_generation_delete_guard BEFORE DELETE ON "secure_conversation_generation"
 FOR EACH ROW EXECUTE FUNCTION incommon_secure_record_delete_guard();
CREATE TRIGGER secure_consent_delete_guard BEFORE DELETE ON "secure_conversation_consent"
 FOR EACH ROW EXECUTE FUNCTION incommon_secure_record_delete_guard();

-- Serialize concurrent creation of an invitation with activation as well.
-- Existing generation guards require a settled roster and no pending invite.
CREATE FUNCTION incommon_invalidate_join_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD.status,OLD."conversationId",OLD."recipientId",OLD."expiresAt")
    IS NOT DISTINCT FROM (NEW.status,NEW."conversationId",NEW."recipientId",NEW."expiresAt") THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN PERFORM incommon_invalidate_secure_conversation(OLD."conversationId"); END IF;
  IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND NEW."conversationId" IS DISTINCT FROM OLD."conversationId") THEN
    PERFORM incommon_invalidate_secure_conversation(NEW."conversationId");
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER invalidate_secure_invitation BEFORE INSERT OR UPDATE OF status,"conversationId","recipientId","expiresAt" OR DELETE
ON "conversation_join_request" FOR EACH ROW EXECUTE FUNCTION incommon_invalidate_join_request();
CREATE FUNCTION incommon_guard_legacy_upload_lease() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."legacyChatUploadUntil" IS DISTINCT FROM OLD."legacyChatUploadUntil" AND (
    NEW."plaintextWritesClosed" OR (OLD."legacyChatUploadUntil" > (clock_timestamp() AT TIME ZONE 'UTC')
      AND (NEW."legacyChatUploadUntil" IS NULL OR NEW."legacyChatUploadUntil" < OLD."legacyChatUploadUntil"))) THEN
    RAISE EXCEPTION 'LEGACY_UPLOAD_LEASE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER legacy_upload_lease_guard BEFORE UPDATE OF "legacyChatUploadUntil" ON "conversation"
FOR EACH ROW EXECUTE FUNCTION incommon_guard_legacy_upload_lease();
COMMIT;
