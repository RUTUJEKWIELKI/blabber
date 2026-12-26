BEGIN;
SET LOCAL search_path=public,pg_catalog,pg_temp;

-- Ordinary private groups are NOT covered by the older standing DM consent.
-- Initial migration neither enrolls a group nor closes any plaintext history.
CREATE TABLE "native_mls_production_group_policy" (
  "id" text PRIMARY KEY CHECK (id='ordinary-group-v1'),
  "acceptingNew" boolean NOT NULL DEFAULT false
);
INSERT INTO native_mls_production_group_policy(id) VALUES ('ordinary-group-v1');
CREATE TRIGGER native_group_policy_immutable BEFORE INSERT OR UPDATE OR DELETE ON native_mls_production_group_policy
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_production_enrollment_policy();
CREATE TRIGGER native_group_policy_no_truncate BEFORE TRUNCATE ON native_mls_production_group_policy
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_guard_native_production_enrollment_policy();

CREATE TABLE "native_mls_production_group_room" (
  "conversationId" text PRIMARY KEY,
  "revision" integer NOT NULL CHECK (revision>=0),
  "governedAt" timestamp(3)
);
CREATE TABLE "native_mls_production_group_vote" (
  "conversationId" text NOT NULL,
  "revision" integer NOT NULL CHECK (revision>=0),
  "ownerId" text NOT NULL,
  "sessionId" text NOT NULL,
  "memberIds" text[] NOT NULL CHECK (cardinality("memberIds") BETWEEN 2 AND 4 AND "ownerId"=ANY("memberIds") AND array_position("memberIds",NULL) IS NULL),
  "approvedAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("conversationId",revision,"ownerId")
);
ALTER TABLE "native_mls_production_group_room" ADD CONSTRAINT "native_mls_production_group_room_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public.conversation(id) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_production_group_vote" ADD CONSTRAINT "native_mls_production_group_vote_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public.native_mls_production_group_room("conversationId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_production_group_vote" ADD CONSTRAINT "native_mls_production_group_vote_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES public."user"(id) ON DELETE CASCADE ON UPDATE RESTRICT;
CREATE INDEX "native_prod_group_voter_idx" ON "native_mls_production_group_vote" ("ownerId","conversationId","revision");
-- Votes are never reinterpreted after a roster revision, including a
-- leave/rejoin yielding the same set of account IDs. No copied DM approvals.
CREATE FUNCTION public.incommon_group_consent_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'GROUP_CONSENT_IMMUTABLE'; END IF;
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS(SELECT 1 FROM public.conversation WHERE id=OLD."conversationId") THEN RETURN OLD; END IF;
    IF TG_TABLE_NAME='native_mls_production_group_vote' THEN
      IF NOT EXISTS(SELECT 1 FROM public."user" WHERE id=OLD."ownerId") THEN RETURN OLD; END IF;
    END IF;
  ELSIF TG_TABLE_NAME='native_mls_production_group_room' THEN
    IF NEW."conversationId"=OLD."conversationId" AND
      ((NEW.revision=OLD.revision+1 AND NEW."governedAt" IS NOT DISTINCT FROM OLD."governedAt") OR
       (NEW.revision=OLD.revision AND OLD."governedAt" IS NULL AND NEW."governedAt" IS NOT NULL) OR NEW IS NOT DISTINCT FROM OLD) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'GROUP_CONSENT_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_group_room_immutable BEFORE UPDATE OR DELETE ON native_mls_production_group_room FOR EACH ROW EXECUTE FUNCTION public.incommon_group_consent_guard_v1();
CREATE TRIGGER native_group_room_no_truncate BEFORE TRUNCATE ON native_mls_production_group_room FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_group_consent_guard_v1();
CREATE TRIGGER native_group_vote_immutable BEFORE UPDATE OR DELETE ON native_mls_production_group_vote FOR EACH ROW EXECUTE FUNCTION public.incommon_group_consent_guard_v1();
CREATE TRIGGER native_group_vote_no_truncate BEFORE TRUNCATE ON native_mls_production_group_vote FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_group_consent_guard_v1();

-- Serialize membership and disclosure changes with first consent, signed
-- operations, active media reservations and final cutover on the same parent.
-- Keep the revision clock even while STOP is active: a leave/rejoin during
-- a pause must also invalidate an earlier not-yet-submitted first approval.
-- A revision-only row carries no account IDs and never authorizes anything.
CREATE FUNCTION public.incommon_group_revision_change_v1(cid text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF cid IS NULL THEN RETURN; END IF;
  PERFORM c.id FROM public.conversation c WHERE c.id=cid AND
    (EXISTS(SELECT 1 FROM public.native_mls_production_group_room r WHERE r."conversationId"=cid) OR
     (c.type='group' AND NOT c."isPublic" AND c."spaceId" IS NULL)) FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  -- Existing generation triggers also retire these transitions. Couple the
  -- group-consent revision to terminal retirement explicitly, including
  -- project unlink/relink or leave/rejoin before a client next polls.
  IF EXISTS(SELECT 1 FROM public.native_mls_production_group_room WHERE "conversationId"=cid AND "governedAt" IS NOT NULL) THEN
    UPDATE public.native_mls_v3_generation SET state='invalidated' WHERE "conversationId"=cid AND state<>'invalidated';
  END IF;
  INSERT INTO public.native_mls_production_group_room ("conversationId",revision) VALUES (cid,1)
    ON CONFLICT ("conversationId") DO UPDATE SET revision=native_mls_production_group_room.revision+1;
END $$;
CREATE FUNCTION public.incommon_group_membership_revision_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND (OLD."conversationId",OLD."userId",OLD.status,OLD.role) IS NOT DISTINCT FROM
    (NEW."conversationId",NEW."userId",NEW.status,NEW.role) THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN PERFORM public.incommon_group_revision_change_v1(OLD."conversationId"); END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='INSERT' OR (NEW."conversationId" IS DISTINCT FROM OLD."conversationId") THEN PERFORM public.incommon_group_revision_change_v1(NEW."conversationId"); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_group_membership_revision AFTER INSERT OR UPDATE OF "conversationId","userId",status,role OR DELETE ON conversation_participant
  FOR EACH ROW EXECUTE FUNCTION public.incommon_group_membership_revision_v1();
CREATE FUNCTION public.incommon_group_class_revision_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF (NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.type,OLD."isPublic",OLD."spaceId") THEN
    PERFORM public.incommon_group_revision_change_v1(NEW.id);
  END IF; RETURN NEW;
END $$;
CREATE TRIGGER native_group_class_revision AFTER UPDATE OF type,"isPublic","spaceId" ON conversation
  FOR EACH ROW EXECUTE FUNCTION public.incommon_group_class_revision_v1();
CREATE FUNCTION public.incommon_group_project_revision_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW."conversationId" IS NOT DISTINCT FROM OLD."conversationId" THEN RETURN NEW; END IF;
  IF TG_OP<>'INSERT' THEN PERFORM public.incommon_group_revision_change_v1(OLD."conversationId"); END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  PERFORM public.incommon_group_revision_change_v1(NEW."conversationId"); RETURN NEW;
END $$;
CREATE TRIGGER native_group_project_revision AFTER INSERT OR UPDATE OF "conversationId" OR DELETE ON project
  FOR EACH ROW EXECUTE FUNCTION public.incommon_group_project_revision_v1();

-- Deliberately independent of the DM pilot, its scope and its policy bit.
CREATE FUNCTION public.incommon_native_production_group_status(cid text,uid text,sid text)
RETURNS TABLE(eligible boolean,room_approved boolean,peer_approved boolean,accepting_new boolean,can_start boolean,
  can_read boolean,can_cutover boolean,converted boolean,roster_version integer,member_ids text[])
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE c public.conversation%ROWTYPE; r public.native_mls_production_group_room%ROWTYPE; owners text[]; owner_id text;
BEGIN
  eligible:=false; room_approved:=false; peer_approved:=false; accepting_new:=false; can_start:=false; can_read:=false;
  can_cutover:=false; converted:=false; roster_version:=0; member_ids:=ARRAY[]::text[];
  IF cid IS NULL OR uid IS NULL OR starts_with(current_database(),'incommon_e2ee_preview_') OR starts_with(current_user::text,'incommon_e2ee_preview_') OR
     EXISTS(SELECT 1 FROM public.native_mls_preview_isolation) THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO c FROM public.conversation WHERE id=cid AND type='group' AND NOT "isPublic" AND "spaceId" IS NULL
    AND EXISTS(SELECT 1 FROM public.conversation_participant WHERE "conversationId"=cid AND "userId"=uid AND status='active') FOR UPDATE;
  IF NOT FOUND OR NOT public.incommon_native_production_global_off() OR
     EXISTS(SELECT 1 FROM public.project WHERE "conversationId"=cid) OR EXISTS(SELECT 1 FROM public.secure_conversation WHERE "conversationId"=cid) OR
     EXISTS(SELECT 1 FROM public.native_mls_required WHERE "conversationId"=cid) OR EXISTS(SELECT 1 FROM public.native_mls_existing_required WHERE "conversationId"=cid) OR
     EXISTS(SELECT 1 FROM public.native_mls_production_text_cohort WHERE "conversationId"=cid) OR EXISTS(SELECT 1 FROM public.native_mls_production_dm_consent WHERE "conversationId"=cid) OR
     EXISTS(SELECT 1 FROM public.native_mls_dm_generation WHERE "conversationId"=cid) OR EXISTS(SELECT 1 FROM public.native_mls_dm_v1_predecessor WHERE "conversationId"=cid) OR
     EXISTS(SELECT 1 FROM public.native_mls_dm_v2_head WHERE "conversationId"=cid) OR EXISTS(SELECT 1 FROM public.native_mls_dm_v2_generation WHERE "conversationId"=cid)
    THEN RETURN NEXT; RETURN; END IF;
  SELECT array_agg(p."userId" ORDER BY p."userId" COLLATE "C") INTO owners FROM public.conversation_participant p WHERE p."conversationId"=cid AND p.status='active';
  IF cardinality(owners) NOT BETWEEN 2 AND 4 OR NOT uid=ANY(owners) OR EXISTS(SELECT 1 FROM public.conversation_participant p WHERE p."conversationId"=cid AND
    (p.status NOT IN ('active','removed','left') OR (p.status='active' AND p.role NOT IN ('owner','admin','moderator','member')))) OR EXISTS(SELECT 1 FROM public.conversation_join_request
    WHERE "conversationId"=cid AND status='pending' AND "expiresAt">clock_timestamp() AT TIME ZONE 'UTC') THEN RETURN NEXT; RETURN; END IF;
  SELECT * INTO r FROM public.native_mls_production_group_room WHERE "conversationId"=cid FOR SHARE;
  IF c."plaintextWritesClosed" IS DISTINCT FROM EXISTS (SELECT 1 FROM public.native_mls_cutover WHERE "conversationId"=cid) OR
    (r."governedAt" IS NULL AND (c."plaintextWritesClosed" OR EXISTS(SELECT 1 FROM public.native_mls_v3_head WHERE "conversationId"=cid)
    OR EXISTS(SELECT 1 FROM public.native_mls_v3_generation WHERE "conversationId"=cid))) THEN RETURN NEXT; RETURN; END IF;
  FOREACH owner_id IN ARRAY owners LOOP
    IF NOT public.incommon_native_production_account_live(owner_id) THEN RETURN NEXT; RETURN; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM public.blocked_user WHERE "blockerId"=ANY(owners) AND "blockedId"=ANY(owners)) OR
    NOT public.incommon_native_production_live_session(uid,sid) THEN RETURN NEXT; RETURN; END IF;
  SELECT p."acceptingNew" INTO accepting_new FROM public.native_mls_production_group_policy p WHERE p.id='ordinary-group-v1' FOR SHARE;
  IF NOT FOUND THEN accepting_new:=false; RETURN NEXT; RETURN; END IF;
  eligible:=true; member_ids:=owners; roster_version:=coalesce(r.revision,0); converted:=c."plaintextWritesClosed";
  room_approved:=EXISTS(SELECT 1 FROM public.native_mls_production_group_vote v WHERE v."conversationId"=cid AND v.revision=roster_version AND v."ownerId"=uid AND v."memberIds"=owners);
  peer_approved:=(SELECT count(*)=cardinality(owners)-1 FROM public.native_mls_production_group_vote v WHERE v."conversationId"=cid AND v.revision=roster_version
    AND v."ownerId"<>uid AND v."ownerId"=ANY(owners) AND v."memberIds"=owners);
  can_cutover:=accepting_new AND NOT converted AND room_approved AND peer_approved;
  can_start:=(converted OR accepting_new) AND room_approved AND peer_approved;
  can_read:=can_start;
  RETURN NEXT;
END $$;
CREATE FUNCTION public.incommon_native_group_record_vote(cid text,uid text,sid text,expected_revision integer,expected_owners text[],decision text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE cap record;
BEGIN
  SELECT * INTO cap FROM public.incommon_native_production_group_status(cid,uid,sid);
  IF NOT cap.eligible OR cap.roster_version IS DISTINCT FROM expected_revision OR cap.member_ids IS DISTINCT FROM expected_owners THEN RETURN false; END IF;
  IF decision='withdraw' THEN
    IF NOT cap.room_approved THEN RETURN false; END IF;
    UPDATE public.native_mls_production_group_room SET revision=revision+1 WHERE "conversationId"=cid;
    UPDATE public.native_mls_v3_generation SET state='invalidated' WHERE "conversationId"=cid AND state<>'invalidated';
    RETURN true;
  END IF;
  IF decision IS DISTINCT FROM 'approve' OR NOT cap.accepting_new THEN RETURN false; END IF;
  INSERT INTO public.native_mls_production_group_room("conversationId",revision,"governedAt") VALUES (cid,cap.roster_version,clock_timestamp() AT TIME ZONE 'UTC')
    ON CONFLICT ("conversationId") DO UPDATE SET "governedAt"=coalesce(native_mls_production_group_room."governedAt",EXCLUDED."governedAt");
  INSERT INTO public.native_mls_production_group_vote("conversationId",revision,"ownerId","sessionId","memberIds")
    VALUES(cid,cap.roster_version,uid,sid,cap.member_ids) ON CONFLICT ("conversationId",revision,"ownerId") DO NOTHING;
  RETURN true;
END $$;

-- A production-group irreversible closure must be attributed to all current
-- group votes, in addition to the existing all-selected-leaf signed closure.
CREATE FUNCTION public.incommon_guard_group_cutover_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE version_now integer; owned_at timestamp; allowed boolean;
BEGIN
  SELECT revision,"governedAt" INTO version_now,owned_at FROM public.native_mls_production_group_room WHERE "conversationId"=NEW."conversationId" FOR SHARE;
  IF owned_at IS NULL THEN RETURN NEW; END IF;
  SELECT "acceptingNew" INTO allowed FROM public.native_mls_production_group_policy WHERE id='ordinary-group-v1' FOR SHARE;
  IF allowed IS DISTINCT FROM true OR (SELECT count(*) FROM public.native_mls_production_group_vote v WHERE v."conversationId"=NEW."conversationId" AND
    v.revision=version_now AND v."ownerId"=ANY(NEW."archiveMemberIds") AND v."memberIds"=NEW."archiveMemberIds")<>cardinality(NEW."archiveMemberIds") THEN
    RAISE EXCEPTION 'GROUP_CUTOVER_NOT_APPROVED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_group_cutover_guard BEFORE INSERT ON native_mls_cutover FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_group_cutover_v1();
COMMIT;
