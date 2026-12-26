/** Disposable, loopback-only PG acceptance for the additive production
 * DM lifecycle. Does not read DATABASE_URL or connect to live services. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const enabled = process.env.RUN_NATIVE_MLS_PRODUCTION_LIFECYCLE_PG === "1";
const root = fileURLToPath(new URL("../", import.meta.url));

test("multiple independent DM consents, stop-new policy, and irreversible lost-member retirement", { skip: !enabled, timeout: 120_000 }, async () => {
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
  const tmp = await mkdtemp("/tmp/incommon-production-lifecycle.");
  const pg = join(tmp, "pg");
  const pass = randomBytes(24).toString("hex");
  const pgExec = (name, args) => execFileSync(join(bin, name), args, {
    cwd: tmp, stdio: "pipe",
    env: { PATH: process.env.PATH, HOME: tmp, LANG: "C", LD_LIBRARY_PATH: process.env.NATIVE_MLS_PG_LIB_DIR ?? "" },
  });
  let started = false, db, migrationDb;
  try {
    await writeFile(join(tmp, "password"), pass + "\n", { mode: 0o600 });
    pgExec("initdb", ["-D", pg, "--username=blabber", "--auth=scram-sha-256", "--no-locale", "--encoding=UTF8", "--pwfile=" + join(tmp, "password")]);
    try { pgExec("pg_ctl", ["-D", pg, "-l", join(tmp, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port} -c unix_socket_directories=''`, "-w", "start"]); }
    catch (error) { throw new Error("Disposable PostgreSQL startup failed: " + await readFile(join(tmp, "postgres.log"), "utf8"), { cause: error }); }
    started = true;
    const connection = { host: "127.0.0.1", port, database: "postgres", user: "blabber", password: pass, prepare: false, onnotice: () => {} };
    db = postgres({ ...connection, max: 4 });
    migrationDb = postgres({ ...connection, max: 1 });
    const migrationRoot = join(root, "packages/db/prisma/migrations");
    const dirs = (await readdir(migrationRoot, { withFileTypes: true })).filter(x => x.isDirectory()).map(x => x.name).sort();
    const migration = "20261226010000_native_mls_production_dm_lifecycle";
    const index = dirs.indexOf(migration);
    assert.ok(index > 0);
    async function apply(names) {
      for (const name of names) await migrationDb.unsafe(await readFile(join(migrationRoot, name, "migration.sql"), "utf8")).simple();
    }
    await apply(dirs.slice(0, index));

    const users = ["alice", "bob", "charlie", "outsider"];
    for (const id of users) {
      await db`INSERT INTO public."user" (id,name,email,"updatedAt") VALUES (${id},${id},${id + "@example.test"},now())`;
      await db`INSERT INTO public."session" (id,"userId",token,"expiresAt","createdAt","updatedAt")
        VALUES (${id+"-session"},${id},${"test-"+id},(now() AT TIME ZONE 'UTC')+interval '1 hour',now() AT TIME ZONE 'UTC',now() AT TIME ZONE 'UTC')`;
    }
    for (const [cid,type,owners] of [
      ["first","dm",["alice","bob"]],
      ["second","dm",["alice","charlie"]],
      ["old-pilot","dm",["bob","charlie"]],
      ["pending","dm",["bob","outsider"]],
      ["group","group",["alice","bob"]],
    ]) {
      await db`INSERT INTO public."conversation" (id,type,"createdById","updatedAt") VALUES (${cid},${type},${owners[0]},now())`;
      for (const owner of owners) await db`INSERT INTO public."conversation_participant" ("conversationId","userId") VALUES (${cid},${owner})`;
    }
    await db`INSERT INTO public."native_mls_production_text_cohort"
      (id,"conversationId","firstOwnerId","secondOwnerId","firstOwnerApprovedAt","secondOwnerApprovedAt","operatorApprovedAt",active)
      VALUES ('private-dm-v1','old-pilot','bob','charlie',now() AT TIME ZONE 'UTC'-interval '2 minutes',now() AT TIME ZONE 'UTC'-interval '1 minute',now() AT TIME ZONE 'UTC'-interval '1 second',true)`;
    await db`INSERT INTO public."message" (id,"conversationId","senderId",content) VALUES ('before','first','alice','synthetic ordinary post')`;
    await apply(dirs.slice(index, index+1));

    const room = async (cid, owner, sid=owner+"-session", sql=db) =>
      (await sql`SELECT * FROM public.incommon_native_production_dm_status(${cid},${owner},${sid})`)[0];
    const account = async (owner, sid=owner+"-session", sql=db) =>
      (await sql`SELECT * FROM public.incommon_native_production_account_status(${owner},${sid})`)[0];
    const opt = async (owner, sid=owner+"-session") =>
      (await db`SELECT public.incommon_native_production_record_account_consent(${owner},${sid}) AS ok`)[0].ok;
    const unopt = async (owner, sid=owner+"-session") =>
      (await db`SELECT public.incommon_native_production_withdraw_account_consent(${owner},${sid}) AS ok`)[0].ok;
    const approve = async (cid, owner, sid=owner+"-session") =>
      (await db`SELECT public.incommon_native_production_record_dm_consent(${cid},${owner},${sid}) AS ok`)[0].ok;
    const reject = async (cid, owner, sid=owner+"-session") =>
      (await db`SELECT public.incommon_native_production_withdraw_dm_consent(${cid},${owner},${sid}) AS ok`)[0].ok;
    const stop = async (accept) =>
      db`UPDATE public."native_mls_production_enrollment_policy" SET "acceptingNew"=${accept} WHERE id='ordinary-dm-v1'`;
    const device = async (owner, sid=owner+"-session") =>
      (await db`SELECT public.incommon_native_production_device_allowed(${owner},${sid}) AS ok`)[0].ok;

    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_dm_consent"`)[0].n,0);
    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_account_consent"`)[0].n,0);
    assert.deepEqual(await account("alice"), {eligible:true,account_approved:false,accepting_new:false,can_device:false});
    assert.equal((await room("first","alice")).eligible,true);
    assert.equal((await room("first","alice")).can_start,false);
    assert.equal(await opt("alice"),false);
    await assert.rejects(db`DELETE FROM public."native_mls_production_enrollment_policy"`,{code:"23514"});
    await assert.rejects(db`TRUNCATE public."native_mls_production_enrollment_policy"`,{code:"23514"});
    assert.equal(await approve("first","alice"),false);
    assert.equal((await room("group","alice")).eligible,false);
    assert.equal((await room("old-pilot","bob")).eligible,false); // prior singleton not migrated
    assert.equal((await room("first","charlie")).eligible,false);
    assert.equal((await room("first","alice","bob-session")).eligible,false);
    await stop(true); // disposable fixture only
    assert.equal(await opt("alice","bob-session"),false);
    assert.equal(await opt("alice"),true);
    assert.equal(await device("alice"),true);
    assert.equal(await device("bob"),false);
    assert.equal(await approve("first","alice"),true);
    let s = await room("first","alice");
    assert.equal(s.room_approved,true);
    assert.equal(s.peer_approved,false);
    assert.equal(s.enrolled,false);
    assert.equal(s.can_cutover,false);
    assert.equal(await approve("first","bob"),false); // separate account opt-in required
    assert.equal(await opt("bob"),true);
    assert.equal(await approve("first","bob"),true);
    s=await room("first","alice");
    assert.equal(s.enrolled,true);
    assert.equal(s.mode,"ready");
    assert.equal(s.can_cutover,true);
    assert.equal(s.converted,false);
    assert.equal((await room("second","alice")).room_approved,false);
    assert.equal(await opt("charlie"),true);
    assert.equal(await approve("second","alice"),true);
    assert.equal(await approve("second","charlie"),true);
    assert.equal((await room("second","charlie")).mode,"ready");
    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_dm_consent" WHERE "enrolledAt" IS NOT NULL`)[0].n,2);

    // Independent STOP blocks any new irreversible cutover, even for mutual
    // consent already recorded. Neither old data nor the thread is modified.
    await db.begin(async tx => {
      assert.equal((await room("first","alice","alice-session",tx)).can_cutover,true);
      await assert.rejects(db.begin(async second => {
        await second`SET LOCAL lock_timeout='100ms'`;
        await second`UPDATE public."native_mls_production_enrollment_policy" SET "acceptingNew"=false`;
      }),{code:"55P03"});
    });
    await stop(false);
    for(const cid of ["first","second"]) {
      const paused=await room(cid,"alice");
      assert.equal(paused.enrolled,true);
      assert.equal(paused.mode,"paused");
      assert.equal(paused.can_start,false);
      assert.equal(paused.can_cutover,false);
      assert.equal(paused.can_read,false); // no actual V3 material created in this fixture
    }
    assert.equal(await device("alice"),false);
    assert.equal(await opt("outsider"),false);
    assert.equal(await approve("pending","bob"),false);
    await db`INSERT INTO public."message" (id,"conversationId","senderId",content) VALUES ('after-stop','first','alice','still ordinary')`;
    assert.equal((await db`SELECT count(*)::int AS n FROM public."message" WHERE "conversationId"='first'`)[0].n,2);
    assert.equal((await db`SELECT count(*)::int AS n FROM public."conversation" WHERE "plaintextWritesClosed"`)[0].n,0);
    await stop(true);

    // Account withdrawal irreversibly invalidates each pending room approval
    // bound to its old account epoch, even after an explicit account re-opt-in.
    const prior=(await db`SELECT "consentEpoch" FROM public."native_mls_production_account_consent" WHERE "ownerId"='alice'`)[0].consentEpoch;
    assert.equal(await unopt("alice"),true);
    assert.equal((await room("first","bob")).mode,"retired");
    assert.equal((await room("second","charlie")).mode,"retired");
    assert.equal((await room("first","bob")).peer_approved,false);
    assert.equal(await opt("alice"),true);
    assert.equal((await account("alice")).account_approved,true);
    assert.equal((await db`SELECT "consentEpoch" FROM public."native_mls_production_account_consent" WHERE "ownerId"='alice'`)[0].consentEpoch,prior+1);
    assert.equal((await room("first","bob")).mode,"retired");
    assert.equal((await room("second","charlie")).can_cutover,false);
    assert.equal(await approve("first","alice"),false);
    assert.equal(await approve("second","charlie"),false);
    await assert.rejects(db`UPDATE public."native_mls_production_account_consent" SET "consentEpoch"=${prior} WHERE "ownerId"='alice'`,{code:"23514"});
    await assert.rejects(db`DELETE FROM public."native_mls_production_account_consent" WHERE "ownerId"='alice'`,{code:"23514"});
    await assert.rejects(db`TRUNCATE public."native_mls_production_account_consent"`,{code:"23514"});
    // An independent unrelated room remains able to use explicit consent.
    assert.equal(await opt("outsider"),true);
    assert.equal(await approve("pending","bob"),true);
    assert.equal(await approve("pending","outsider"),true);
    assert.equal((await room("pending","bob")).mode,"ready");
    assert.equal(await reject("pending","outsider"),true);
    assert.equal((await room("pending","bob")).mode,"retired");
    assert.equal(await approve("pending","outsider"),false);

    // Leaving and rejoining cannot revive consent. Both room owners denied,
    // unrelated ordinary delivery remains unaffected.
    await db`UPDATE public."conversation_participant" SET status='left' WHERE "conversationId"='second' AND "userId"='charlie'`;
    await db`UPDATE public."conversation_participant" SET status='active' WHERE "conversationId"='second' AND "userId"='charlie'`;
    assert.equal((await room("second","alice")).eligible,false);
    assert.equal((await room("second","charlie")).can_read,false);
    assert.equal(await approve("second","alice"),false);
    assert.equal((await db`SELECT "retiredAt" IS NOT NULL AS retired FROM public."native_mls_production_dm_consent" WHERE "conversationId"='second'`)[0].retired,true);
    await assert.rejects(db`UPDATE public."native_mls_production_dm_consent" SET "retiredAt"=NULL WHERE "conversationId"='second'`,{code:"23514"});
    await assert.rejects(db`DELETE FROM public."native_mls_production_dm_consent" WHERE "conversationId"='second'`,{code:"23514"});
    await assert.rejects(db`TRUNCATE public."native_mls_production_dm_consent"`,{code:"23514"});

    // Account deletion still performs ordinary cascades through consent.
    await db`DELETE FROM public."user" WHERE id='charlie'`;
    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_account_consent" WHERE "ownerId"='charlie'`)[0].n,0);
    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_dm_consent" WHERE "conversationId"='second'`)[0].n,0);
    assert.equal((await db`SELECT enabled FROM public."native_mls_creation_policy"`)[0].enabled,false);
    assert.equal((await db`SELECT state FROM public."native_mls_existing_policy"`)[0].state,"disabled");
    assert.equal((await db`SELECT enabled FROM public."native_mls_v3_capacity_policy"`)[0].enabled,false);
  } finally {
    try { if (migrationDb) await migrationDb.end({ timeout: 2 }); if (db) await db.end({ timeout: 2 }); }
    finally {
      if (started) pgExec("pg_ctl", ["-D", pg, "-m", "fast", "-w", "stop"]);
      await rm(tmp, { recursive: true, force: true });
    }
  }
});
