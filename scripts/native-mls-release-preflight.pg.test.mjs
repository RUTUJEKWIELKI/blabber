/** Explicit local integration test of the production-schema-compatible
 * aggregate SQL. Starts its own fresh PostgreSQL cluster; never uses
 * DATABASE_URL. Dependencies are the same installed postgres.js and
 * PostgreSQL 16 binaries as the existing browser fixture. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspectNativeMlsRelease } from "./native-mls-release-preflight.mjs";

const enabled = process.env.RUN_NATIVE_MLS_PREFLIGHT_PG === "1";
const root = fileURLToPath(new URL("../", import.meta.url));

test("CLI cannot activate policy or accidentally run a default command", () => {
  for (const [run, args] of [[undefined, []], ["1", ["--apply"]]]) {
    const env = { PATH: process.env.PATH, ...(run ? { RUN_NATIVE_MLS_RELEASE_PREFLIGHT: run } : {}) };
    const res = spawnSync(process.execPath, [join(root, "scripts/native-mls-release-preflight.mjs"), ...args], { encoding: "utf8", env });
    assert.equal(res.status, 2);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /Explicit read-only preflight required/);
  }
});

test("aggregate preflight on first forty actual migrations and additive candidate (disposable PG only)", { skip: !enabled, timeout: 120_000 }, async () => {
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  const bin = process.env.NATIVE_MLS_PG_BIN_DIR;
  const driver = process.env.NATIVE_MLS_POSTGRES_MODULE;
  assert.ok(bin?.startsWith("/") && driver?.startsWith("/"));
  const { default: postgres } = await import(pathToFileURL(driver).href);
  const listener = createServer();
  const port = await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => resolve(listener.address().port));
  });
  await new Promise((resolve, reject) => listener.close(e => e ? reject(e) : resolve()));
  const tmp = await mkdtemp("/tmp/incommon-native-preflight.");
  const pg = join(tmp, "pg");
  const pass = randomBytes(24).toString("hex");
  const pgExec = (name, args) => execFileSync(join(bin, name), args, {
    cwd: tmp, stdio: "pipe",
    env: { PATH: process.env.PATH, HOME: tmp, LANG: "C", LD_LIBRARY_PATH: process.env.NATIVE_MLS_PG_LIB_DIR ?? "" },
  });
  let started = false, db;
  try {
    await writeFile(join(tmp, "password"), pass + "\n", { mode: 0o600 });
    pgExec("initdb", ["-D", pg, "--username=blabber", "--auth=scram-sha-256", "--no-locale", "--encoding=UTF8", "--pwfile=" + join(tmp, "password")]);
    try { pgExec("pg_ctl", ["-D", pg, "-l", join(tmp, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port} -c unix_socket_directories=''`, "-w", "start"]); }
    catch (error) { throw new Error("Disposable PostgreSQL startup failed: " + await readFile(join(tmp,"postgres.log"),"utf8"), { cause: error }); }
    started = true;
    db = postgres({ host: "127.0.0.1", port, database: "postgres", user: "blabber", password: pass, max: 1, prepare: false, onnotice: () => {} });
    await db.unsafe("CREATE DATABASE blabber_test");
    await db.end({timeout:2});
    db = postgres({ host: "127.0.0.1", port, database: "blabber_test", user: "blabber", password: pass, max: 1, prepare: false, onnotice: () => {} });
    await db.unsafe("SET timezone TO 'UTC'");
    await db.unsafe(`CREATE TABLE public."_prisma_migrations" (migration_name text NOT NULL, finished_at timestamptz, rolled_back_at timestamptz)`);
    const migrationRoot = join(root, "packages/db/prisma/migrations");
    const dirs = (await readdir(migrationRoot, { withFileTypes: true })).filter(x => x.isDirectory()).map(x => x.name).sort();
    assert.equal(dirs[39], "20261224150000_secure_conversation_generations");
    async function apply(names) {
      for (const name of names) {
        await db.unsafe(await readFile(join(migrationRoot, name, "migration.sql"), "utf8")).simple();
        await db`INSERT INTO public."_prisma_migrations" VALUES (${name}, now(), null)`;
      }
    }
    await apply(dirs.slice(0, 40));
    // Distinctly synthetic identifiers and content: a leaked identifier or
    // payload is visible in the test result rather than confused with counts.
    for (let i=0; i<10; i++) {
      const account = "private-fixture-user-" + i;
      await db`INSERT INTO public."user" (id,name,email,"updatedAt","suspendedUntil") VALUES
      (${account}, ${"Fixture " + i}, ${account + "@example.test"}, now(), ${i===8 ? new Date(Date.now()+3600_000) : null})`;
    }
    await db.unsafe(`INSERT INTO public."space" (id,name,"ownerId") VALUES ('private-fixture-space','Fixture Space','private-fixture-user-0')`);
    for (const [scope, type, isPublic, space, participants] of [
      ["normal-dm","dm",false,null,[0,1]],
      ["pending-dm","dm",false,null,[0,2]],
      ["wide-group","group",false,null,[0,1,2,3,4]],
      ["oversized-group","group",false,null,[0,1,2,3,4,5,6,7,8]],
      ["linked","group",false,"private-fixture-space",[0,1]],
      ["private-channel","channel",false,null,[0]],
      ["public-channel","channel",true,null,[0]],
    ]) {
      const id = "private-fixture-" + scope;
      await db`INSERT INTO public."conversation" (id,type,"isPublic","spaceId","createdById","updatedAt")
      VALUES (${id},${type},${isPublic},${space},'private-fixture-user-0',now())`;
      for (const n of participants) {
        await db`INSERT INTO public."conversation_participant" ("conversationId","userId",role,status)
        VALUES (${id},${"private-fixture-user-" + n},${n===7 ? "subscriber" : n===0 ? "owner" : "member"},${scope==="pending-dm"&&n===2 ? "request" : "active"})`;
      }
    }
    await db.unsafe(`INSERT INTO public."blocked_user" ("blockerId","blockedId") VALUES ('private-fixture-user-3','private-fixture-user-4')`);
    await db.unsafe(`UPDATE public."conversation" SET "legacyChatUploadUntil"=now()+interval '10 minutes' WHERE id='private-fixture-normal-dm'`);
    for (const [kind, when] of [["future", 3600], ["due-unclaimed", -3600], ["due-published", -3600]]) {
      const id = "private-fixture-msg-" + kind;
      await db`INSERT INTO public."message" (id,"conversationId","senderId",content,"scheduledAt")
         VALUES (${id},'private-fixture-normal-dm','private-fixture-user-0','PRIVATE_FIXTURE_SECRET',now()+${when}*interval '1 second')`;
      if (kind==="due-published") await db`INSERT INTO public."message_meta"
        ("messageId","conversationId","senderId","publishedAt","updatedAt")
        VALUES (${id},'private-fixture-normal-dm','private-fixture-user-0',now(),now())`;
    }
    // Read-only is enforced regardless of the connection's elevated fixture
    // privileges. An attempted write inside the preflight transaction fails.
    await assert.rejects(db.begin(tx=>inspectNativeMlsRelease({
      execute: sql=>tx.unsafe(sql),
      query: async () => tx.unsafe(`DELETE FROM public."conversation" WHERE id='private-fixture-normal-dm'`),
    })), { code: "25006" });
    async function snapshot() {
      return db.begin(tx=>inspectNativeMlsRelease({
        execute: sql=>tx.unsafe(sql),
        query: async sql=>{
          const [flag] = await tx.unsafe("SHOW transaction_read_only");
          assert.equal(flag.transaction_read_only, "on");
          const [isolation] = await tx.unsafe("SHOW transaction_isolation");
          assert.equal(isolation.transaction_isolation, "repeatable read");
          return tx.unsafe(sql);
        },
      }));
    }
    function actualCli(expected) {
      if (process.env.RUN_NATIVE_MLS_PREFLIGHT_CLI !== "1") return;
      const result=spawnSync(process.execPath,[
        "--import","tsx","--import","../../packages/db/test/local-postgres.mjs",
        "../../scripts/native-mls-release-preflight.mjs",
      ],{
        cwd:join(root,"apps/server"),encoding:"utf8",timeout:50_000,
        env:{PATH:process.env.PATH,NODE_ENV:"test",CI:"true",
          RUN_NATIVE_MLS_RELEASE_PREFLIGHT:"1",
          DATABASE_URL:`postgresql://blabber:${pass}@127.0.0.1:${port}/blabber_test?schema=public`,
          VARLOCK_TELEMETRY_DISABLED:"1",DO_NOT_TRACK:"1",CHECKPOINT_DISABLE:"1",
        },
      });
      assert.equal(result.status,0,"Actual Prisma CLI failed");
      assert.deepEqual(JSON.parse(result.stdout),expected);
      assert.equal(result.stderr,"");
    }
    const before = await snapshot();
    assert.equal(before.migrations.applied, 40);
    assert.equal(before.migrations.unfinished, 0);
    assert.equal(before.baseline.ordinary_private_dms, 2);
    assert.equal(before.baseline.ordinary_private_groups, 2);
    assert.equal(before.baseline.groups_above_base_owner_limit, 2);
    assert.equal(before.baseline.groups_above_wide_owner_limit, 1);
    assert.equal(before.baseline.malformed_or_underpopulated_rosters, 1);
    assert.equal(before.baseline.pending_participant_states, 1);
    assert.equal(before.baseline.unsupported_active_roles, 1);
    assert.equal(before.baseline.unavailable_active_owners, 1);
    assert.equal(before.baseline.rosters_with_internal_block, 2);
    assert.equal(before.baseline.private_linked_threads, 1);
    assert.equal(before.baseline.private_channels, 1);
    assert.equal(before.baseline.public_threads, 1);
    assert.equal(before.baseline.unfenced_open_upload_leases, 1);
    assert.equal(before.baseline.unfenced_future_schedules, 1);
    assert.equal(before.baseline.unfenced_due_unclaimed_schedules, 1);
    assert.ok(Object.values(before.candidate).every(x=>x===null));
    assert.deepEqual(await snapshot(), before);
    assert.doesNotMatch(JSON.stringify(before), /private-fixture|PRIVATE_FIXTURE_SECRET|@example\.test/);
    actualCli(before);
    await apply(dirs.slice(40));
    const after = await snapshot();
    assert.equal(after.migrations.applied, dirs.length);
    assert.deepEqual(after.baseline, before.baseline);
    assert.equal(after.candidate.device.ordinary_rosters_missing_device_registration, 4);
    assert.equal(after.candidate.v3.head_rows, 0);
    assert.equal(after.candidate.birth.enabled_policy_rows, 0);
    assert.equal(after.candidate.existing.disabled_policy_rows, 1);
    assert.equal(after.candidate.existing.held_schedule_rows, 0);
    if (after.candidate.wide_capacity) assert.equal(after.candidate.wide_capacity.enabled_policy_rows, 0);
    assert.deepEqual(after.candidate.production_text_cohort, { cohort_rows: 0, active_cohort_rows: 0 });
    assert.deepEqual(await snapshot(), after);
    actualCli(after);
    assert.doesNotMatch(JSON.stringify(after), /private-fixture|PRIVATE_FIXTURE_SECRET|@example\.test/);
  } finally {
    if (db) await db.end({ timeout: 2 });
    if (started) pgExec("pg_ctl", ["-D", pg, "-m", "fast", "-w", "stop"]);
    await rm(tmp, { recursive: true, force: true });
  }
});
