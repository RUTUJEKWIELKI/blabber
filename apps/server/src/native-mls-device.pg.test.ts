import assert from "node:assert/strict";
import { randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDevicePilot } from "./native-mls-device";

const run = process.env.RUN_NATIVE_MLS_DEVICE_PG === "1";
const origin = "http://127.0.0.1:38318";
const mlsKey = () => randomBytes(32).toString("base64url");
async function deviceKey() {
  const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const bindingPublicKey = Buffer.from(await webcrypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url");
  return { bindingPublicKey, sign: async (c: {
    origin: string; expectedOwnerId: string; challengeId: string; deviceId: string; accountUuid: string; expiresAt: string; operation: string;
    bindingPublicKey: string;
  }, claimed: string) => Buffer.from(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey,
    Buffer.from(JSON.stringify(["incommon:native-mls-device:v1", c.operation, c.origin, c.expectedOwnerId, c.challengeId, c.deviceId,
      c.accountUuid, c.expiresAt, c.bindingPublicKey, claimed]), "utf8"))).toString("base64url") };
}

test("native candidate enrollment requires live sessions, step-up, proof and one-time challenge", { skip: !run }, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true"); assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname)); assert.equal(url.pathname, "/blabber_test"); assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({ DATABASE_URL: url.href });
  const a = randomUUID(), b = randomUUID(), sid = randomUUID(), sidOther = randomUUID(), sidB = randomUUID(), sidStale = randomUUID();
  await db.user.createMany({ data: [a,b].map(id => ({ id, name: "Native candidate fixture", email: id + "@example.test" })) });
  await db.session.createMany({ data: [[a,sid],[a,sidOther],[b,sidB],[a,sidStale]].map(([userId,id]) => ({
    id: id!, userId: userId!, token: randomUUID(), expiresAt: new Date(Date.now() + 3600000),
    createdAt: new Date(Date.now() - (id === sidStale ? 3600000 : 0)),
  })) });
  const servers = [Fastify(), Fastify(), Fastify(), Fastify(), Fastify()];
  const bindings = [{ userId:a, sessionId:sid }, { userId:b, sessionId:sidB }, { userId:a, sessionId:sidOther },
    { userId:a, sessionId:sidStale }, null];
  for (const [i,app] of servers.entries()) registerNativeMlsDevicePilot(app, { db, origin, redis:null, session:async()=>bindings[i]! });
  t.after(async()=>{ await Promise.all(servers.map(s=>s.close())); await db.user.deleteMany({ where:{id:{in:[a,b]}} }); await db.$disconnect(); });
  const [alice,bob,otherSession,stale,guest] = servers as [typeof servers[number],typeof servers[number],typeof servers[number],typeof servers[number],typeof servers[number]];
  const api = (app: typeof alice, action:string, body:object, from=origin)=>app.inject({method:"POST",
    url:"/api/secure-messages/mls/device/"+action, headers:{origin:from,"content-type":"application/json"},payload:body});
  const firstKey = await deviceKey(), fake = await deviceKey(), claimed = mlsKey();
  const request = { expectedOwnerId:a, operation:"enroll", bindingPublicKey:firstKey.bindingPublicKey };
  assert.equal((await api(guest,"challenge",request)).statusCode,401);
  assert.equal((await api(alice,"challenge",request,"https://other.invalid")).statusCode,403);
  assert.equal((await api(bob,"challenge",request)).statusCode,403);
  assert.equal((await api(stale,"challenge",request)).json().error,"step_up_required");
  assert.equal((await api(alice,"challenge",{...request,bindingPublicKey:Buffer.from([4,...new Uint8Array(64)]).toString("base64url")})).statusCode,400);
  const started = await api(alice,"challenge",request);
  assert.equal(started.statusCode,200); assert.equal(started.headers["cache-control"],"private, no-store");
  const c = started.json();
  assert.equal(c.bindingPublicKey,firstKey.bindingPublicKey);assert.equal(c.expectedOwnerId,a);
  assert.equal((await db.nativeMlsDevice.count({where:{ownerId:a}})),0);
  const proof = {expectedOwnerId:a,challengeId:c.challengeId,signature:await firstKey.sign(c,claimed),mlsPublicKey:claimed};
  assert.equal((await api(otherSession,"complete",proof)).statusCode,409);
  assert.equal((await api(bob,"complete",{...proof,expectedOwnerId:b})).statusCode,409);
  assert.equal((await api(alice,"complete",{...proof,signature:await fake.sign(c,claimed)})).statusCode,409);
  assert.equal((await api(alice,"complete",{...proof,mlsPublicKey:mlsKey()})).statusCode,409);
  // One proof cannot enroll twice, even on parallel requests.
  const results = await Promise.all([api(alice,"complete",proof),api(alice,"complete",proof)]);
  assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
  assert.deepEqual(results.find(r=>r.statusCode===200)!.json(),{accountUuid:c.accountUuid,deviceId:c.deviceId,
    mlsPublicKey:claimed,credentialState:"candidate",bindingAuthenticated:true});
  assert.equal((await db.nativeMlsDevice.count({where:{ownerId:a}})),1);
  assert.equal((await api(alice,"challenge",request)).statusCode,409);
  assert.equal((await api(bob,"challenge",{...request,expectedOwnerId:b})).statusCode,409);
  assert.deepEqual((await api(bob,"list",{expectedOwnerId:b})).json().devices,[]);
  const checked=(await api(otherSession,"challenge",{expectedOwnerId:a,operation:"check",deviceId:c.deviceId})).json();
  assert.equal(checked.accountUuid,c.accountUuid);
  assert.equal((await api(otherSession,"complete",{expectedOwnerId:a,challengeId:checked.challengeId,
    signature:await firstKey.sign(checked,claimed),mlsPublicKey:claimed})).statusCode,409);
  assert.equal((await api(otherSession,"complete",{expectedOwnerId:a,challengeId:checked.challengeId,
    signature:await firstKey.sign(checked,claimed)})).json().bindingAuthenticated,true);
  assert.equal((await api(bob,"challenge",{expectedOwnerId:b,operation:"check",deviceId:c.deviceId})).statusCode,404);
  const pending=(await api(alice,"challenge",{expectedOwnerId:a,operation:"check",deviceId:c.deviceId})).json();
  assert.equal((await api(bob,"revoke",{expectedOwnerId:b,deviceId:c.deviceId})).statusCode,404);
  assert.equal((await api(stale,"revoke",{expectedOwnerId:a,deviceId:c.deviceId})).json().error,"step_up_required");
  assert.equal((await api(alice,"revoke",{expectedOwnerId:a,deviceId:c.deviceId})).json().revoked,true);
  assert.equal((await api(alice,"complete",{expectedOwnerId:a,challengeId:pending.challengeId,signature:await firstKey.sign(pending,claimed)})).statusCode,409);
  assert.equal((await api(alice,"challenge",{expectedOwnerId:a,operation:"check",deviceId:c.deviceId})).statusCode,404);
  await assert.rejects(db.nativeMlsIdentity.update({where:{ownerId:a},data:{accountUuid:randomUUID()}}));
  await assert.rejects(db.nativeMlsDevice.update({where:{id:c.deviceId},data:{revokedAt:null}}));
  await assert.rejects(db.nativeMlsDevice.update({where:{id:c.deviceId},data:{claimedMlsPublicKey:mlsKey()}}));
  const second=await deviceKey(), secondClaim=mlsKey();
  const c2=(await api(alice,"challenge",{...request,bindingPublicKey:second.bindingPublicKey})).json();
  assert.equal(c2.accountUuid,c.accountUuid);assert.notEqual(c2.deviceId,c.deviceId);
  await db.nativeMlsDeviceChallenge.update({where:{id:c2.challengeId},data:{createdAt:new Date(Date.now()-120_000),
    expiresAt:new Date(Date.now()-1000)}});
  assert.equal((await api(alice,"complete",{expectedOwnerId:a,challengeId:c2.challengeId,mlsPublicKey:secondClaim,
    signature:await second.sign(c2,secondClaim)})).statusCode,409);
  const c3=(await api(alice,"challenge",{...request,bindingPublicKey:second.bindingPublicKey})).json();
  await db.session.delete({where:{id:sid}});
  assert.equal((await api(alice,"complete",{expectedOwnerId:a,challengeId:c3.challengeId,mlsPublicKey:secondClaim,
    signature:await second.sign(c3,secondClaim)})).statusCode,401);
  assert.equal(await db.nativeMlsDeviceChallenge.count({where:{sessionId:sid}}),0);
  await db.user.update({where:{id:a},data:{suspendedUntil:new Date(Date.now()+3600_000)}});
  assert.equal((await api(otherSession,"challenge",{...request,bindingPublicKey:second.bindingPublicKey})).statusCode,403);
});
