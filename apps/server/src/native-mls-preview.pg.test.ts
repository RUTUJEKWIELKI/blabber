import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createPrismaClient } from "@blabber/db";
import { nativeMlsPreviewBirthCapability, nativeMlsPreviewConfiguration, verifyNativeMlsPreviewAdmission } from "./native-mls-preview";
import { chatRouter } from "@blabber/api/routers/chat";

test("preview marker can only be installed in its empty dedicated database; actual database and role must match", {
  skip: process.env.RUN_NATIVE_MLS_PREVIEW_PG !== "1"
}, async t => {
  // Dedicated CI-only PostgreSQL. Never create DBs, roles or seed markers on a
  // remote application database, even if an opt-in flag was copied there.
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true"); assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test"); assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  const ordinary = createPrismaClient({DATABASE_URL:url.href});
  const id = randomBytes(16).toString("hex"), name = `incommon_e2ee_preview_${id}`, password = randomBytes(24).toString("hex");
  const origin = "https://synthetic-build-001.vercel.app";
  const seed = (db: typeof ordinary) => db.$executeRaw`INSERT INTO native_mls_preview_isolation(id,"webOrigin") VALUES (${id},${origin})`;
  let databaseCreated = false, roleCreated = false;
  let dedicated: typeof ordinary | undefined, wrongRole: typeof ordinary | undefined;
  t.after(async () => {
    await Promise.all([dedicated?.$disconnect(),wrongRole?.$disconnect()]);
    // Only tear down the new randomly named disposable database/role we
    // created above; never touch an existing database or application rows.
    if (databaseCreated) await ordinary.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
    if (roleCreated) await ordinary.$executeRawUnsafe(`DROP ROLE "${name}"`);
    await ordinary.$disconnect();
  });
  assert.equal(await ordinary.nativeMlsPreviewIsolation.count(), 0);
  await assert.rejects(seed(ordinary));
  assert.match(name, /^incommon_e2ee_preview_[0-9a-f]{32}$/); assert.match(password, /^[0-9a-f]{48}$/);
  await ordinary.$executeRawUnsafe(`CREATE ROLE "${name}" LOGIN PASSWORD '${password}'`); roleCreated = true;
  await ordinary.$executeRawUnsafe(`CREATE DATABASE "${name}" OWNER "${name}"`); databaseCreated = true;
  const local = new URL(url); local.username = name; local.password = password; local.pathname = `/${name}`;
  const wrong = new URL(url); wrong.pathname = local.pathname;
  // Use the ordinary Prisma migration chain and adapter, not mock SQL. Shell
  // arguments are fixed; the random local-only credential remains in env.
  const dbRoot = fileURLToPath(new URL("../../../packages/db/", import.meta.url));
  const migrated = spawnSync(`${dbRoot}node_modules/.bin/prisma`, ["migrate","deploy"], { cwd:dbRoot,
    env:{ ...process.env, DATABASE_URL:local.href }, encoding:"utf8", timeout:90_000 });
  assert.equal(migrated.status,0,"dedicated migration fixture failed");
  dedicated = createPrismaClient({DATABASE_URL:local.href});
  wrongRole = createPrismaClient({DATABASE_URL:wrong.href});
  const previewEnvironment = {
    VERCEL:"1", VERCEL_ENV:"preview", NODE_ENV:"production", VERCEL_URL:new URL(origin).hostname,
    E2EE_NATIVE_MLS_PREVIEW_PILOT:"true", E2EE_NATIVE_MLS_PREVIEW_DB_ID:id, E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET:randomBytes(32).toString("hex"),
    DATABASE_URL:`postgresql://${name}:${password}@ep-fixture.example.test/${name}?sslmode=require`,
    BETTER_AUTH_URL:"https://preview.invalid", CORS_ORIGIN:"https://preview.invalid", POLAR_SUCCESS_URL:"https://preview.invalid",
    BETTER_AUTH_SECRET:"preview-only-use-separate-auth-secret", POLAR_ACCESS_TOKEN:"preview-no-polar", WORKER_DISABLED:"true",
    E2EE_NATIVE_MLS_DEVICE_PILOT:"true", E2EE_NATIVE_MLS_DM_PILOT:"true", E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true", E2EE_NATIVE_MLS_GROUP_PILOT:"true", E2EE_NATIVE_MLS_REQUIRED_PILOT:"true"
  };
  const config = nativeMlsPreviewConfiguration(previewEnvironment)!;
  await assert.rejects(verifyNativeMlsPreviewAdmission(config, ordinary));
  await assert.rejects(verifyNativeMlsPreviewAdmission(config, dedicated));
  const user = await dedicated.user.create({data:{id:randomUUID(),email:"fixture@example.test",name:"Synthetic",username:"fixture"}});
  await assert.rejects(seed(dedicated),"nonempty database must not receive preview marker");
  await dedicated.user.delete({where:{id:user.id}});
  // Enabling a stronger but untested capacity is forbidden in fixture.
  await dedicated.$executeRaw`UPDATE native_mls_v3_capacity_policy SET enabled=true WHERE id='wide16'`;
  await assert.rejects(seed(dedicated));
  await dedicated.$executeRaw`UPDATE native_mls_v3_capacity_policy SET enabled=false WHERE id='wide16'`;
  assert.equal(await seed(dedicated),1);
  await assert.rejects(dedicated.$executeRaw`UPDATE native_mls_v3_capacity_policy SET enabled=true WHERE id='wide16'`);
  // Birth-only policy may still be explicitly enabled by an isolated test.
  assert.equal(await dedicated.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`,1);
  await assert.rejects(dedicated.$executeRaw`UPDATE native_mls_existing_policy SET state='frozen' WHERE id='private-human-v1'`);
  assert.deepEqual(await verifyNativeMlsPreviewAdmission(config,dedicated),{origin,databaseId:id,databaseName:name});
  await assert.rejects(verifyNativeMlsPreviewAdmission(config,wrongRole));
  await assert.rejects(verifyNativeMlsPreviewAdmission({...config,origin:"https://other.vercel.app"},dedicated));
  await assert.rejects(dedicated.nativeMlsPreviewIsolation.update({where:{id},data:{webOrigin:"https://other.vercel.app"}}));
  await assert.rejects(dedicated.nativeMlsPreviewIsolation.delete({where:{id}}));
  // Once provisioned, the fixture may create only its own test data. Marker
  // remains valid, because boot validity is not a permanent ban on users.
  const alice = await dedicated.user.create({data:{id:randomUUID(),email:"synthetic@example.test",name:"Synthetic",username:"synthetic",chatWhoCanMessage:"everyone",chatWhoCanInvite:"everyone"}});
  const bob = await dedicated.user.create({data:{id:randomUUID(),email:"another@example.test",name:"Another",username:"another",chatWhoCanMessage:"everyone",chatWhoCanInvite:"everyone"}});
  const proof=await verifyNativeMlsPreviewAdmission(config,dedicated);
  const request={authenticated:true,method:"POST",origin,requiredEnabled:true};
  const capability=nativeMlsPreviewBirthCapability(previewEnvironment,proof,request);
  assert.ok(capability);
  // Exercise the real chat router and birth DB predicates, not just a mocked
  // helper. Emulate only the runtime metadata of an admitted preview while
  // actual sessions/DB remain the disposable local fixture above. Restore it
  // before test teardown, don't invoke cloud services.
  const keys=[...Object.keys(previewEnvironment),"E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED"];
  const saved=keys.map(key=>[key,process.env[key]] as const);
  try {
    Object.assign(process.env,previewEnvironment);
    delete process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
    const chat=(preview:typeof capability|undefined)=>chatRouter.createCaller({db:dedicated,session:{user:{id:alice.id,username:alice.username}},nativePrivateChatRequired:true,nativePreviewPrivateChatRequired:preview} as never);
    const group={name:"Preview fixture",memberIds:[bob.id],requireNative:true as const};
    const dm={userId:bob.id,requireNative:true as const};
    await assert.rejects(chat(undefined).createDm(dm),{code:"PRECONDITION_FAILED"});
    await assert.rejects(chat({...capability,origin:"https://wrong.vercel.app"}).createGroup(group),{code:"PRECONDITION_FAILED"});
    process.env.VERCEL_ENV="production";
    await assert.rejects(chat(capability).createDm(dm),{code:"PRECONDITION_FAILED"});
    process.env.VERCEL_ENV="preview";
    process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED="true";
    await assert.rejects(chat(capability).createGroup(group),{code:"PRECONDITION_FAILED"});
    delete process.env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED;
    const direct=await chat(capability).createDm(dm);
    const multi=await chat(capability).createGroup(group);
    assert.equal(direct.transport,"native-required");assert.equal(multi.transport,"native-required");
    assert.equal(await dedicated.nativeMlsRequired.count(),2);
    assert.equal(await dedicated.conversation.count({where:{plaintextWritesClosed:true}}),2);
    for (const id of [direct.conversationId,multi.conversationId]) await assert.rejects(chat(capability).sendMessage({conversationId:id,content:"not persisted"}),{code:"PRECONDITION_FAILED"});
    assert.equal(await dedicated.message.count(),0);
  } finally {for(const [key,value] of saved){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
