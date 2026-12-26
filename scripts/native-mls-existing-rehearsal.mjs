#!/usr/bin/env node
/** Disposable native existing-policy rehearsal only. Never run on production.
 * Example from apps/server (using a previously migrated local fixture):
 * RUN_NATIVE_MLS_EXISTING_REHEARSAL=1 node --import tsx \
 *   --import ../../packages/db/test/local-postgres.mjs \
 *   ../../scripts/native-mls-existing-rehearsal.mjs --count
 * Use --apply only on the explicit disposable fixture after enabling its birth
 * policy. No ordinary messages, sender IDs, keys or object URLs are exported.
 */
import assert from "node:assert/strict";

const mode = process.argv[2] ?? "--count";
if (!["--count", "--apply"].includes(mode) || process.argv.length > 3) {
  console.error("Select exactly --count or --apply on the disposable fixture.");
  process.exit(2);
}
let target;
try {
  target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.RUN_NATIVE_MLS_EXISTING_REHEARSAL, "1");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.pathname, "/blabber_test");
  assert.equal(target.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  if (mode === "--apply") assert.equal(process.env.E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT, "true");
} catch {
  console.error("Expected the explicitly authorized loopback CI database and local fixture transport.");
  process.exit(2);
}
const { createPrismaClient } = await import("../packages/db/src/index.ts");
const db = createPrismaClient({ DATABASE_URL: target.href });
const BATCH = 25, MAX_PASSES = 3, MAX_BATCHES = 100;
const tally = { converted: 0, already: 0, skipped: 0, blocked: 0 };
async function snapshot() {
  const [policy] = await db.$queryRaw`SELECT state FROM "native_mls_existing_policy" WHERE id='private-human-v1'`;
  const [birth] = await db.$queryRaw`SELECT enabled FROM "native_mls_creation_policy" WHERE id='private-human'`;
  const [counts] = await db.$queryRaw`SELECT
    (SELECT count(*)::int FROM "conversation" c WHERE incommon_native_existing_eligible(c.id)) AS remaining,
    (SELECT count(*)::int FROM "native_mls_existing_required") AS converted,
    (SELECT count(*)::int FROM "native_mls_canceled_schedule") AS held,
    (SELECT count(*)::int FROM "conversation" c WHERE incommon_native_existing_eligible(c.id)
      AND c."legacyChatUploadUntil">(clock_timestamp() AT TIME ZONE 'UTC')) AS "openLegacyUploadLeases",
    (SELECT count(*)::int FROM "conversation" c WHERE incommon_native_existing_eligible(c.id)
      AND (SELECT count(*) FROM "conversation_participant" p WHERE p."conversationId"=c.id AND p.status='active')>4) AS "oversizedGroups"`;
  assert.ok(policy && birth && counts);
  return { policy: policy.state, birthPolicyEnabled: birth.enabled, ...counts };
}
try {
  const before = await snapshot();
  console.log(JSON.stringify({ mode, before }));
  if (mode === "--apply") {
    assert.equal(before.birthPolicyEnabled, true, "Enable the disposable birth policy explicitly first");
    if (before.policy === "disabled") {
      await db.$executeRaw`UPDATE "native_mls_existing_policy" SET state='frozen' WHERE id='private-human-v1' AND state='disabled'`;
    }
    let batches = 0;
    for (let pass = 0; pass < MAX_PASSES && batches < MAX_BATCHES; pass++) {
      let after = "", convertedThisPass = 0;
      for (; batches < MAX_BATCHES; batches++) {
        const rows = await db.$queryRaw`SELECT c.id FROM "conversation" c WHERE c.id COLLATE "C">${after}
          AND incommon_native_existing_eligible(c.id) ORDER BY c.id COLLATE "C" LIMIT ${BATCH}`;
        if (!rows.length) break;
        for (const { id } of rows) {
          const [result] = await db.$queryRaw`SELECT incommon_convert_native_existing_required(${id}) AS status`;
          assert.ok(result && Object.hasOwn(tally, result.status), "Unexpected conversion status");
          tally[result.status]++;
          if (result.status === "converted") convertedThisPass++;
        }
        after = rows.at(-1).id;
      }
      if (!convertedThisPass) break;
    }
    const after = await snapshot();
    if (after.remaining === 0 && after.policy === "frozen") {
      // The database independently verifies no eligible ordinary row remains.
      await db.$executeRaw`UPDATE "native_mls_existing_policy" SET state='complete' WHERE id='private-human-v1' AND state='frozen'`;
    }
    const final = await snapshot();
    console.log(JSON.stringify({ batches, tally, final }));
    if (final.remaining !== 0) {
      console.error("Bounded rehearsal has incomplete conversions; the effective ordinary write freeze remains in place.");
      process.exitCode = 3;
    }
  }
} catch {
  // Avoid raw Prisma messages/stack; they may contain scoped database values.
  console.error("Native existing-policy rehearsal failed closed. Inspect authorized disposable-fixture diagnostics.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
