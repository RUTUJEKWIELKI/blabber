BEGIN;
SET LOCAL search_path = public, pg_catalog, pg_temp;

-- A deployment requirement is neither a user's consent nor a room cutover.
-- It controls new ordinary writes, not access to existing history. Starts OFF.
CREATE TABLE public.native_mls_private_sending_policy (
  id text PRIMARY KEY CHECK (id='private-sending-v1'),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO public.native_mls_private_sending_policy(id) VALUES ('private-sending-v1');

-- Same scope as private group/DM routing; deliberately independent of size,
-- enrollment, pilot capacity, device presence and recipient availability.
CREATE FUNCTION public.incommon_private_sending_scope(cid text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT EXISTS (SELECT 1 FROM public.conversation c WHERE c.id=cid AND c.type IN ('dm','group')
    AND NOT c."isPublic" AND c."spaceId" IS NULL AND NOT EXISTS
    (SELECT 1 FROM public.project p WHERE p."conversationId"=c.id))
$$;

-- Read-only display and dispatch hint. Never selects a transport or grants
-- membership/keys. Writers use the locked form below.
CREATE FUNCTION public.incommon_private_sending_required(cid text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT CASE WHEN (SELECT enabled FROM public.native_mls_private_sending_policy WHERE id='private-sending-v1') IS FALSE
    THEN false ELSE public.incommon_private_sending_scope(cid) END
$$;

CREATE FUNCTION public.incommon_guard_private_sending_policy() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'PRIVATE_SENDING_POLICY_SINGLETON' USING ERRCODE='23514'; END IF;
  IF NEW.id<>OLD.id THEN RAISE EXCEPTION 'PRIVATE_SENDING_POLICY_SINGLETON' USING ERRCODE='23514'; END IF;
  IF OLD.enabled OR NOT NEW.enabled THEN RETURN NEW; END IF;
  -- Writers hold a share lock on this singleton until commit. At activation
  -- the exclusive UPDATE lock serializes before a fresh, read-committed scan.
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'PRIVATE_SENDING_REQUIRES_READ_COMMITTED' USING ERRCODE='25000'; END IF;
  IF starts_with(current_database(),'incommon_e2ee_preview_') OR starts_with(current_user::text,'incommon_e2ee_preview_') OR
    EXISTS (SELECT 1 FROM public.native_mls_preview_isolation) OR NOT public.incommon_native_production_global_off() OR
    NOT EXISTS (SELECT 1 FROM public.native_mls_production_enrollment_policy WHERE id='ordinary-dm-v1' AND "acceptingNew") OR
    NOT EXISTS (SELECT 1 FROM public.native_mls_production_group_policy WHERE id='ordinary-group-v1' AND "acceptingNew") THEN
    RAISE EXCEPTION 'PRIVATE_SENDING_TRANSPORT_NOT_READY' USING ERRCODE='23514'; END IF;
  IF EXISTS (SELECT 1 FROM public.conversation c WHERE public.incommon_private_sending_scope(c.id)
    AND (c."legacyChatUploadUntil">clock_timestamp() AT TIME ZONE 'UTC' OR public.incommon_cutover_has_pending_messages(c.id))) THEN
    RAISE EXCEPTION 'PRIVATE_SENDING_PENDING_SCHEDULE_OR_UPLOAD' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER private_sending_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON public.native_mls_private_sending_policy
 FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_private_sending_policy();
CREATE TRIGGER private_sending_policy_no_truncate BEFORE TRUNCATE ON public.native_mls_private_sending_policy
 FOR EACH STATEMENT EXECUTE FUNCTION public.incommon_guard_private_sending_policy();

CREATE FUNCTION public.incommon_private_sending_blocked(cid text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE required boolean; c public.conversation%ROWTYPE;
BEGIN
  -- Lock the parent first, as the normal sender, upload and cutover do. A
  -- concurrently modified parent/policy/project cannot pass via a stale RR
  -- snapshot. Writers continue using the existing canonical conversation lock order.
  SELECT * INTO c FROM public.conversation WHERE id=cid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRIVATE_SENDING_UNKNOWN_PARENT' USING ERRCODE='23514'; END IF;
  SELECT enabled INTO STRICT required FROM public.native_mls_private_sending_policy
      WHERE id='private-sending-v1' FOR SHARE;
  IF NOT required OR c.type NOT IN ('dm','group') OR c."isPublic" OR c."spaceId" IS NOT NULL THEN RETURN false; END IF;
  PERFORM id FROM public.project WHERE "conversationId"=cid FOR SHARE;
  RETURN NOT FOUND;
END $$;

CREATE FUNCTION public.incommon_private_sending_guard_payload() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE blocked boolean;
BEGIN
  blocked:=public.incommon_private_sending_blocked(NEW."conversationId");
  IF TG_OP='UPDATE' AND NEW."conversationId"<>OLD."conversationId" THEN
    blocked:=blocked OR public.incommon_private_sending_blocked(OLD."conversationId");
  END IF;
  IF NOT blocked THEN RETURN NEW; END IF;
  -- Erasure and FK nulling remain available; never add replacement payload,
  -- move a row, restore deleted content, or let a schedule become published.
  IF TG_OP='UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME='message' THEN
      IF (to_jsonb(NEW)-ARRAY['content','mediaUrl','sticker','deletedAt','replyToId','forwardedFromId'])
       IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['content','mediaUrl','sticker','deletedAt','replyToId','forwardedFromId'])
       AND (NEW.content IS NULL OR NEW.content IS NOT DISTINCT FROM OLD.content)
       AND (NEW."mediaUrl" IS NULL OR NEW."mediaUrl" IS NOT DISTINCT FROM OLD."mediaUrl")
       AND (NEW.sticker IS NULL OR NEW.sticker IS NOT DISTINCT FROM OLD.sticker)
       AND (NEW."replyToId" IS NULL OR NEW."replyToId" IS NOT DISTINCT FROM OLD."replyToId")
       AND (NEW."forwardedFromId" IS NULL OR NEW."forwardedFromId" IS NOT DISTINCT FROM OLD."forwardedFromId")
       AND (NEW."deletedAt" IS NOT DISTINCT FROM OLD."deletedAt" OR (OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL))
       THEN RETURN NEW; END IF;
    ELSIF TG_TABLE_NAME='message_meta' THEN
      IF (to_jsonb(NEW)-ARRAY['mediaKey','updatedAt']) IS NOT DISTINCT FROM (to_jsonb(OLD)-ARRAY['mediaKey','updatedAt'])
        AND NEW."mediaKey" IS NULL THEN RETURN NEW; END IF;
    END IF;
  END IF;
  RAISE EXCEPTION 'PRIVATE_MESSAGING_REQUIRES_ENCRYPTION' USING ERRCODE='23514';
END $$;
CREATE TRIGGER private_sending_message_guard BEFORE INSERT OR UPDATE ON public.message
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_payload();
CREATE TRIGGER private_sending_meta_guard BEFORE INSERT OR UPDATE ON public.message_meta
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_payload();
CREATE TRIGGER private_sending_comment_guard BEFORE INSERT OR UPDATE ON public.channel_comment
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_payload();

CREATE FUNCTION public.incommon_private_sending_attachment_lease() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW."legacyChatUploadUntil" IS DISTINCT FROM OLD."legacyChatUploadUntil" AND NEW."legacyChatUploadUntil">clock_timestamp() AT TIME ZONE 'UTC'
    AND public.incommon_private_sending_blocked(OLD.id) THEN
    RAISE EXCEPTION 'PRIVATE_MESSAGING_REQUIRES_ENCRYPTION' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
-- Announcements are shared text, not encrypted application envelopes.
CREATE FUNCTION public.incommon_guard_private_announcement() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.announcement IS NOT NULL AND NEW.announcement IS DISTINCT FROM OLD.announcement
     AND public.incommon_private_sending_blocked(OLD.id) THEN
    RAISE EXCEPTION 'PRIVATE_MESSAGING_REQUIRES_ENCRYPTION' USING ERRCODE='23514';
  END IF; RETURN NEW;
END $$;
CREATE TRIGGER private_sending_announcement_guard BEFORE UPDATE OF announcement ON public.conversation
 FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_private_announcement();
CREATE TRIGGER private_sending_upload_guard BEFORE UPDATE OF "legacyChatUploadUntil" ON public.conversation
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_attachment_lease();

-- A reaction's freeform payload, a forward of a legacy message, or a side
-- row in an unrelated conversation must not smuggle an archived message.
CREATE FUNCTION public.incommon_private_sending_guard_ref(mid text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE cid text;
BEGIN
  IF mid IS NULL THEN RETURN; END IF;
  SELECT "conversationId" INTO cid FROM public.message WHERE id=mid;
  IF cid IS NOT NULL AND public.incommon_private_sending_blocked(cid) THEN
    RAISE EXCEPTION 'PRIVATE_MESSAGING_REQUIRES_ENCRYPTION' USING ERRCODE='23514';
  END IF;
END $$;
CREATE FUNCTION public.incommon_private_sending_guard_side() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='message' THEN
    IF TG_OP='INSERT' OR NEW."forwardedFromId" IS DISTINCT FROM OLD."forwardedFromId" THEN
      PERFORM public.incommon_private_sending_guard_ref(NEW."forwardedFromId"); END IF;
    IF TG_OP='INSERT' OR NEW."replyToId" IS DISTINCT FROM OLD."replyToId" THEN
      PERFORM public.incommon_private_sending_guard_ref(NEW."replyToId"); END IF;
  ELSE
    IF TG_TABLE_NAME='message_meta' AND TG_OP='UPDATE' THEN
      IF NEW."mediaKey" IS NULL AND NEW."messageId"=OLD."messageId" AND NEW."conversationId"=OLD."conversationId"
        THEN RETURN NEW; END IF;
    END IF;
    PERFORM public.incommon_private_sending_guard_ref(NEW."messageId");
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER private_sending_reference_guard BEFORE INSERT OR UPDATE OF "replyToId","forwardedFromId" ON public.message
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_side();
CREATE TRIGGER private_sending_reaction_guard BEFORE INSERT OR UPDATE ON public.message_reaction
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_side();
CREATE TRIGGER private_sending_meta_reference_guard BEFORE INSERT OR UPDATE OF "messageId","conversationId" ON public.message_meta
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_side();
CREATE TRIGGER private_sending_comment_reference_guard BEFORE INSERT OR UPDATE ON public.channel_comment
 FOR EACH ROW EXECUTE FUNCTION public.incommon_private_sending_guard_side();
-- Do not turn a private group public to recover its plaintext composer.
-- A newly created public channel is a distinct, explicitly unencrypted surface.
CREATE FUNCTION public.incommon_guard_private_sending_class() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF (NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.type,OLD."isPublic",OLD."spaceId") AND
    public.incommon_private_sending_blocked(OLD.id) THEN
    RAISE EXCEPTION 'PRIVATE_MESSAGING_CLASS_CHANGE_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER private_sending_class_guard BEFORE UPDATE OF type,"isPublic","spaceId" ON public.conversation
 FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_private_sending_class();

-- Linked project rooms are a separate feature. The application creates an
-- empty room and links it in the same transaction. Do not repurpose a room
-- with private payload, approvals or history as a new unencrypted project.
CREATE FUNCTION public.incommon_guard_private_project_link() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW."conversationId" IS NOT DISTINCT FROM OLD."conversationId" THEN RETURN NEW; END IF;
  IF NEW."conversationId" IS NOT NULL AND public.incommon_private_sending_blocked(NEW."conversationId") AND
    (EXISTS (SELECT 1 FROM public.message WHERE "conversationId"=NEW."conversationId")
     OR EXISTS (SELECT 1 FROM public.conversation WHERE id=NEW."conversationId" AND
        ("plaintextWritesClosed" OR "legacyChatUploadUntil">clock_timestamp() AT TIME ZONE 'UTC'))
     OR EXISTS (SELECT 1 FROM public.native_mls_production_group_room WHERE "conversationId"=NEW."conversationId" AND "governedAt" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.native_mls_production_dm_consent WHERE "conversationId"=NEW."conversationId")) THEN
    RAISE EXCEPTION 'PRIVATE_MESSAGING_CLASS_CHANGE_UNAVAILABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER private_sending_project_link BEFORE INSERT OR UPDATE OF "conversationId" ON public.project
 FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_private_project_link();

CREATE FUNCTION public.incommon_check_newly_private_room(cid text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM public.conversation WHERE id=cid) THEN RETURN; END IF;
  IF public.incommon_private_sending_blocked(cid) AND
    (EXISTS (SELECT 1 FROM public.conversation WHERE id=cid AND "legacyChatUploadUntil">clock_timestamp() AT TIME ZONE 'UTC')
    OR public.incommon_cutover_has_pending_messages(cid)) THEN
    RAISE EXCEPTION 'PRIVATE_SENDING_PENDING_SCHEDULE_OR_UPLOAD' USING ERRCODE='23514';
  END IF;
END $$;
CREATE FUNCTION public.incommon_guard_newly_private_room() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_TABLE_NAME='project' THEN
    IF TG_OP='DELETE' THEN PERFORM public.incommon_check_newly_private_room(OLD."conversationId"); RETURN OLD; END IF;
    IF NEW."conversationId" IS DISTINCT FROM OLD."conversationId" THEN PERFORM public.incommon_check_newly_private_room(OLD."conversationId"); END IF;
  ELSE
    IF TG_OP='INSERT' THEN
      -- A raw/older writer can populate these fields on creation without an UPDATE.
      IF (NEW.announcement IS NOT NULL OR NEW."legacyChatUploadUntil">clock_timestamp() AT TIME ZONE 'UTC') AND
        public.incommon_private_sending_blocked(NEW.id) THEN
        RAISE EXCEPTION 'PRIVATE_MESSAGING_REQUIRES_ENCRYPTION' USING ERRCODE='23514'; END IF;
    ELSIF (NEW.type,NEW."isPublic",NEW."spaceId") IS DISTINCT FROM (OLD.type,OLD."isPublic",OLD."spaceId") THEN
      PERFORM public.incommon_check_newly_private_room(NEW.id);
      IF NEW.announcement IS NOT NULL AND NEW.announcement IS DISTINCT FROM OLD.announcement AND
        public.incommon_private_sending_blocked(NEW.id) THEN
        RAISE EXCEPTION 'PRIVATE_MESSAGING_REQUIRES_ENCRYPTION' USING ERRCODE='23514'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER private_sending_project_unlink AFTER UPDATE OF "conversationId" OR DELETE ON public.project
 FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_newly_private_room();
CREATE TRIGGER private_sending_new_scope AFTER INSERT OR UPDATE OF type,"isPublic","spaceId" ON public.conversation
 FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_newly_private_room();
COMMIT;
