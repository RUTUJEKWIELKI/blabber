BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;

-- Separate from the prior one-room operator cohort. No approvals are copied,
-- inferred, or seeded. The only seed is the operator enrollment STOP gate.
CREATE TABLE "native_mls_production_enrollment_policy" (
  "id" TEXT PRIMARY KEY CHECK ("id" = 'ordinary-dm-v1'),
  "acceptingNew" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "native_mls_production_enrollment_policy" (id) VALUES ('ordinary-dm-v1');

-- STOP must be an update, never accidental removal of an entitlement row
-- required by already-converted sessions. No application setter is exposed.
CREATE FUNCTION public.incommon_guard_native_production_enrollment_policy()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN RAISE EXCEPTION 'NATIVE_PRODUCTION_ENROLLMENT_POLICY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id THEN RAISE EXCEPTION 'NATIVE_PRODUCTION_ENROLLMENT_POLICY_IMMUTABLE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_enrollment_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_production_enrollment_policy"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_production_enrollment_policy();
CREATE TRIGGER native_production_enrollment_policy_no_truncate BEFORE TRUNCATE ON "native_mls_production_enrollment_policy"
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_guard_native_production_enrollment_policy();


CREATE TABLE "native_mls_production_account_consent" (
  "ownerId" TEXT PRIMARY KEY,
  "consentedAt" TIMESTAMP(3) NOT NULL,
  "sessionId" TEXT NOT NULL,
  "consentEpoch" INTEGER NOT NULL DEFAULT 1 CHECK ("consentEpoch" >= 1),
  "withdrawnAt" TIMESTAMP(3),
  CHECK ("withdrawnAt" IS NULL OR "withdrawnAt" >= "consentedAt")
);
ALTER TABLE "native_mls_production_account_consent" ADD CONSTRAINT "native_prod_account_consent_owner_fkey" FOREIGN KEY ("ownerId")
  REFERENCES public."user"(id) ON DELETE CASCADE ON UPDATE RESTRICT;

-- Advancing an account consent epoch irreversibly invalidates every pending
-- room approval previously bound to it, without fan-out locking other rooms
-- from an account-ordered transaction. Reapproval cannot restore old epochs.
CREATE FUNCTION public.incommon_guard_native_production_account_consent()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'NATIVE_PRODUCTION_ACCOUNT_CONSENT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM public."user" WHERE id=OLD."ownerId") THEN
      RAISE EXCEPTION 'NATIVE_PRODUCTION_ACCOUNT_CONSENT_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW IS NOT DISTINCT FROM OLD THEN RETURN OLD; END IF;
  IF NEW."ownerId" IS DISTINCT FROM OLD."ownerId" THEN
    RAISE EXCEPTION 'NATIVE_PRODUCTION_ACCOUNT_CONSENT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF OLD."withdrawnAt" IS NULL AND NEW."withdrawnAt" IS NOT NULL AND NEW."consentEpoch"=OLD."consentEpoch"+1
    AND (NEW."consentedAt",NEW."sessionId") IS NOT DISTINCT FROM (OLD."consentedAt",OLD."sessionId") THEN RETURN NEW; END IF;
  IF OLD."withdrawnAt" IS NOT NULL AND NEW."withdrawnAt" IS NULL AND NEW."consentEpoch"=OLD."consentEpoch"
    AND NEW."consentedAt">=OLD."withdrawnAt" THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'NATIVE_PRODUCTION_ACCOUNT_CONSENT_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_production_account_consent_immutable BEFORE UPDATE OR DELETE ON "native_mls_production_account_consent"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_production_account_consent();
CREATE TRIGGER native_production_account_consent_no_truncate BEFORE TRUNCATE ON "native_mls_production_account_consent"
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_guard_native_production_account_consent();

CREATE TABLE "native_mls_production_dm_consent" (
  "conversationId" TEXT PRIMARY KEY,
  "firstOwnerId" TEXT NOT NULL,
  "secondOwnerId" TEXT NOT NULL,
  "firstApprovedAt" TIMESTAMP(3),
  "firstSessionId" TEXT,
  "firstAccountEpoch" INTEGER CHECK ("firstAccountEpoch" >= 1),
  "secondApprovedAt" TIMESTAMP(3),
  "secondSessionId" TEXT,
  "secondAccountEpoch" INTEGER CHECK ("secondAccountEpoch" >= 1),
  "firstWithdrawnAt" TIMESTAMP(3),
  "secondWithdrawnAt" TIMESTAMP(3),
  "enrolledAt" TIMESTAMP(3),
  "retiredAt" TIMESTAMP(3),
  CHECK (length("firstOwnerId") > 0 AND "firstOwnerId" COLLATE "C" < "secondOwnerId" COLLATE "C"),
  CHECK (("firstApprovedAt" IS NULL) = ("firstSessionId" IS NULL)),
  CHECK (("firstApprovedAt" IS NULL) = ("firstAccountEpoch" IS NULL)),
  CHECK (("secondApprovedAt" IS NULL) = ("secondSessionId" IS NULL)),
  CHECK (("secondApprovedAt" IS NULL) = ("secondAccountEpoch" IS NULL)),
  CHECK ("firstWithdrawnAt" IS NULL OR ("firstApprovedAt" IS NOT NULL AND "firstWithdrawnAt" >= "firstApprovedAt")),
  CHECK ("secondWithdrawnAt" IS NULL OR ("secondApprovedAt" IS NOT NULL AND "secondWithdrawnAt" >= "secondApprovedAt")),
  CHECK ("enrolledAt" IS NULL OR ("firstApprovedAt" IS NOT NULL AND "secondApprovedAt" IS NOT NULL
    AND "enrolledAt" >= "firstApprovedAt" AND "enrolledAt" >= "secondApprovedAt"))
);
CREATE INDEX "native_prod_dm_consent_first_owner_idx" ON "native_mls_production_dm_consent"("firstOwnerId");
CREATE INDEX "native_prod_dm_consent_second_owner_idx" ON "native_mls_production_dm_consent"("secondOwnerId");
ALTER TABLE "native_mls_production_dm_consent" ADD CONSTRAINT "native_prod_dm_consent_conversation_fkey" FOREIGN KEY ("conversationId")
  REFERENCES public."conversation"(id) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_production_dm_consent" ADD CONSTRAINT "native_prod_dm_consent_first_owner_fkey" FOREIGN KEY ("firstOwnerId")
  REFERENCES public."user"(id) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "native_mls_production_dm_consent" ADD CONSTRAINT "native_prod_dm_consent_second_owner_fkey" FOREIGN KEY ("secondOwnerId")
  REFERENCES public."user"(id) ON DELETE CASCADE ON UPDATE RESTRICT;

-- These are database capabilities, not raw RPCs: the server independently
-- proves canonical origin, authenticated caller, recent explicit intent,
-- and signed device/MLS proof.
CREATE FUNCTION public.incommon_native_production_live_session(uid TEXT, sid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF uid IS NULL OR sid IS NULL OR starts_with(current_database(), 'incommon_e2ee_preview_')
    OR starts_with(current_user::text, 'incommon_e2ee_preview_') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public."native_mls_preview_isolation") THEN RETURN false; END IF;
  PERFORM id FROM public."session" WHERE id = sid AND "userId" = uid
    AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE;
  RETURN FOUND;
END $$;

CREATE FUNCTION public.incommon_native_production_account_live(uid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF uid IS NULL OR starts_with(current_database(), 'incommon_e2ee_preview_')
    OR starts_with(current_user::text, 'incommon_e2ee_preview_') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public."native_mls_preview_isolation") THEN RETURN false; END IF;
  PERFORM id FROM public."user" WHERE id = uid FOR NO KEY UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM public."user" WHERE id = uid AND "suspendedUntil" > (clock_timestamp() AT TIME ZONE 'UTC'))
    AND NOT EXISTS (SELECT 1 FROM public."account_state" WHERE "userId" = uid AND "deactivatedAt" IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM public."account_deletion" WHERE "userId" = uid AND "cancelledAt" IS NULL AND "completedAt" IS NULL);
END $$;

-- Existing lock ordering: parent -> global durable policies -> owner rows.
-- Never lock a conversation if the actor is not currently an active member.
CREATE FUNCTION public.incommon_native_production_dm_pair(cid TEXT, uid TEXT)
RETURNS TEXT[] LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  c public."conversation"%ROWTYPE;
  owners TEXT[];
  owner_id TEXT;
  marker public."native_mls_production_dm_consent"%ROWTYPE;
  physical_cutover boolean;
BEGIN
  IF cid IS NULL OR uid IS NULL OR starts_with(current_database(), 'incommon_e2ee_preview_')
    OR starts_with(current_user::text, 'incommon_e2ee_preview_') THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public."native_mls_preview_isolation") THEN RETURN NULL; END IF;
  SELECT * INTO c FROM public."conversation" WHERE id = cid
    AND EXISTS (SELECT 1 FROM public."conversation_participant" p WHERE p."conversationId" = cid AND p."userId" = uid AND p.status = 'active')
    FOR UPDATE SKIP LOCKED;
  IF NOT FOUND OR c.type <> 'dm' OR c."isPublic" OR c."spaceId" IS NOT NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public."project" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."secure_conversation" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_required" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_existing_required" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_production_text_cohort" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_dm_generation" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_dm_v1_predecessor" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_dm_v2_generation" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_dm_v2_head" WHERE "conversationId" = cid) THEN RETURN NULL; END IF;
  PERFORM id FROM public."native_mls_creation_policy" WHERE id = 'private-human' AND NOT enabled FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM id FROM public."native_mls_existing_policy" WHERE id = 'private-human-v1' AND state = 'disabled' FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM id FROM public."native_mls_v3_capacity_policy" WHERE id = 'wide16' AND NOT enabled FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT array_agg(p."userId" ORDER BY p."userId" COLLATE "C") INTO owners
    FROM public."conversation_participant" p WHERE p."conversationId" = cid AND p.status = 'active';
  IF cardinality(owners) IS DISTINCT FROM 2 OR NOT uid = ANY(owners)
    OR EXISTS (SELECT 1 FROM public."conversation_participant" p WHERE p."conversationId" = cid
      AND (p.status NOT IN ('active','left','removed') OR (p.status = 'active' AND p.role NOT IN ('owner','admin','moderator','member'))))
    OR EXISTS (SELECT 1 FROM public."conversation_join_request" WHERE "conversationId" = cid
      AND status = 'pending' AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')) THEN RETURN NULL; END IF;
  SELECT * INTO marker FROM public."native_mls_production_dm_consent" WHERE "conversationId" = cid;
  physical_cutover := EXISTS (SELECT 1 FROM public."native_mls_cutover" WHERE "conversationId" = cid);
  IF c."plaintextWritesClosed" <> physical_cutover THEN RETURN NULL; END IF;
  IF marker."conversationId" IS NOT NULL THEN
    IF marker."firstOwnerId" <> owners[1] OR marker."secondOwnerId" <> owners[2] OR marker."retiredAt" IS NOT NULL THEN RETURN NULL; END IF;
    IF physical_cutover AND marker."enrolledAt" IS NULL THEN RETURN NULL; END IF;
  ELSIF physical_cutover OR EXISTS (SELECT 1 FROM public."native_mls_v3_head" WHERE "conversationId" = cid)
    OR EXISTS (SELECT 1 FROM public."native_mls_v3_generation" WHERE "conversationId" = cid) THEN
    RETURN NULL; -- Never claim a pre-existing non-lifecycle encrypted room.
  END IF;
  FOREACH owner_id IN ARRAY owners LOOP
    IF NOT public.incommon_native_production_account_live(owner_id) THEN RETURN NULL; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public."blocked_user" WHERE "blockerId" = ANY(owners) AND "blockedId" = ANY(owners))
    OR EXISTS (SELECT 1 FROM public."user" u CROSS JOIN public."user" peer
      WHERE u.id = ANY(owners) AND peer.id = ANY(owners) AND u.id <> peer.id
      AND (u."chatWhoCanMessage" NOT IN ('everyone','following')
       OR (u."chatWhoCanMessage" = 'following' AND NOT EXISTS
         (SELECT 1 FROM public."follow" f WHERE f."followerId" = u.id AND f."followingId" = peer.id))
       OR (u."chatWhoCanMessage" = 'everyone' AND u."isPrivate" AND NOT EXISTS
         (SELECT 1 FROM public."follow" f WHERE f."followerId" = peer.id AND f."followingId" = u.id)))) THEN RETURN NULL; END IF;
  RETURN owners;
END $$;

-- A missing/withdrawn/reapproved account can never make an old pending
-- room approval current. Physically converted rooms retain their distinct
-- immutable cutover basis; their live ACL is still checked independently.
CREATE FUNCTION public.incommon_native_production_stale_dm_approval(row_consent public."native_mls_production_dm_consent")
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT (row_consent."firstApprovedAt" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public."native_mls_production_account_consent" a WHERE a."ownerId"=row_consent."firstOwnerId"
      AND a."withdrawnAt" IS NULL AND a."consentEpoch"=row_consent."firstAccountEpoch"))
    OR (row_consent."secondApprovedAt" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public."native_mls_production_account_consent" a WHERE a."ownerId"=row_consent."secondOwnerId"
      AND a."withdrawnAt" IS NULL AND a."consentEpoch"=row_consent."secondAccountEpoch"))
$$;

-- STOP prevents new ordinary conversation closure; existing candidate
-- ciphertext stays readable to its same currently-authorized members.
CREATE FUNCTION public.incommon_native_production_dm_status(cid TEXT, uid TEXT, sid TEXT)
RETURNS TABLE (eligible boolean, mode TEXT, account_approved boolean, room_approved boolean,
  peer_approved boolean, accepting_new boolean, can_read boolean, can_start boolean,
  can_cutover boolean, enrolled boolean, converted boolean)
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  owners TEXT[];
  row_consent public."native_mls_production_dm_consent"%ROWTYPE;
  both_accounts boolean;
  stale_approval boolean;
BEGIN
  eligible:=false; mode:='unavailable'; account_approved:=false; room_approved:=false; peer_approved:=false;
  accepting_new:=false; can_read:=false; can_start:=false; can_cutover:=false; enrolled:=false; converted:=false;
  owners:=public.incommon_native_production_dm_pair(cid,uid);
  IF owners IS NULL OR NOT public.incommon_native_production_live_session(uid,sid) THEN RETURN NEXT; RETURN; END IF;
  SELECT p."acceptingNew" INTO accepting_new FROM public."native_mls_production_enrollment_policy" p WHERE p.id='ordinary-dm-v1' FOR SHARE;
  IF NOT FOUND THEN accepting_new:=false; RETURN NEXT; RETURN; END IF;
  eligible:=true;
  PERFORM a."ownerId" FROM public."native_mls_production_account_consent" a WHERE a."ownerId" = ANY(owners)
    ORDER BY a."ownerId" COLLATE "C" FOR SHARE;
  account_approved:=EXISTS (SELECT 1 FROM public."native_mls_production_account_consent" a WHERE a."ownerId"=uid AND a."withdrawnAt" IS NULL);
  both_accounts:=(SELECT count(*)=2 FROM public."native_mls_production_account_consent" a WHERE a."ownerId"=ANY(owners) AND a."withdrawnAt" IS NULL);
  SELECT * INTO row_consent FROM public."native_mls_production_dm_consent" WHERE "conversationId"=cid FOR SHARE;
  IF uid=owners[1] THEN
    room_approved:=row_consent."firstApprovedAt" IS NOT NULL AND row_consent."firstWithdrawnAt" IS NULL;
    peer_approved:=row_consent."secondApprovedAt" IS NOT NULL AND row_consent."secondWithdrawnAt" IS NULL;
  ELSE
    room_approved:=row_consent."secondApprovedAt" IS NOT NULL AND row_consent."secondWithdrawnAt" IS NULL;
    peer_approved:=row_consent."firstApprovedAt" IS NOT NULL AND row_consent."firstWithdrawnAt" IS NULL;
  END IF;
  enrolled:=row_consent."enrolledAt" IS NOT NULL;
  converted:=enrolled AND EXISTS (SELECT 1 FROM public."native_mls_cutover" WHERE "conversationId"=cid);
  stale_approval:=public.incommon_native_production_stale_dm_approval(row_consent);
  IF NOT converted AND stale_approval THEN
    IF uid=owners[1] THEN
      room_approved:=room_approved AND EXISTS (SELECT 1 FROM public."native_mls_production_account_consent" a
        WHERE a."ownerId"=owners[1] AND a."withdrawnAt" IS NULL AND a."consentEpoch"=row_consent."firstAccountEpoch");
      peer_approved:=peer_approved AND EXISTS (SELECT 1 FROM public."native_mls_production_account_consent" a
        WHERE a."ownerId"=owners[2] AND a."withdrawnAt" IS NULL AND a."consentEpoch"=row_consent."secondAccountEpoch");
    ELSE
      room_approved:=room_approved AND EXISTS (SELECT 1 FROM public."native_mls_production_account_consent" a
        WHERE a."ownerId"=owners[2] AND a."withdrawnAt" IS NULL AND a."consentEpoch"=row_consent."secondAccountEpoch");
      peer_approved:=peer_approved AND EXISTS (SELECT 1 FROM public."native_mls_production_account_consent" a
        WHERE a."ownerId"=owners[1] AND a."withdrawnAt" IS NULL AND a."consentEpoch"=row_consent."firstAccountEpoch");
    END IF;
  END IF;
  can_cutover:=NOT converted AND accepting_new AND enrolled AND both_accounts AND room_approved AND peer_approved AND NOT stale_approval;
  can_start:=converted OR can_cutover;
  can_read:=can_start OR (enrolled AND EXISTS (SELECT 1 FROM public."native_mls_v3_generation" WHERE "conversationId"=cid));
  mode:=CASE WHEN converted THEN 'converted' WHEN can_cutover THEN 'ready'
    WHEN stale_approval OR row_consent."firstWithdrawnAt" IS NOT NULL OR row_consent."secondWithdrawnAt" IS NOT NULL THEN 'retired'
    WHEN NOT accepting_new OR enrolled THEN 'paused' ELSE 'pending' END;
  RETURN NEXT;
END $$;

CREATE FUNCTION public.incommon_native_production_global_off()
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM id FROM public."native_mls_creation_policy" WHERE id='private-human' AND NOT enabled FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM id FROM public."native_mls_existing_policy" WHERE id='private-human-v1' AND state='disabled' FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM id FROM public."native_mls_v3_capacity_policy" WHERE id='wide16' AND NOT enabled FOR SHARE;
  RETURN FOUND;
END $$;

CREATE FUNCTION public.incommon_native_production_record_account_consent(uid TEXT, sid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.incommon_native_production_account_live(uid) OR NOT public.incommon_native_production_live_session(uid,sid)
    OR NOT public.incommon_native_production_global_off() THEN RETURN false; END IF;
  PERFORM id FROM public."native_mls_production_enrollment_policy" WHERE id='ordinary-dm-v1' AND "acceptingNew" FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public."native_mls_production_account_consent" ("ownerId","consentedAt","sessionId")
    VALUES (uid,clock_timestamp() AT TIME ZONE 'UTC',sid)
    ON CONFLICT ("ownerId") DO UPDATE SET "consentedAt"=EXCLUDED."consentedAt", "sessionId"=EXCLUDED."sessionId", "withdrawnAt"=NULL
      WHERE public."native_mls_production_account_consent"."withdrawnAt" IS NOT NULL;
  RETURN true;
END $$;
CREATE FUNCTION public.incommon_native_production_withdraw_account_consent(uid TEXT, sid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT public.incommon_native_production_account_live(uid) OR NOT public.incommon_native_production_live_session(uid,sid) THEN RETURN false; END IF;
  UPDATE public."native_mls_production_account_consent" SET "withdrawnAt"=clock_timestamp() AT TIME ZONE 'UTC', "consentEpoch"="consentEpoch"+1
    WHERE "ownerId"=uid AND "withdrawnAt" IS NULL;
  RETURN FOUND;
END $$;

CREATE FUNCTION public.incommon_native_production_record_dm_consent(cid TEXT, uid TEXT, sid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  owners TEXT[];
  existing public."native_mls_production_dm_consent"%ROWTYPE;
  epoch INTEGER;
BEGIN
  owners:=public.incommon_native_production_dm_pair(cid,uid);
  IF owners IS NULL OR NOT public.incommon_native_production_live_session(uid,sid) THEN RETURN false; END IF;
  PERFORM id FROM public."native_mls_production_enrollment_policy" WHERE id='ordinary-dm-v1' AND "acceptingNew" FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT "consentEpoch" INTO epoch FROM public."native_mls_production_account_consent" WHERE "ownerId"=uid AND "withdrawnAt" IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO existing FROM public."native_mls_production_dm_consent" WHERE "conversationId"=cid FOR UPDATE;
  IF FOUND AND (existing."retiredAt" IS NOT NULL OR existing."firstWithdrawnAt" IS NOT NULL OR existing."secondWithdrawnAt" IS NOT NULL
    OR public.incommon_native_production_stale_dm_approval(existing)) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public."native_mls_cutover" WHERE "conversationId"=cid) THEN RETURN false; END IF;
  INSERT INTO public."native_mls_production_dm_consent" ("conversationId","firstOwnerId","secondOwnerId")
    VALUES (cid,owners[1],owners[2]) ON CONFLICT ("conversationId") DO NOTHING;
  IF uid=owners[1] THEN
    UPDATE public."native_mls_production_dm_consent" SET "firstApprovedAt"=clock_timestamp() AT TIME ZONE 'UTC',"firstSessionId"=sid,"firstAccountEpoch"=epoch
      WHERE "conversationId"=cid AND "firstApprovedAt" IS NULL;
  ELSE
    UPDATE public."native_mls_production_dm_consent" SET "secondApprovedAt"=clock_timestamp() AT TIME ZONE 'UTC',"secondSessionId"=sid,"secondAccountEpoch"=epoch
      WHERE "conversationId"=cid AND "secondApprovedAt" IS NULL;
  END IF;
  IF (SELECT count(*)=2 FROM public."native_mls_production_account_consent" WHERE "ownerId"=ANY(owners) AND "withdrawnAt" IS NULL) THEN
    UPDATE public."native_mls_production_dm_consent" SET "enrolledAt"=clock_timestamp() AT TIME ZONE 'UTC'
      WHERE "conversationId"=cid AND "enrolledAt" IS NULL AND "firstApprovedAt" IS NOT NULL AND "secondApprovedAt" IS NOT NULL;
  END IF;
  RETURN true;
END $$;

CREATE FUNCTION public.incommon_native_production_withdraw_dm_consent(cid TEXT, uid TEXT, sid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE owners TEXT[];
BEGIN
  -- Withdrawal cannot reopen plaintext or alter already-approved cutover.
  owners:=public.incommon_native_production_dm_pair(cid,uid);
  IF owners IS NULL OR NOT public.incommon_native_production_live_session(uid,sid) THEN RETURN false; END IF;
  IF uid=owners[1] THEN
    UPDATE public."native_mls_production_dm_consent" SET "firstWithdrawnAt"=clock_timestamp() AT TIME ZONE 'UTC'
      WHERE "conversationId"=cid AND "firstApprovedAt" IS NOT NULL AND "firstWithdrawnAt" IS NULL;
  ELSE
    UPDATE public."native_mls_production_dm_consent" SET "secondWithdrawnAt"=clock_timestamp() AT TIME ZONE 'UTC'
      WHERE "conversationId"=cid AND "secondApprovedAt" IS NOT NULL AND "secondWithdrawnAt" IS NULL;
  END IF;
  RETURN FOUND;
END $$;

CREATE FUNCTION public.incommon_native_production_device_allowed(uid TEXT, sid TEXT)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  candidate TEXT;
  status RECORD;
BEGIN
  IF uid IS NULL OR sid IS NULL OR starts_with(current_database(), 'incommon_e2ee_preview_')
    OR starts_with(current_user::text, 'incommon_e2ee_preview_') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public."native_mls_preview_isolation") THEN RETURN false; END IF;
  -- Recovery precedes account-only enrollment so parent/owner ordering is
  -- never inverted. Only previously enrolled actual V3 rooms are considered.
  FOR candidate IN SELECT d."conversationId" FROM public."native_mls_production_dm_consent" d
    WHERE uid IN (d."firstOwnerId",d."secondOwnerId") AND d."enrolledAt" IS NOT NULL AND d."retiredAt" IS NULL
      AND EXISTS (SELECT 1 FROM public."native_mls_v3_generation" g WHERE g."conversationId"=d."conversationId")
    ORDER BY d."enrolledAt" DESC, d."conversationId" LIMIT 32
  LOOP
    SELECT * INTO status FROM public.incommon_native_production_dm_status(candidate,uid,sid);
    IF status.can_read THEN RETURN true; END IF;
  END LOOP;
  IF NOT public.incommon_native_production_account_live(uid) OR NOT public.incommon_native_production_live_session(uid,sid)
    OR NOT public.incommon_native_production_global_off() THEN RETURN false; END IF;
  PERFORM id FROM public."native_mls_production_enrollment_policy" WHERE id='ordinary-dm-v1' AND "acceptingNew" FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM "ownerId" FROM public."native_mls_production_account_consent" WHERE "ownerId"=uid AND "withdrawnAt" IS NULL FOR SHARE;
  RETURN FOUND;
END $$;
CREATE FUNCTION public.incommon_native_production_account_status(uid TEXT, sid TEXT)
RETURNS TABLE (eligible boolean, account_approved boolean, accepting_new boolean, can_device boolean)
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  eligible:=false; account_approved:=false; accepting_new:=false; can_device:=false;
  can_device:=public.incommon_native_production_device_allowed(uid,sid);
  IF NOT public.incommon_native_production_account_live(uid) OR NOT public.incommon_native_production_live_session(uid,sid)
    OR NOT public.incommon_native_production_global_off() THEN can_device:=false; RETURN NEXT; RETURN; END IF;
  SELECT p."acceptingNew" INTO accepting_new FROM public."native_mls_production_enrollment_policy" p WHERE p.id='ordinary-dm-v1' FOR SHARE;
  IF NOT FOUND THEN accepting_new:=false; can_device:=false; RETURN NEXT; RETURN; END IF;
  eligible:=true;
  PERFORM "ownerId" FROM public."native_mls_production_account_consent" WHERE "ownerId"=uid AND "withdrawnAt" IS NULL FOR SHARE;
  account_approved:=FOUND;
  RETURN NEXT;
END $$;

-- A second check in the irreversible marker's own write transaction prevents
-- a stale server operation from closing an ordinary room after STOP.
CREATE FUNCTION public.incommon_native_production_guard_cutover()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  marker public."native_mls_production_dm_consent"%ROWTYPE;
  owners TEXT[];
BEGIN
  SELECT * INTO marker FROM public."native_mls_production_dm_consent" WHERE "conversationId"=NEW."conversationId";
  IF NOT FOUND THEN RETURN NEW; END IF; -- No changes to pre-existing local transport policy.
  owners:=public.incommon_native_production_dm_pair(NEW."conversationId",marker."firstOwnerId");
  IF owners IS NULL OR marker."enrolledAt" IS NULL OR marker."firstWithdrawnAt" IS NOT NULL
    OR marker."secondWithdrawnAt" IS NOT NULL OR public.incommon_native_production_stale_dm_approval(marker) THEN
    RAISE EXCEPTION 'NATIVE_PRODUCTION_DM_NOT_ADMITTED' USING ERRCODE='23514';
  END IF;
  PERFORM id FROM public."native_mls_production_enrollment_policy" WHERE id='ordinary-dm-v1' AND "acceptingNew" FOR SHARE;
  IF NOT FOUND OR NOT (SELECT count(*)=2 FROM public."native_mls_production_account_consent"
    WHERE "ownerId"=ANY(owners) AND "withdrawnAt" IS NULL) THEN
    RAISE EXCEPTION 'NATIVE_PRODUCTION_DM_ENROLLMENT_STOPPED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_lifecycle_guard_cutover BEFORE INSERT ON public."native_mls_cutover"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_production_guard_cutover();

-- Durable retirement is one-way. No sequence of leaving and rejoining, or
-- temporarily reclassifying the conversation, can resurrect consent.
CREATE FUNCTION public.incommon_retire_native_production_dm(cid TEXT)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public."native_mls_production_dm_consent" SET "retiredAt"=clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "conversationId"=cid AND "retiredAt" IS NULL;
END $$;
CREATE FUNCTION public.incommon_guard_native_production_dm_membership()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.status='active' THEN PERFORM public.incommon_retire_native_production_dm(OLD."conversationId"); END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD.status='active' AND (NEW.status<>'active'
    OR NEW."conversationId"<>OLD."conversationId" OR NEW."userId"<>OLD."userId"
    OR NEW.role NOT IN ('owner','admin','moderator','member')) THEN
    PERFORM public.incommon_retire_native_production_dm(OLD."conversationId");
  END IF;
  IF NEW.status='active' AND EXISTS (SELECT 1 FROM public."native_mls_production_dm_consent" d
    WHERE d."conversationId"=NEW."conversationId" AND NEW."userId" NOT IN (d."firstOwnerId",d."secondOwnerId")) THEN
    PERFORM public.incommon_retire_native_production_dm(NEW."conversationId");
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_dm_membership_retire AFTER INSERT OR UPDATE OF "conversationId","userId",status,role OR DELETE ON public."conversation_participant"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_production_dm_membership();
CREATE FUNCTION public.incommon_guard_native_production_dm_class()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.type<>'dm' OR NEW."isPublic" OR NEW."spaceId" IS NOT NULL THEN PERFORM public.incommon_retire_native_production_dm(NEW.id); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_dm_class_retire AFTER UPDATE OF type,"isPublic","spaceId" ON public."conversation"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_production_dm_class();
CREATE FUNCTION public.incommon_guard_native_production_project_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW."conversationId" IS NOT NULL THEN PERFORM public.incommon_retire_native_production_dm(NEW."conversationId"); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_dm_project_retire AFTER INSERT OR UPDATE OF "conversationId" ON public."project"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_production_project_link();

CREATE FUNCTION public.incommon_immutable_native_production_dm()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'NATIVE_PRODUCTION_DM_CONSENT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF TG_OP='DELETE' THEN
    IF EXISTS (SELECT 1 FROM public."conversation" WHERE id=OLD."conversationId")
      AND EXISTS (SELECT 1 FROM public."user" WHERE id=OLD."firstOwnerId")
      AND EXISTS (SELECT 1 FROM public."user" WHERE id=OLD."secondOwnerId") THEN
      RAISE EXCEPTION 'NATIVE_PRODUCTION_DM_CONSENT_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW."conversationId" IS DISTINCT FROM OLD."conversationId" OR
    NEW."firstOwnerId" IS DISTINCT FROM OLD."firstOwnerId" OR NEW."secondOwnerId" IS DISTINCT FROM OLD."secondOwnerId" OR
    (OLD."firstApprovedAt" IS NOT NULL AND (NEW."firstApprovedAt",NEW."firstSessionId",NEW."firstAccountEpoch") IS DISTINCT FROM (OLD."firstApprovedAt",OLD."firstSessionId",OLD."firstAccountEpoch")) OR
    (OLD."secondApprovedAt" IS NOT NULL AND (NEW."secondApprovedAt",NEW."secondSessionId",NEW."secondAccountEpoch") IS DISTINCT FROM (OLD."secondApprovedAt",OLD."secondSessionId",OLD."secondAccountEpoch")) OR
    (OLD."firstWithdrawnAt" IS NOT NULL AND NEW."firstWithdrawnAt" IS DISTINCT FROM OLD."firstWithdrawnAt") OR
    (OLD."secondWithdrawnAt" IS NOT NULL AND NEW."secondWithdrawnAt" IS DISTINCT FROM OLD."secondWithdrawnAt") OR
    (OLD."enrolledAt" IS NOT NULL AND NEW."enrolledAt" IS DISTINCT FROM OLD."enrolledAt") OR
    (OLD."retiredAt" IS NOT NULL AND NEW."retiredAt" IS DISTINCT FROM OLD."retiredAt") THEN
    RAISE EXCEPTION 'NATIVE_PRODUCTION_DM_CONSENT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_production_dm_consent_immutable BEFORE UPDATE OR DELETE ON public."native_mls_production_dm_consent"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_immutable_native_production_dm();
CREATE TRIGGER native_production_dm_consent_no_truncate BEFORE TRUNCATE ON public."native_mls_production_dm_consent"
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_immutable_native_production_dm();

COMMIT;
