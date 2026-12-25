BEGIN;
-- An independent admission tier, initially OFF. Never promote an existing
-- generation: selection, signature, archive audience and member snapshots
-- stay immutable. SQL admission and application runtime must both opt in.
CREATE TABLE "native_mls_v3_capacity_policy" (
  "id" TEXT PRIMARY KEY CHECK ("id"='wide16'),
  "enabled" BOOLEAN NOT NULL DEFAULT false
);
INSERT INTO "native_mls_v3_capacity_policy" ("id","enabled") VALUES ('wide16',false);

ALTER TABLE "native_mls_v3_generation" ADD COLUMN "capacityTier" TEXT NOT NULL DEFAULT 'base8';
ALTER TABLE "native_mls_v3_generation"
  DROP CONSTRAINT "native_mls_v3_generation_ownerCount_check",
  DROP CONSTRAINT "native_mls_v3_generation_leafCount_check",
  ADD CONSTRAINT native_v3_tier_counts CHECK (
    ("capacityTier"='base8' AND "ownerCount" BETWEEN 2 AND 4 AND "leafCount" BETWEEN 2 AND 8)
    OR ("capacityTier"='wide16' AND "ownerCount" BETWEEN 5 AND 8 AND "leafCount" BETWEEN 5 AND 16)
  );
-- The independently retained leafCount <= 2 * ownerCount check and head's
-- exact selected devices/owner checks still apply to both tiers.

CREATE FUNCTION incommon_native_v3_owner_limit(candidate TEXT) RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE wide BOOLEAN;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "native_mls_existing_required" r
      JOIN "conversation" c ON c.id=r."conversationId"
      WHERE c.id=candidate AND c.type='group' AND NOT c."isPublic" AND c."spaceId" IS NULL AND c."plaintextWritesClosed"
        AND NOT EXISTS (SELECT 1 FROM "project" p WHERE p."conversationId"=c.id)
        AND NOT EXISTS (SELECT 1 FROM "secure_conversation" s WHERE s."conversationId"=c.id)
        AND NOT EXISTS (SELECT 1 FROM "native_mls_required" n WHERE n."conversationId"=c.id)
        AND NOT EXISTS (SELECT 1 FROM "native_mls_cutover" n WHERE n."conversationId"=c.id)) THEN
    RETURN 4;
  END IF;
  -- Serialize admission against an operator changing the tier during this tx.
  SELECT enabled INTO wide FROM "native_mls_v3_capacity_policy" WHERE id='wide16' FOR SHARE;
  RETURN CASE WHEN wide IS TRUE THEN 8 ELSE 4 END;
END $$;

CREATE FUNCTION incommon_guard_native_v3_capacity_tier() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."capacityTier"='wide16' THEN
    IF incommon_native_v3_owner_limit(NEW."conversationId")<>8 OR
       (NEW."requestPayload"::jsonb->'capacityTier') IS DISTINCT FROM '"wide16"'::jsonb THEN
      RAISE EXCEPTION 'NATIVE_V3_WIDE_ADMISSION' USING ERRCODE='23514';
    END IF;
  ELSIF NEW."requestPayload"::jsonb ? 'capacityTier' THEN
    RAISE EXCEPTION 'NATIVE_V3_TIER_MISMATCH' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_v3_capacity_tier_guard BEFORE INSERT ON "native_mls_v3_generation"
  FOR EACH ROW EXECUTE FUNCTION incommon_guard_native_v3_capacity_tier();
-- incommon_guard_native_v3_generation already makes every field other than
-- state, epoch and sequence immutable on UPDATE, including capacityTier.

CREATE OR REPLACE FUNCTION incommon_guard_existing_new_members() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind TEXT;
BEGIN
  IF NEW.status='active' AND EXISTS (SELECT 1 FROM "native_mls_existing_required" WHERE "conversationId"=NEW."conversationId") THEN
    SELECT type INTO kind FROM "conversation" WHERE id=NEW."conversationId" FOR UPDATE;
    -- Oversized historical rosters convert without ejecting anyone. Only
    -- new active admissions face the current pilot cap.
    IF (TG_OP='INSERT' OR OLD.status<>'active' OR (OLD."conversationId",OLD."userId") IS DISTINCT FROM (NEW."conversationId",NEW."userId")) AND
      (NEW.role NOT IN ('owner','admin','moderator','member') OR (SELECT count(*) FROM "conversation_participant" WHERE "conversationId"=NEW."conversationId" AND status='active' AND "userId"<>NEW."userId") >= CASE WHEN kind='dm' THEN 2 ELSE incommon_native_v3_owner_limit(NEW."conversationId") END) THEN
      RAISE EXCEPTION 'NATIVE_EXISTING_ROSTER_LIMIT' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
COMMIT;
