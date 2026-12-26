#!/usr/bin/env node
/**
 * Aggregate-only release preflight. Deliberately separate from the disposable
 * mutation/rehearsal program. Compatible with the 40-migration schema and later
 * additive native candidates. Never activates a policy or exports identities.
 *
 * Run with a dedicated SELECT-only database role. A read-only repeatable-read
 * transaction is enforced even if the role's permissions are wider. Only
 * fixed-schema aggregate projections leave the database.
 */
import { pathToFileURL } from "node:url";

const readOnlySql = `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
const statementTimeoutSql = `SET LOCAL statement_timeout = '10s'`;
const lockTimeoutSql = `SET LOCAL lock_timeout = '2s'`;

const migrationsSql = `
SELECT count(DISTINCT migration_name) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL)::int AS applied,
       count(*) FILTER (WHERE finished_at IS NULL AND rolled_back_at IS NULL)::int AS unfinished,
       count(*) FILTER (WHERE rolled_back_at IS NOT NULL)::int AS rolled_back
FROM public."_prisma_migrations"`;

const scopeCte = `
WITH scoped AS (
  SELECT c.id, c.type, c."isPublic", c."plaintextWritesClosed", c."legacyChatUploadUntil",
         (c."spaceId" IS NOT NULL OR EXISTS (SELECT 1 FROM public."project" p WHERE p."conversationId"=c.id)) AS linked,
         EXISTS (SELECT 1 FROM public."secure_conversation" s WHERE s."conversationId"=c.id) AS matrix_binding
  FROM public."conversation" c
), ordinary AS (
  SELECT * FROM scoped WHERE type IN ('dm','group') AND NOT "isPublic" AND NOT linked
), owner_shape AS (
  SELECT o.id, o.type, o."plaintextWritesClosed", o.matrix_binding,
         count(p."userId") FILTER (WHERE p.status='active') AS active_owners,
         bool_or(p.status NOT IN ('active','left','removed')) AS pending_or_unknown_status,
         bool_or(p.status='active' AND p.role NOT IN ('owner','admin','moderator','member')) AS unsupported_active_role,
         bool_or(p.status='active' AND (
            u.id IS NULL OR u."suspendedUntil" > (transaction_timestamp() AT TIME ZONE 'UTC')
            OR EXISTS (SELECT 1 FROM public."account_state" s WHERE s."userId"=p."userId" AND s."deactivatedAt" IS NOT NULL)
            OR EXISTS (SELECT 1 FROM public."account_deletion" d WHERE d."userId"=p."userId" AND d."cancelledAt" IS NULL AND d."completedAt" IS NULL)
         )) AS unavailable_active_owner
  FROM ordinary o
  LEFT JOIN public."conversation_participant" p ON p."conversationId"=o.id
  LEFT JOIN public."user" u ON u.id=p."userId"
  GROUP BY o.id,o.type,o."plaintextWritesClosed",o.matrix_binding
)`;

const baselineSql = scopeCte + `
SELECT
  (SELECT count(*)::int FROM ordinary WHERE type='dm') AS ordinary_private_dms,
  (SELECT count(*)::int FROM ordinary WHERE type='group') AS ordinary_private_groups,
  (SELECT count(*)::int FROM ordinary WHERE NOT "plaintextWritesClosed") AS ordinary_unfenced,
  (SELECT count(*)::int FROM ordinary WHERE "plaintextWritesClosed") AS ordinary_fenced,
  (SELECT count(*)::int FROM ordinary WHERE matrix_binding) AS ordinary_matrix_bindings,
  (SELECT count(*)::int FROM ordinary WHERE matrix_binding AND NOT "plaintextWritesClosed") AS unfenced_matrix_conflicts,
  (SELECT count(*)::int FROM scoped WHERE NOT "isPublic" AND linked) AS private_linked_threads,
  (SELECT count(*)::int FROM scoped WHERE NOT "isPublic" AND type='channel') AS private_channels,
  (SELECT count(*)::int FROM scoped WHERE NOT "isPublic" AND type NOT IN ('dm','group','channel')) AS private_unknown_types,
  (SELECT count(*)::int FROM scoped WHERE "isPublic") AS public_threads,
  (SELECT count(*)::int FROM public."bot_conversation") AS bot_threads,
  (SELECT count(*)::int FROM public."live_room" WHERE NOT "isPublic") AS private_live_rooms,
  (SELECT count(*)::int FROM owner_shape WHERE active_owners<2 OR (type='dm' AND active_owners<>2)) AS malformed_or_underpopulated_rosters,
  (SELECT count(*)::int FROM owner_shape WHERE type='group' AND active_owners>4) AS groups_above_base_owner_limit,
  (SELECT count(*)::int FROM owner_shape WHERE type='group' AND active_owners>8) AS groups_above_wide_owner_limit,
  (SELECT count(*)::int FROM owner_shape WHERE pending_or_unknown_status) AS pending_participant_states,
  (SELECT count(*)::int FROM owner_shape WHERE unsupported_active_role) AS unsupported_active_roles,
  (SELECT count(*)::int FROM owner_shape WHERE unavailable_active_owner) AS unavailable_active_owners,
  (SELECT count(*)::int FROM ordinary o WHERE EXISTS (
    SELECT 1 FROM public."conversation_join_request" r
    WHERE r."conversationId"=o.id AND r.status='pending' AND r."expiresAt">(transaction_timestamp() AT TIME ZONE 'UTC')
  )) AS active_join_requests,
  (SELECT count(*)::int FROM ordinary o WHERE EXISTS (
    SELECT 1 FROM public."conversation_participant" a
    JOIN public."blocked_user" b ON b."blockerId"=a."userId"
    JOIN public."conversation_participant" z ON z."conversationId"=a."conversationId" AND z."userId"=b."blockedId"
    WHERE a."conversationId"=o.id AND a.status='active' AND z.status='active'
  )) AS rosters_with_internal_block,
  (SELECT count(*)::int FROM ordinary WHERE NOT "plaintextWritesClosed"
   AND "legacyChatUploadUntil">(transaction_timestamp() AT TIME ZONE 'UTC')) AS unfenced_open_upload_leases,
  (SELECT count(*)::int FROM public."message" m JOIN ordinary o ON o.id=m."conversationId"
   WHERE NOT o."plaintextWritesClosed" AND m."deletedAt" IS NULL
   AND m."scheduledAt">(transaction_timestamp() AT TIME ZONE 'UTC')) AS unfenced_future_schedules,
  (SELECT count(*)::int FROM public."message" m JOIN ordinary o ON o.id=m."conversationId"
   WHERE NOT o."plaintextWritesClosed" AND m."deletedAt" IS NULL AND m."scheduledAt"<=(transaction_timestamp() AT TIME ZONE 'UTC')
   AND NOT EXISTS (SELECT 1 FROM public."message_meta" s WHERE s."messageId"=m.id
      AND s."conversationId"=m."conversationId" AND s."senderId"=m."senderId"
      AND s."publishedAt"<=(transaction_timestamp() AT TIME ZONE 'UTC'))) AS unfenced_due_unclaimed_schedules`;

const capabilitiesSql = `
SELECT to_regclass('public.native_mls_device') IS NOT NULL AS device,
       to_regclass('public.native_mls_dm_generation') IS NOT NULL AS v1,
       (to_regclass('public.native_mls_dm_v2_head') IS NOT NULL AND to_regclass('public.native_mls_dm_v2_generation') IS NOT NULL) AS v2,
       (to_regclass('public.native_mls_v3_head') IS NOT NULL AND to_regclass('public.native_mls_v3_generation') IS NOT NULL) AS v3,
       to_regclass('public.native_mls_cutover') IS NOT NULL AS cutover,
       (to_regclass('public.native_mls_creation_policy') IS NOT NULL AND to_regclass('public.native_mls_required') IS NOT NULL) AS birth,
       (to_regclass('public.native_mls_existing_policy') IS NOT NULL AND to_regclass('public.native_mls_existing_required') IS NOT NULL AND
        to_regclass('public.native_mls_canceled_schedule') IS NOT NULL) AS existing,
       to_regclass('public.native_mls_v3_capacity_policy') IS NOT NULL AS wide_capacity,
       to_regclass('public.native_mls_production_text_cohort') IS NOT NULL AS production_text_cohort`;

const candidateQueries = Object.freeze({
  device: scopeCte + `
SELECT
  (SELECT count(*)::int FROM public."native_mls_device" WHERE "revokedAt" IS NULL) AS not_revoked_device_rows,
  (SELECT count(*)::int FROM ordinary o WHERE EXISTS (
    SELECT 1 FROM public."conversation_participant" p WHERE p."conversationId"=o.id AND p.status='active'
    AND NOT EXISTS (SELECT 1 FROM public."native_mls_device" d WHERE d."ownerId"=p."userId" AND d."revokedAt" IS NULL)
  )) AS ordinary_rosters_missing_device_registration`,
  v1: `SELECT count(*)::int AS generation_rows FROM public."native_mls_dm_generation"`,
  v2: `SELECT count(*)::int AS head_rows FROM public."native_mls_dm_v2_head"`,
  v3: `SELECT count(*)::int AS head_rows,
    count(*) FILTER (WHERE g.state='active' AND g.epoch=1)::int AS active_head_metadata,
    count(*) FILTER (WHERE g.state='active' AND NOT c."plaintextWritesClosed")::int AS active_unfenced_head_metadata,
    count(*) FILTER (WHERE g.state='active' AND g.seq>=512)::int AS active_heads_at_original_sequence_cap,
    count(*) FILTER (WHERE h.generation>=8)::int AS heads_at_original_generation_cap,
    count(*) FILTER (WHERE g."ownerCount">4 OR g."leafCount">8)::int AS heads_above_base_capacity,
    count(*) FILTER (WHERE g."ownerCount">8 OR g."leafCount">16)::int AS heads_above_wide_capacity
   FROM public."native_mls_v3_head" h
   JOIN public."native_mls_v3_generation" g ON g."conversationId"=h."conversationId" AND g.generation=h.generation
   JOIN public."conversation" c ON c.id=h."conversationId"`,
  cutover: `SELECT count(*)::int AS selected_cutovers FROM public."native_mls_cutover"`,
  birth: `SELECT
    (SELECT count(*)::int FROM public."native_mls_creation_policy" WHERE id='private-human') AS policy_rows,
    (SELECT count(*)::int FROM public."native_mls_creation_policy" WHERE id='private-human' AND enabled) AS enabled_policy_rows,
    (SELECT count(*)::int FROM public."native_mls_required") AS required_marker_rows`,
  existing: `SELECT
    (SELECT count(*)::int FROM public."native_mls_existing_policy" WHERE id='private-human-v1' AND state='disabled') AS disabled_policy_rows,
    (SELECT count(*)::int FROM public."native_mls_existing_policy" WHERE id='private-human-v1' AND state='frozen') AS frozen_policy_rows,
    (SELECT count(*)::int FROM public."native_mls_existing_policy" WHERE id='private-human-v1' AND state='complete') AS complete_policy_rows,
    (SELECT count(*)::int FROM public."native_mls_existing_required") AS existing_marker_rows,
    (SELECT count(*)::int FROM public."native_mls_canceled_schedule") AS held_schedule_rows,
    (SELECT count(*)::int FROM public."native_mls_existing_required" WHERE "legacyUploadDrainUntil">(transaction_timestamp() AT TIME ZONE 'UTC')) AS outstanding_upload_drains`,
  wide_capacity: `SELECT count(*) FILTER (WHERE enabled)::int AS enabled_policy_rows FROM public."native_mls_v3_capacity_policy"`,
  production_text_cohort: `SELECT count(*)::int AS cohort_rows, count(*) FILTER (WHERE active)::int AS active_cohort_rows FROM public."native_mls_production_text_cohort"`,
});

async function oneRow(query, sql, kind) {
  const rows = await query(sql);
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || Object.keys(rows[0]).length === 0) {
    throw Error("UNEXPECTED_AGGREGATE_RESULT");
  }
  const result = {};
  for (const [key, value] of Object.entries(rows[0])) {
    if (kind === "boolean" ? typeof value !== "boolean" : !Number.isSafeInteger(value) || value < 0) {
      throw Error("UNEXPECTED_AGGREGATE_VALUE");
    }
    result[key] = value;
  }
  return result;
}

/** All queries must run in the same explicitly read-only, repeatable-read
 * transaction. The supplied adapter executes only constant SQL, never CLI- or
 * connection-string-derived identifiers. Missing optional schema = null,
 * not zero (unknown is distinct from an installed feature with no records). */
export async function inspectNativeMlsRelease(tx) {
  await tx.execute(readOnlySql);
  await tx.execute(statementTimeoutSql);
  await tx.execute(lockTimeoutSql);
  const migrations = await oneRow(tx.query, migrationsSql, "count");
  const baseline = await oneRow(tx.query, baselineSql, "count");
  const capabilities = await oneRow(tx.query, capabilitiesSql, "boolean");
  const candidate = {};
  for (const [name, sql] of Object.entries(candidateQueries)) {
    if (typeof capabilities[name] !== "boolean") throw Error("UNEXPECTED_SCHEMA_CAPABILITIES");
    candidate[name] = capabilities[name] ? await oneRow(tx.query, sql, "count") : null;
  }
  return { schema_version: 1, migrations, baseline, candidate };
}

async function main() {
  if (process.argv.length !== 2 || process.env.RUN_NATIVE_MLS_RELEASE_PREFLIGHT !== "1") {
    console.error("Explicit read-only preflight required; no arguments or apply mode supported.");
    process.exitCode = 2;
    return;
  }
  let db;
  try {
    const target = new URL(process.env.DATABASE_URL ?? "");
    if (!["postgresql:", "postgres:"].includes(target.protocol) || !target.hostname || !target.pathname || !target.username) throw Error("INVALID_DATABASE_URL");
    if (!["localhost", "127.0.0.1", "[::1]"].includes(target.hostname) &&
        !["require", "verify-ca", "verify-full"].includes(target.searchParams.get("sslmode") ?? "")) throw Error("TLS_REQUIRED");
    // Use the application's existing adapter; no new runtime dependency.
    const { createPrismaClient } = await import("../packages/db/src/index.ts");
    db = createPrismaClient({ DATABASE_URL: target.href });
    const output = await db.$transaction(async tx => inspectNativeMlsRelease({
      execute: sql => tx.$executeRawUnsafe(sql),
      query: sql => tx.$queryRawUnsafe(sql),
    }), { timeout: 45_000, maxWait: 5_000 });
    console.log(JSON.stringify(output));
  } catch {
    // No URI, driver message, SQL parameters, stack or partial report.
    console.error("Read-only native release preflight failed. Check approved SELECT-only credentials, schema and connectivity.");
    process.exitCode = 1;
  } finally {
    if (db) {
      try { await db.$disconnect(); } catch { process.exitCode = 1; }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
