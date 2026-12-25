/** Disposable, loopback-only PG acceptance for the additive production
 * pilot selector. Does not read DATABASE_URL or connect to live services. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const enabled = process.env.RUN_NATIVE_MLS_PRODUCTION_COHORT_PG === "1";
const root = fileURLToPath(new URL("../", import.meta.url));

test("an empty-by-default exact approved DM cohort never changes global policy or ordinary transport", { skip: !enabled, timeout: 120_000 }, async () => {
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
  const tmp = await mkdtemp("/tmp/incommon-production-cohort.");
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
    const migration = "20261226000000_native_mls_production_text_cohort";
    const index = dirs.indexOf(migration);
    assert.ok(index > 0);
    async function apply(names) {
      for (const name of names) await migrationDb.unsafe(await readFile(join(migrationRoot, name, "migration.sql"), "utf8")).simple();
    }
    await apply(dirs.slice(0, index));

    // Existing ordinary DMs and unrelated group precede the added migration.
    for (const id of ["alice", "bob", "outsider", "peer"]) {
      await db`INSERT INTO public."user" (id,name,email,"updatedAt") VALUES (${id},${id},${id + "@example.test"},now())`;
    }
    for (const [cid, type, owners] of [
      ["chosen", "dm", ["alice","bob"]],
      ["other", "dm", ["alice","outsider"]],
      ["group", "group", ["alice","bob"]],
    ]) {
      await db`INSERT INTO public."conversation" (id,type,"createdById","updatedAt") VALUES (${cid},${type},'alice',now())`;
      for (const id of owners) await db`INSERT INTO public."conversation_participant" ("conversationId","userId") VALUES (${cid},${id})`;
    }
    const addMessage = (id, cid) => db`INSERT INTO public."message" (id,"conversationId","senderId",content) VALUES (${id},${cid},'alice','synthetic fixture only')`;
    await addMessage("pre-existing","chosen");
    await apply(dirs.slice(index, index + 1));
    const permitted = async (cid = "chosen", owner = "alice", sql = db) =>
      (await sql`SELECT public.incommon_native_production_text_allowed(${cid},${owner}) AS allowed`)[0].allowed;
    const insert = (cid, first, second, active = true, future = false) => db`INSERT INTO public."native_mls_production_text_cohort"
      (id,"conversationId","firstOwnerId","secondOwnerId","firstOwnerApprovedAt","secondOwnerApprovedAt","operatorApprovedAt",active)
      VALUES ('private-dm-v1',${cid},${first},${second},(now() AT TIME ZONE 'UTC')-interval '2 minutes',(now() AT TIME ZONE 'UTC')-interval '1 minute',(now() AT TIME ZONE 'UTC')+${future ? 1 : -1}*interval '1 second',${active})`;
    const assertGlobalOff = async () => {
      assert.deepEqual([...(await db`SELECT enabled FROM public."native_mls_creation_policy"`)], [{ enabled: false }]);
      assert.deepEqual([...(await db`SELECT state FROM public."native_mls_existing_policy"`)], [{ state: "disabled" }]);
      assert.deepEqual([...(await db`SELECT enabled FROM public."native_mls_v3_capacity_policy"`)], [{ enabled: false }]);
      assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_preview_isolation"`)[0].n, 0);
      assert.equal((await db`SELECT count(*)::int AS n FROM public."conversation" WHERE "plaintextWritesClosed"`)[0].n, 0);
    };
    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_text_cohort"`)[0].n, 0);
    await assertGlobalOff();
    assert.equal(await permitted(), false);
    await assert.rejects(insert("group","alice","bob"), { code: "23514" });
    await assert.rejects(insert("chosen","alice","outsider"), { code: "23514" });
    await assert.rejects(insert("chosen","alice","alice"), { code: "23514" });
    await assert.rejects(insert("chosen","alice","bob",true,true), { code: "23514" });
    await insert("chosen","alice","bob",false);
    assert.equal(await permitted(), false);
    await assert.rejects(db`UPDATE public."native_mls_production_text_cohort" SET active=true`, { code: "23514" });
    await db`DELETE FROM public."native_mls_production_text_cohort"`;
    await insert("chosen","alice","bob");
    assert.equal(await permitted(), true);
    assert.equal(await permitted("chosen","bob"), true);
    assert.equal(await permitted("chosen","outsider"), false);
    assert.equal(await permitted("other","alice"), false);
    assert.equal(await permitted("group","alice"), false);
    // A copied isolated-preview runtime role is never production admission.
    // This local synthetic role deliberately receives no data privileges.
    await db`CREATE ROLE incommon_e2ee_preview_production_test NOLOGIN`;
    await db.begin(async tx => {
      await tx`SET LOCAL ROLE incommon_e2ee_preview_production_test`;
      assert.equal(await permitted("chosen","alice",tx), false);
    });
    await db`DROP ROLE incommon_e2ee_preview_production_test`;
    await assert.rejects(insert("other","alice","outsider"), { code: "23505" });
    await assert.rejects(db`UPDATE public."native_mls_production_text_cohort" SET "firstOwnerApprovedAt"=now()-interval '3 minutes'`, { code: "23514" });

    // Live membership and account authorization must be re-proven, not
    // inferred from an old approval. Changes don't grant a third member.
    await db`INSERT INTO public."conversation_participant" ("conversationId","userId") VALUES ('chosen','outsider')`;
    assert.equal(await permitted(), false);
    await db`DELETE FROM public."conversation_participant" WHERE "conversationId"='chosen' AND "userId"='outsider'`;
    await db`UPDATE public."conversation_participant" SET status='request' WHERE "conversationId"='chosen' AND "userId"='bob'`;
    assert.equal(await permitted(), false);
    await db`UPDATE public."conversation_participant" SET status='active' WHERE "conversationId"='chosen' AND "userId"='bob'`;
    await db`INSERT INTO public."blocked_user" ("blockerId","blockedId") VALUES ('bob','alice')`;
    assert.equal(await permitted(), false);
    await db`DELETE FROM public."blocked_user" WHERE "blockerId"='bob' AND "blockedId"='alice'`;
    await db`UPDATE public."user" SET "chatWhoCanMessage"='nobody' WHERE id='bob'`;
    assert.equal(await permitted(), false);
    await db`UPDATE public."user" SET "chatWhoCanMessage"='following' WHERE id='bob'`;
    assert.equal(await permitted(), false);
    await db`INSERT INTO public."follow" ("followerId","followingId") VALUES ('bob','alice')`;
    assert.equal(await permitted(), true);
    await db`DELETE FROM public."follow" WHERE "followerId"='bob' AND "followingId"='alice'`;
    await db`UPDATE public."user" SET "chatWhoCanMessage"='everyone',"isPrivate"=true WHERE id='bob'`;
    assert.equal(await permitted(), false);
    await db`INSERT INTO public."follow" ("followerId","followingId") VALUES ('alice','bob')`;
    assert.equal(await permitted(), true);
    await db`DELETE FROM public."follow" WHERE "followerId"='alice' AND "followingId"='bob'`;
    await db`UPDATE public."user" SET "isPrivate"=false WHERE id='bob'`;
    await db`UPDATE public."user" SET "suspendedUntil"=now()+interval '1 hour' WHERE id='bob'`;
    assert.equal(await permitted(), false);
    await db`UPDATE public."user" SET "suspendedUntil"=NULL WHERE id='bob'`;
    await db`INSERT INTO public."account_state" ("userId","deactivatedAt","updatedAt") VALUES ('bob',now(),now())`;
    assert.equal(await permitted(), false);
    await db`DELETE FROM public."account_state" WHERE "userId"='bob'`;
    await db`INSERT INTO public."account_deletion" (id,"userId","deleteAfter") VALUES ('delete-bob','bob',now()+interval '1 day')`;
    assert.equal(await permitted(), false);
    await db`UPDATE public."account_deletion" SET "cancelledAt"=now() WHERE id='delete-bob'`;
    assert.equal(await permitted(), true);
    await db`INSERT INTO public."conversation_join_request" (id,"conversationId","inviterId","recipientId","expiresAt","createdAt","updatedAt")
      VALUES ('pending','chosen','alice','outsider',(now() AT TIME ZONE 'UTC')+interval '1 hour',(now() AT TIME ZONE 'UTC'),(now() AT TIME ZONE 'UTC'))`;
    assert.equal(await permitted(), false);
    await db`DELETE FROM public."conversation_join_request" WHERE id='pending'`;
    await db`INSERT INTO public."project" (id,"ownerId",title,"conversationId","updatedAt") VALUES ('project','alice','Fixture','chosen',now())`;
    assert.equal(await permitted(), false);
    await db`DELETE FROM public."project" WHERE id='project'`;
    assert.equal(await permitted(), true);

    // Independent transaction holding an owner lock fails closed without
    // waiting or consuming proof. A successful authorization holds the
    // exact cohort FOR SHARE so concurrent withdrawal cannot pass it.
    await db.begin(async tx => {
      await tx`SELECT id FROM public."user" WHERE id='bob' FOR NO KEY UPDATE`;
      assert.equal(await permitted(), false);
    });
    await db.begin(async tx => {
      assert.equal(await permitted("chosen","alice",tx), true);
      await assert.rejects(db.begin(async second => {
        await second`SET LOCAL lock_timeout='100ms'`;
        await second`UPDATE public."native_mls_production_text_cohort" SET active=false`;
      }), { code: "55P03" });
    });
    await addMessage("ordinary-selected","chosen");
    await addMessage("ordinary-unselected","other");
    await db`UPDATE public."native_mls_production_text_cohort" SET active=false`;
    assert.equal(await permitted(), false);
    await addMessage("after-withdrawal","chosen");
    await assertGlobalOff();
    assert.equal((await db`SELECT count(*)::int AS n FROM public."message" WHERE "conversationId"='chosen'`)[0].n, 3);

    // Ordinary account deletion remains possible; no permanent pilot FK
    // can retain an otherwise deleted user or conversation.
    await db`DELETE FROM public."user" WHERE id='bob'`;
    assert.equal((await db`SELECT count(*)::int AS n FROM public."native_mls_production_text_cohort"`)[0].n, 0);
  } finally {
    try { if (migrationDb) await migrationDb.end({ timeout: 2 }); if (db) await db.end({ timeout: 2 }); }
    finally {
      if (started) pgExec("pg_ctl", ["-D", pg, "-m", "fast", "-w", "stop"]);
      await rm(tmp, { recursive: true, force: true });
    }
  }
});
