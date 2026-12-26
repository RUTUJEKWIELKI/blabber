BEGIN;
-- Empty by default, including after applying this migration to production.
-- A distinct preview database operator must explicitly provision the marker
-- before the first account or conversation exists. Never auto-seed this.
CREATE TABLE "native_mls_preview_isolation" (
  "id" TEXT PRIMARY KEY CHECK ("id" ~ '^[0-9a-f]{32}$'),
  "webOrigin" TEXT NOT NULL CHECK ("webOrigin" ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE FUNCTION incommon_guard_native_mls_preview_isolation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'NATIVE_PREVIEW_MARKER_IMMUTABLE' USING ERRCODE='23514'; END IF;
  IF current_database() <> 'incommon_e2ee_preview_' || NEW.id THEN
    RAISE EXCEPTION 'NATIVE_PREVIEW_DATABASE_ID_MISMATCH' USING ERRCODE='23514';
  END IF;
  -- Take locks against a concurrent account/conversation insertion during
  -- initialization. A renamed database with production users cannot qualify.
  LOCK TABLE public."user", public."conversation" IN SHARE MODE;
  LOCK TABLE public.native_mls_existing_policy, public.native_mls_v3_capacity_policy IN SHARE MODE;
  IF NOT EXISTS (SELECT 1 FROM public.native_mls_existing_policy WHERE id='private-human-v1' AND state='disabled')
    OR NOT EXISTS (SELECT 1 FROM public.native_mls_v3_capacity_policy WHERE id='wide16' AND NOT enabled)
    OR EXISTS (SELECT 1 FROM public."user") OR EXISTS (SELECT 1 FROM public."conversation") THEN
    RAISE EXCEPTION 'NATIVE_PREVIEW_DATABASE_NOT_EMPTY' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_mls_preview_marker_guard BEFORE INSERT OR UPDATE OR DELETE ON "native_mls_preview_isolation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_mls_preview_isolation();
CREATE TRIGGER native_mls_preview_marker_no_truncate BEFORE TRUNCATE ON "native_mls_preview_isolation"
  FOR EACH STATEMENT EXECUTE FUNCTION incommon_guard_native_mls_preview_isolation();
-- Explicitly keep unsupported wider/legacy conversion policies OFF in a
-- provisioned preview fixture, including during a warm process lifetime.
CREATE FUNCTION incommon_guard_native_mls_preview_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.native_mls_preview_isolation) THEN
    IF TG_TABLE_NAME='native_mls_existing_policy' THEN
      IF NEW.state <> 'disabled' THEN RAISE EXCEPTION 'NATIVE_PREVIEW_UNSUPPORTED_POLICY' USING ERRCODE='23514'; END IF;
    ELSIF NEW.enabled THEN RAISE EXCEPTION 'NATIVE_PREVIEW_UNSUPPORTED_POLICY' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_mls_preview_existing_policy_guard BEFORE UPDATE ON "native_mls_existing_policy"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_mls_preview_policy();
CREATE TRIGGER native_mls_preview_capacity_policy_guard BEFORE UPDATE ON "native_mls_v3_capacity_policy"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_mls_preview_policy();
COMMIT;
