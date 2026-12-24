BEGIN;

-- Local candidate only. Deployment of the schema never changes creation
-- policy; an independently authorized disposable fixture enables the gate.
CREATE TABLE "native_mls_creation_policy" (
  "id" TEXT NOT NULL PRIMARY KEY CHECK (id='private-human'),
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "enabledAt" TIMESTAMP(3),
  CHECK (enabled = ("enabledAt" IS NOT NULL))
);
INSERT INTO "native_mls_creation_policy" (id) VALUES ('private-human');

CREATE FUNCTION incommon_guard_native_creation_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'NATIVE_REQUIRED_POLICY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN RETURN OLD; END IF;
  IF OLD.enabled OR NOT NEW.enabled OR NEW.id IS DISTINCT FROM OLD.id OR NEW."enabledAt" IS NOT NULL THEN
    RAISE EXCEPTION 'NATIVE_REQUIRED_POLICY_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  NEW."enabledAt":=clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_creation_policy"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_creation_policy();

ALTER TABLE "conversation" ADD COLUMN "nativeMlsCreationWitness" TEXT;
CREATE TABLE "native_mls_required" (
  "conversationId" TEXT NOT NULL PRIMARY KEY,
  "requiredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "native_mls_required" ADD CONSTRAINT "native_mls_required_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "conversation"(id) ON DELETE CASCADE ON UPDATE RESTRICT;

-- Share-lock the durable policy for the whole birth transaction, serializing
-- an old binary's INSERT with the one-way policy switch. Full xid8 text plus
-- the actual NEW fence distinguishes a birth from an UPDATE of an old row.
CREATE FUNCTION incommon_native_required_birth_witness() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE required boolean;
BEGIN
  IF NEW."nativeMlsCreationWitness" IS NOT NULL THEN
    RAISE EXCEPTION 'NATIVE_REQUIRED_WITNESS_INTERNAL' USING ERRCODE='23514';
  END IF;
  SELECT enabled INTO required FROM "native_mls_creation_policy" WHERE id='private-human' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_REQUIRED_POLICY_MISSING' USING ERRCODE='23514'; END IF;
  IF required THEN
    NEW."nativeMlsCreationWitness":=pg_current_xact_id()::text || CASE WHEN NEW."plaintextWritesClosed" THEN ':closed' ELSE ':open' END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_birth_witness BEFORE INSERT ON "conversation"
  FOR EACH ROW EXECUTE FUNCTION incommon_native_required_birth_witness();
CREATE FUNCTION incommon_guard_native_required_witness() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."nativeMlsCreationWitness" IS DISTINCT FROM OLD."nativeMlsCreationWitness" OR
    (OLD."nativeMlsCreationWitness" IS NOT NULL AND NEW.id IS DISTINCT FROM OLD.id) THEN
    RAISE EXCEPTION 'NATIVE_REQUIRED_WITNESS_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_witness_guard BEFORE UPDATE OF id,"nativeMlsCreationWitness" ON "conversation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_required_witness();

-- Only the original closed INSERT, in the same transaction, can create a
-- required marker. A pre-existing empty or archived ordinary conversation
-- must use the distinct, explicitly approved historical cutover flow.
CREATE FUNCTION incommon_guard_native_required() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c "conversation"%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM "conversation" WHERE id=OLD."conversationId") THEN
      RAISE EXCEPTION 'NATIVE_REQUIRED_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'NATIVE_REQUIRED_IMMUTABLE' USING ERRCODE='23514'; END IF;
  SELECT * INTO c FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF NOT FOUND OR c."nativeMlsCreationWitness" IS DISTINCT FROM (pg_current_xact_id()::text || ':closed') OR NOT c."plaintextWritesClosed"
    OR c.type NOT IN ('dm','group') OR c."isPublic" OR c."spaceId" IS NOT NULL OR c."legacyChatUploadUntil" IS NOT NULL OR c."lastMessageAt" IS NOT NULL
    OR c.announcement IS NOT NULL OR c."disappearingSeconds" IS NOT NULL
    OR NOT EXISTS (SELECT 1 FROM "native_mls_creation_policy" WHERE id='private-human' AND enabled)
    OR EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "native_mls_dm_v1_predecessor" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "native_mls_dm_v2_generation" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "native_mls_v3_generation" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "message" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "message_meta" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "channel_comment" WHERE "conversationId"=c.id)
    OR EXISTS (SELECT 1 FROM "conversation_participant" WHERE "conversationId"=c.id AND status='active' AND role NOT IN ('owner','admin','moderator','member'))
    OR (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=c.id AND status='active') > (CASE WHEN c.type='dm' THEN 2 ELSE 4 END)
  THEN RAISE EXCEPTION 'NATIVE_REQUIRED_AT_BIRTH' USING ERRCODE='23514'; END IF;
  NEW."requiredAt":=clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_marker_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_required"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_required();

-- Check final membership of this transport class at commit, because project
-- chat creation links its authoritative project AFTER inserting a group.
-- Newly born excluded transports cannot later become unrestricted private
-- ordinary chats. Legitimate grandfathered/pre-policy detached chats (null
-- witness) are not silently changed. Deleting the conversation itself is OK.
CREATE FUNCTION incommon_check_native_required_boundary(cid TEXT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c "conversation"%ROWTYPE;
DECLARE required_marker boolean;
BEGIN
  SELECT * INTO c FROM "conversation" WHERE id=cid FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=cid) INTO required_marker;
  IF required_marker THEN
    IF NOT c."plaintextWritesClosed" OR c."nativeMlsCreationWitness" IS NULL OR c."nativeMlsCreationWitness" NOT LIKE '%:closed'
      OR c.type NOT IN ('dm','group') OR c."isPublic" OR c."spaceId" IS NOT NULL
      OR c.announcement IS NOT NULL OR c."disappearingSeconds" IS NOT NULL OR c."legacyChatUploadUntil" IS NOT NULL
      OR EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=cid)
      OR EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=cid)
      OR EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=cid)
      OR EXISTS (SELECT 1 FROM "conversation_participant" WHERE "conversationId"=cid AND status='active' AND role NOT IN ('owner','admin','moderator','member'))
      OR (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=cid AND status='active') > (CASE WHEN c.type='dm' THEN 2 ELSE 4 END)
    THEN RAISE EXCEPTION 'NATIVE_REQUIRED_TRANSPORT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  ELSIF c."nativeMlsCreationWitness" IS NOT NULL AND c.type IN ('dm','group') AND NOT c."isPublic" AND c."spaceId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "project" WHERE "conversationId"=cid)
  THEN RAISE EXCEPTION 'NATIVE_REQUIRED_NEW_PRIVATE' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION incommon_check_native_required_conversation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- The original INSERT snapshot is immutable and cannot be substituted
  -- with an UPDATE that closes an initially plaintext-capable birth.
  IF TG_OP='INSERT' AND EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW.id) AND NOT NEW."plaintextWritesClosed" THEN
    RAISE EXCEPTION 'NATIVE_REQUIRED_INITIAL_FENCE' USING ERRCODE='23514';
  END IF;
  PERFORM incommon_check_native_required_boundary(NEW.id);
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_required_birth_boundary AFTER INSERT ON "conversation"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_check_native_required_conversation();
CREATE CONSTRAINT TRIGGER native_required_reclassification_boundary AFTER UPDATE OF type,"isPublic","spaceId" ON "conversation"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_check_native_required_conversation();
CREATE FUNCTION incommon_check_native_required_project_detach() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."conversationId" IS NOT NULL AND (TG_OP='DELETE' OR NEW."conversationId" IS DISTINCT FROM OLD."conversationId") THEN
    PERFORM incommon_check_native_required_boundary(OLD."conversationId");
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER native_required_project_detach_boundary AFTER UPDATE OF "conversationId" OR DELETE ON "project"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION incommon_check_native_required_project_detach();

-- Reject old/raw writers immediately, including same-transaction story DM
-- writes and temporarily reclassified excluded rows, not just at COMMIT.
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
  IF closed IS DISTINCT FROM false OR tracked_ordinary IS TRUE THEN
    RAISE EXCEPTION 'LEGACY_PLAINTEXT_WRITE_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;

-- Fence every competing legacy/native version, including old binaries and
-- direct SQL. Required-at-birth has no historical archive approval records.
CREATE FUNCTION incommon_fence_native_required_previous() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_REQUIRED_COMPETING_TRANSPORT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_v1_fence BEFORE INSERT ON "native_mls_dm_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_required_previous();
CREATE TRIGGER native_required_v2_fence BEFORE INSERT ON "native_mls_dm_v2_generation" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_required_previous();
CREATE TRIGGER native_required_cutover_fence BEFORE INSERT OR UPDATE ON "native_mls_cutover" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_required_previous();
CREATE TRIGGER native_required_cutover_approval_fence BEFORE INSERT OR UPDATE ON "native_mls_cutover_approval" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_required_previous();
CREATE TRIGGER native_required_cutover_receipt_fence BEFORE INSERT OR UPDATE ON "native_mls_cutover_receipt" FOR EACH ROW EXECUTE FUNCTION incommon_fence_native_required_previous();
CREATE OR REPLACE FUNCTION incommon_fence_native_cutover_matrix() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") OR
    EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW."conversationId") THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_COMPETING_TRANSPORT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_fence_native_cutover_v3() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE closed boolean;
BEGIN
  SELECT "plaintextWritesClosed" INTO closed FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
  IF closed AND ((NOT EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") AND
    NOT EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW."conversationId")) OR
    EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=NEW."conversationId")) THEN
    RAISE EXCEPTION 'NATIVE_CUTOVER_COMPETING_TRANSPORT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_secure_conversation_type_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.type,OLD."isPublic",OLD."spaceId") AND
    (EXISTS (SELECT 1 FROM "secure_conversation" WHERE "conversationId"=OLD.id) OR EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=OLD.id) OR
      EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=OLD.id)) THEN
    RAISE EXCEPTION 'IMMUTABLE_CUTOVER_TRANSPORT' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_guard_native_cutover_project() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."conversationId" IS NOT NULL THEN
    PERFORM id FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") OR
      EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW."conversationId") THEN
      RAISE EXCEPTION 'IMMUTABLE_CUTOVER_TRANSPORT' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION incommon_guard_native_cutover_member_limit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind TEXT;
BEGIN
  IF NEW.status='active' THEN
    SELECT type INTO kind FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    IF (EXISTS (SELECT 1 FROM "native_mls_cutover" WHERE "conversationId"=NEW."conversationId") OR
      EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW."conversationId")) AND
      (NEW.role NOT IN ('owner','admin','moderator','member') OR (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=NEW."conversationId" AND status='active' AND "userId"<>NEW."userId") >= CASE WHEN kind='dm' THEN 2 ELSE 4 END) THEN
      RAISE EXCEPTION 'NATIVE_CUTOVER_ROSTER_LIMIT' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION incommon_guard_native_required_upload_lease() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."legacyChatUploadUntil" IS DISTINCT FROM OLD."legacyChatUploadUntil" AND NEW."legacyChatUploadUntil" IS NOT NULL AND
    EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW.id) THEN
    RAISE EXCEPTION 'LEGACY_PLAINTEXT_WRITE_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_upload_lease_guard BEFORE UPDATE OF "legacyChatUploadUntil" ON "conversation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_required_upload_lease();

-- Metadata such as group name, artwork or description is not encrypted. The
-- old plaintext announcement and unsupported message expiry feature are
-- message-like content controls, and cannot be set in a required conversation.
CREATE FUNCTION incommon_guard_native_required_legacy_settings() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.announcement IS NOT NULL OR NEW."disappearingSeconds" IS NOT NULL) AND
    EXISTS (SELECT 1 FROM "native_mls_required" WHERE "conversationId"=NEW.id) THEN
    RAISE EXCEPTION 'NATIVE_REQUIRED_LEGACY_SETTINGS' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_required_legacy_settings_guard BEFORE UPDATE OF announcement,"disappearingSeconds" ON "conversation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_required_legacy_settings();
COMMIT;
