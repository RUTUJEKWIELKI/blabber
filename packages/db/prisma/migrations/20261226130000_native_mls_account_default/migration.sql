BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;

-- New, explicit and versioned scope, never inferred from an old pilot opt-in.
-- Withdrawal advances the account epoch. The original source of a standing
-- authorization is immutable; only the currently active epoch can apply.
CREATE TABLE "native_mls_account_default_v1" (
  "ownerId" text NOT NULL,
  "consentEpoch" integer NOT NULL CHECK ("consentEpoch" >= 1),
  "authorizedAt" timestamp(3) NOT NULL,
  "sessionId" text NOT NULL,
  CONSTRAINT "native_mls_account_default_v1_pkey" PRIMARY KEY ("ownerId", "consentEpoch")
);
ALTER TABLE "native_mls_account_default_v1" ADD CONSTRAINT "native_mls_default_account_fkey" FOREIGN KEY ("ownerId")
    REFERENCES public.native_mls_production_account_consent("ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- A stable row must exist even for an account which has never opted in.
-- Advisory locks alone do not refresh REPEATABLE READ snapshots; a writer
-- also locks this row, so a committed newer authorization fails serialization
-- rather than treating an old snapshot's absent consent as permission.
-- This is synchronization metadata only, not a consent or a device key.
CREATE TABLE "native_mls_account_default_fence_v1" (
  "ownerId" text PRIMARY KEY,
  "revision" bigint NOT NULL DEFAULT 0 CHECK ("revision">=0)
);
ALTER TABLE "native_mls_account_default_fence_v1" ADD CONSTRAINT "native_mls_default_fence_owner_fkey" FOREIGN KEY ("ownerId")
  REFERENCES public."user"(id) ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE FUNCTION public.incommon_native_seed_account_default_fence_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.native_mls_account_default_fence_v1 ("ownerId") VALUES (NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER native_account_default_fence_seed AFTER INSERT ON public."user"
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_seed_account_default_fence_v1();
-- The trigger installation excludes concurrent user inserts until commit.
INSERT INTO public.native_mls_account_default_fence_v1 ("ownerId") SELECT id FROM public."user";

CREATE FUNCTION public.incommon_native_guard_account_default_fence_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW."ownerId"=OLD."ownerId" AND NEW.revision=OLD.revision+1 THEN RETURN NEW; END IF;
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public."user" WHERE id=OLD."ownerId") THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_ACCOUNT_DEFAULT_FENCE_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_account_default_fence_immutable BEFORE UPDATE OR DELETE ON public.native_mls_account_default_fence_v1
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_guard_account_default_fence_v1();
CREATE TRIGGER native_account_default_fence_no_truncate BEFORE TRUNCATE ON public.native_mls_account_default_fence_v1
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_native_guard_account_default_fence_v1();

CREATE FUNCTION public.incommon_native_advance_account_default_fence_v1(uid text)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('incommon:account-default:v1:'||uid,0));
  UPDATE public.native_mls_account_default_fence_v1 SET revision=revision+1 WHERE "ownerId"=uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_ACCOUNT_DEFAULT_FENCE_MISSING' USING ERRCODE='23514'; END IF;
END $$;
CREATE FUNCTION public.incommon_native_grant_account_default_fence_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.incommon_native_advance_account_default_fence_v1(NEW."ownerId");
  RETURN NEW;
END $$;
CREATE TRIGGER native_account_default_fence_grant AFTER INSERT ON public.native_mls_account_default_v1
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_grant_account_default_fence_v1();

CREATE FUNCTION public.incommon_native_guard_account_default_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.native_mls_production_account_consent WHERE "ownerId"=OLD."ownerId") THEN RETURN OLD; END IF;
  END IF;
  RAISE EXCEPTION 'NATIVE_ACCOUNT_DEFAULT_IMMUTABLE' USING ERRCODE='23514';
END $$;
CREATE TRIGGER native_account_default_immutable BEFORE UPDATE OR DELETE ON public.native_mls_account_default_v1
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_guard_account_default_v1();
CREATE TRIGGER native_account_default_no_truncate BEFORE TRUNCATE ON public.native_mls_account_default_v1
  FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_native_guard_account_default_v1();

-- A NULL source represents the existing explicit conversation approval.
-- Do not update, relabel or backfill any existing room, vote or account.
ALTER TABLE "native_mls_production_dm_consent"
  ADD COLUMN "firstApprovalScope" text CHECK ("firstApprovalScope" IS NULL OR ("firstApprovalScope"='all-private-dms-v1' AND "firstApprovedAt" IS NOT NULL));
ALTER TABLE "native_mls_production_dm_consent"
  ADD COLUMN "secondApprovalScope" text CHECK ("secondApprovalScope" IS NULL OR ("secondApprovalScope"='all-private-dms-v1' AND "secondApprovedAt" IS NOT NULL));

CREATE FUNCTION public.incommon_native_guard_default_provenance_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (OLD."firstApprovedAt" IS NOT NULL AND NEW."firstApprovalScope" IS DISTINCT FROM OLD."firstApprovalScope")
      OR (OLD."secondApprovedAt" IS NOT NULL AND NEW."secondApprovalScope" IS DISTINCT FROM OLD."secondApprovalScope") THEN
      RAISE EXCEPTION 'NATIVE_ACCOUNT_DEFAULT_SOURCE_IMMUTABLE' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW."firstApprovalScope" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.native_mls_account_default_v1 s WHERE (s."ownerId",s."consentEpoch",s."authorizedAt",s."sessionId")
      =(NEW."firstOwnerId",NEW."firstAccountEpoch",NEW."firstApprovedAt",NEW."firstSessionId"))
    OR NEW."secondApprovalScope" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.native_mls_account_default_v1 s WHERE (s."ownerId",s."consentEpoch",s."authorizedAt",s."sessionId")
      =(NEW."secondOwnerId",NEW."secondAccountEpoch",NEW."secondApprovedAt",NEW."secondSessionId")) THEN
    RAISE EXCEPTION 'NATIVE_ACCOUNT_DEFAULT_SOURCE_MISSING' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_account_default_source_guard BEFORE INSERT OR UPDATE OF "firstApprovalScope","secondApprovalScope" ON public.native_mls_production_dm_consent
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_guard_default_provenance_v1();

CREATE FUNCTION public.incommon_native_record_account_default_v1(uid text,sid text)
RETURNS text LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  -- Same canonical production, operator, accountable owner, and live-session
  -- gates as the original account enrollment. HTTP additionally requires a
  -- recent step-up and the exact, separately requested scope.
  -- Enrollment scans for queued writes after taking the exclusive account
  -- lock; it must see writers that committed while it waited.
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'ACCOUNT_DIRECT_MESSAGE_ENROLLMENT_REQUIRES_READ_COMMITTED' USING ERRCODE='25000';
  END IF;
  IF NOT public.incommon_native_production_record_account_consent(uid,sid) THEN RETURN 'denied'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('incommon:account-default:v1:'||uid,0));
  IF EXISTS (SELECT 1 FROM public.native_mls_account_default_v1 d JOIN public.native_mls_production_account_consent a
      USING ("ownerId","consentEpoch") WHERE a."ownerId"=uid AND a."withdrawnAt" IS NULL) THEN RETURN 'enabled'; END IF;
  -- A pre-issued plaintext upload URL cannot be unissued, and a previously
  -- scheduled plaintext send must not unexpectedly publish after this choice.
  -- No data is silently erased/cancelled: fail and let the owner retry.
  IF EXISTS (SELECT 1 FROM public.conversation c JOIN public.conversation_participant cp ON cp."conversationId"=c.id
      WHERE cp."userId"=uid AND cp.status IN ('active','request') AND c.type='dm' AND NOT c."isPublic" AND c."spaceId" IS NULL
      AND c."legacyChatUploadUntil">clock_timestamp() AT TIME ZONE 'UTC'
      AND NOT EXISTS (SELECT 1 FROM public.project p WHERE p."conversationId"=c.id))
    OR EXISTS (SELECT 1 FROM public.message m JOIN public.conversation c ON c.id=m."conversationId"
      LEFT JOIN public.message_meta meta ON meta."messageId"=m.id
      WHERE m."senderId"=uid AND m."deletedAt" IS NULL AND m."scheduledAt" IS NOT NULL
      AND (meta."publishedAt" IS NULL OR m."scheduledAt">clock_timestamp() AT TIME ZONE 'UTC')
      AND c.type='dm' AND NOT c."isPublic" AND c."spaceId" IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.project p WHERE p."conversationId"=c.id)) THEN
    RETURN 'pending_legacy_writes';
  END IF;
  INSERT INTO public.native_mls_account_default_v1 ("ownerId","consentEpoch","authorizedAt","sessionId")
    SELECT a."ownerId",a."consentEpoch",clock_timestamp() AT TIME ZONE 'UTC',sid
      FROM public.native_mls_production_account_consent a WHERE a."ownerId"=uid AND a."withdrawnAt" IS NULL
    ON CONFLICT ("ownerId","consentEpoch") DO NOTHING;
  RETURN 'enabled';
END $$;

-- Serialize a withdrawal with outgoing legacy writers and upgrades, including
-- when a pre-existing, older server calls the original withdrawal function.
CREATE FUNCTION public.incommon_native_lock_default_withdrawal_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  -- Never decide whether an authorization changed from an old snapshot's
  -- observation of the optional standing-consent row.
  IF OLD."withdrawnAt" IS NULL AND NEW."withdrawnAt" IS NOT NULL THEN
    PERFORM public.incommon_native_advance_account_default_fence_v1(OLD."ownerId");
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_account_default_withdraw_lock BEFORE UPDATE OF "withdrawnAt" ON public.native_mls_production_account_consent
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_lock_default_withdrawal_v1();

CREATE FUNCTION public.incommon_native_prepare_account_dm_v1(cid text,uid text,sid text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  owners text[];
  basis public.native_mls_production_dm_consent%ROWTYPE;
  auth1 public.native_mls_account_default_v1%ROWTYPE;
  auth2 public.native_mls_account_default_v1%ROWTYPE;
  cap RECORD;
BEGIN
  -- Parent/owner/policy locks and live ACL are exactly those for a manual
  -- request. No client-supplied peer, session for the peer, or list of rooms.
  SELECT * INTO cap FROM public.incommon_native_production_dm_status(cid,uid,sid);
  IF NOT cap.eligible OR cap.mode='retired' OR NOT cap.accepting_new THEN RETURN false; END IF;
  owners:=public.incommon_native_production_dm_pair(cid,uid);
  IF owners IS NULL THEN RETURN false; END IF;
  SELECT s.* INTO auth1 FROM public.native_mls_account_default_v1 s JOIN public.native_mls_production_account_consent a
    USING ("ownerId","consentEpoch") WHERE s."ownerId"=owners[1] AND a."withdrawnAt" IS NULL;
  SELECT s.* INTO auth2 FROM public.native_mls_account_default_v1 s JOIN public.native_mls_production_account_consent a
    USING ("ownerId","consentEpoch") WHERE s."ownerId"=owners[2] AND a."withdrawnAt" IS NULL;
  IF (owners[1]=uid AND auth1."ownerId" IS NULL) OR (owners[2]=uid AND auth2."ownerId" IS NULL) THEN RETURN false; END IF;
  IF cap.converted OR cap.can_start THEN RETURN true; END IF;
  SELECT * INTO basis FROM public.native_mls_production_dm_consent WHERE "conversationId"=cid FOR UPDATE;
  -- Do not even mark/archive an unapproved recipient's room or persist an
  -- outbound request. Wait for bilateral permission (standing or direct).
  IF (basis."firstApprovedAt" IS NULL AND auth1."ownerId" IS NULL)
    OR (basis."secondApprovedAt" IS NULL AND auth2."ownerId" IS NULL) THEN RETURN true; END IF;
  INSERT INTO public.native_mls_production_dm_consent ("conversationId","firstOwnerId","secondOwnerId")
    VALUES (cid,owners[1],owners[2]) ON CONFLICT ("conversationId") DO NOTHING;
  IF basis."firstApprovedAt" IS NULL THEN
    UPDATE public.native_mls_production_dm_consent SET "firstApprovedAt"=auth1."authorizedAt",
      "firstSessionId"=auth1."sessionId","firstAccountEpoch"=auth1."consentEpoch","firstApprovalScope"='all-private-dms-v1'
      WHERE "conversationId"=cid;
  END IF;
  IF basis."secondApprovedAt" IS NULL THEN
    UPDATE public.native_mls_production_dm_consent SET "secondApprovedAt"=auth2."authorizedAt",
      "secondSessionId"=auth2."sessionId","secondAccountEpoch"=auth2."consentEpoch","secondApprovalScope"='all-private-dms-v1'
      WHERE "conversationId"=cid;
  END IF;
  UPDATE public.native_mls_production_dm_consent SET "enrolledAt"=clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "conversationId"=cid AND "enrolledAt" IS NULL AND "firstApprovedAt" IS NOT NULL AND "secondApprovedAt" IS NOT NULL;
  -- Does not touch crypto devices, messages, generations, signed operations
  -- or the legacy plaintext fence. Clients still prove exact key ownership.
  RETURN true;
END $$;
-- This is an outgoing guard for the opting-in account, not an irreversible
-- change to anyone else's thread. Even older clients cannot commit a new
-- ordinary plaintext DM or edit its payload after the account's choice.
-- Channels, groups, Space/Project threads and bot tables have distinct scope.
CREATE FUNCTION public.incommon_native_account_default_blocks_plaintext_v1(cid text,uid text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.conversation c WHERE c.id=cid AND c.type='dm' AND NOT c."isPublic"
    AND c."spaceId" IS NULL AND NOT EXISTS (SELECT 1 FROM public.project p WHERE p."conversationId"=c.id)) THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('incommon:account-default:v1:'||uid,0));
  -- A post-snapshot UPDATE to this persistent row raises serialization
  -- failure under RR/Serializable. Unchanged ordinary writers still work
  -- at those isolation levels. Read Committed sees the current consent
  -- in the next volatile SQL statement after waiting for the same lock.
  PERFORM "ownerId" FROM public.native_mls_account_default_fence_v1 WHERE "ownerId"=uid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_ACCOUNT_DEFAULT_FENCE_MISSING' USING ERRCODE='23514'; END IF;
  RETURN EXISTS (SELECT 1 FROM public.native_mls_account_default_v1 d JOIN public.native_mls_production_account_consent a
    USING ("ownerId","consentEpoch") WHERE a."ownerId"=uid AND a."withdrawnAt" IS NULL);
END $$;

CREATE FUNCTION public.incommon_native_guard_account_default_message_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW."senderId"=OLD."senderId" AND NEW."conversationId"=OLD."conversationId" THEN
    IF TG_TABLE_NAME='message' THEN
      -- Existing history remains readable and erasable. No replacement text,
      -- new media or publication is permitted under the guise of deletion.
      IF NEW."deletedAt" IS NOT NULL AND NEW.content IS NULL AND NEW."mediaUrl" IS NULL AND NEW.sticker IS NULL
        AND (NEW."mediaName" IS NULL OR NEW."mediaName" IS NOT DISTINCT FROM OLD."mediaName")
        AND (NEW."mediaType" IS NULL OR NEW."mediaType" IS NOT DISTINCT FROM OLD."mediaType")
        AND (NEW.poll IS NULL OR NEW.poll IS NOT DISTINCT FROM OLD.poll)
        AND NEW."scheduledAt" IS NOT DISTINCT FROM OLD."scheduledAt" THEN RETURN NEW; END IF;
    ELSE
      IF NEW."messageId"=OLD."messageId" AND NEW."mediaKey" IS NULL AND
        NEW."publishedAt" IS NOT DISTINCT FROM OLD."publishedAt" THEN RETURN NEW; END IF;
    END IF;
  END IF;
  IF public.incommon_native_account_default_blocks_plaintext_v1(NEW."conversationId",NEW."senderId") THEN
    RAISE EXCEPTION 'ACCOUNT_DEFAULT_ENCRYPTED_DM_REQUIRED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_account_default_message_guard BEFORE INSERT OR UPDATE OF "conversationId","senderId",content,"mediaUrl","mediaName","mediaType",sticker,poll,"scheduledAt","deletedAt" ON public.message
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_guard_account_default_message_v1();
CREATE TRIGGER native_account_default_meta_guard BEFORE INSERT OR UPDATE OF "conversationId","senderId","messageId","mediaKey","publishedAt" ON public.message_meta
  FOR EACH ROW EXECUTE FUNCTION public.incommon_native_guard_account_default_message_v1();
COMMIT;
