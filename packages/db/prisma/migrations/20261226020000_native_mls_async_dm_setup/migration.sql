BEGIN;
SET LOCAL search_path = pg_catalog, public, pg_temp;
-- No policy/consent/data updates. Only signed, specifically opted-in future
-- ordinary-DM generations can use the longer admission windows. Preserve the
-- previous exact bounds for every other request, including stored approvals.
-- The old table-level checks were unnamed. Select by their exact columns,
-- not the machine-generated "checkN" suffix; fail if schema drift is found.
DO $$
DECLARE item record; target text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('public.native_mls_v3_generation'::regclass, 'createdAt'::text),
    ('public.native_mls_cutover_approval'::regclass, 'approvedAt'::text)
  ) AS t(rel,timestamp_col) LOOP
    SELECT c.conname INTO STRICT target FROM pg_constraint c
    WHERE c.conrelid=item.rel AND c.contype='c' AND
      (SELECT array_agg(a.attname::text ORDER BY a.attname::text COLLATE "C")
         FROM pg_attribute a WHERE a.attrelid=item.rel AND a.attnum=ANY(c.conkey))
      = ARRAY[item.timestamp_col,'expiresAt'];
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.rel, target);
  END LOOP;
END $$;
ALTER TABLE public.native_mls_v3_generation ADD CONSTRAINT native_v3_bounded_setup_window
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+CASE
    WHEN "requestPayload"::jsonb->>'asyncSetup'='async-v1' THEN interval '7 days' ELSE interval '30 minutes' END);
ALTER TABLE public.native_mls_cutover_approval ADD CONSTRAINT native_v3_bounded_vote_window
  CHECK ("expiresAt">"approvedAt" AND "expiresAt"<="approvedAt"+CASE
    WHEN payload::jsonb->>'approvalWindow'='24h' THEN interval '24 hours' ELSE interval '5 minutes' END);

-- Request payload and timing are immutable on updates (existing v3 guard).
-- Checking the real production admission capability again prevents a signed
-- string from broadening the eligibility of preview/legacy/group modes.
CREATE FUNCTION public.incommon_guard_native_async_dm_start() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (NEW."requestPayload"::jsonb ? 'asyncSetup') THEN RETURN NEW; END IF;
  IF NEW."requestPayload"::jsonb->>'asyncSetup' IS DISTINCT FROM 'async-v1'
    OR NEW."capacityTier"<>'base8' OR NEW."ownerCount"<>2 OR
    NOT EXISTS (SELECT 1 FROM public.incommon_native_production_dm_status(
      NEW."conversationId",NEW."coordinatorOwnerId",current_setting('incommon.ordinary_dm_async_session_id',true))
      WHERE eligible AND can_start) THEN
    RAISE EXCEPTION 'NATIVE_ASYNC_DM_NOT_ADMITTED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_guard_async_dm_start BEFORE INSERT ON public.native_mls_v3_generation
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_async_dm_start();

-- The irreversible plaintext fence still requires unanimous signed intent
-- from each selected leaf. The original live-session/expiry/roster/STOP/ACL,
-- receipt tombstones, single-use signed challenges and freshness checks stay
-- in force. A long vote has its own explicit signed choice; it never renews.
CREATE FUNCTION public.incommon_guard_native_async_dm_vote() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (NEW.payload::jsonb ? 'approvalWindow') THEN RETURN NEW; END IF;
  -- Invalidation must remain possible if eligibility/session has since gone.
  -- Existing guards independently restrict this update to invalidatedAt only.
  IF TG_OP='UPDATE' AND NEW."invalidatedAt" IS NOT NULL AND NEW.receipt=OLD.receipt THEN RETURN NEW; END IF;
  IF NEW.payload::jsonb->>'approvalWindow' IS DISTINCT FROM '24h' OR
    NOT EXISTS (SELECT 1 FROM public.native_mls_v3_generation
      WHERE "conversationId"=NEW."conversationId" AND generation=NEW.generation AND "requestPayload"::jsonb->>'asyncSetup'='async-v1') OR
    NOT EXISTS (SELECT 1 FROM public.incommon_native_production_dm_status(NEW."conversationId",NEW."ownerId",NEW."sessionId")
      WHERE eligible AND can_cutover) THEN
    RAISE EXCEPTION 'NATIVE_ASYNC_DM_VOTE_NOT_ADMITTED' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_guard_async_dm_vote BEFORE INSERT OR UPDATE ON public.native_mls_cutover_approval
  FOR EACH ROW EXECUTE FUNCTION public.incommon_guard_native_async_dm_vote();
COMMIT;
