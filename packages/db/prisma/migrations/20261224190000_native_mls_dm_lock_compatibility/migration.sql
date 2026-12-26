BEGIN;

-- A lifecycle mutation must still interlock with native DM admission (which
-- locks the account rows FOR UPDATE). It must not upgrade a non-key user
-- update to FOR UPDATE while an unrelated secure-inbox enrollment holds a
-- foreign-key KEY SHARE lock across its relay handoff. NO KEY UPDATE conflicts
-- with native admission while remaining compatible with those FK checks.
-- Preserve the existing migration checksum and repair the installed functions.
CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_owner(owner_id TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id=owner_id FOR NO KEY UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated'
  WHERE g.state<>'invalidated' AND EXISTS (SELECT 1 FROM "native_mls_device" d
    WHERE d."ownerId"=owner_id AND d.id IN (g."coordinatorDeviceId",g."peerDeviceId"));
END $$;

CREATE OR REPLACE FUNCTION incommon_invalidate_native_dm_pair(a TEXT,b TEXT) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "user" WHERE id IN (a,b) ORDER BY id FOR NO KEY UPDATE;
  UPDATE "native_mls_dm_generation" g SET state='invalidated' FROM "native_mls_device" x,"native_mls_device" y
  WHERE g.state<>'invalidated' AND x.id=g."coordinatorDeviceId" AND y.id=g."peerDeviceId"
    AND ((x."ownerId"=a AND y."ownerId"=b) OR (x."ownerId"=b AND y."ownerId"=a));
END $$;

COMMIT;
