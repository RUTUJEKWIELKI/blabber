import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDevicePilot } from "./native-mls-device";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

const run = process.env.RUN_NATIVE_MLS_DM_V3_PG === "1";
const origin = "https://www.incommon.rocks";
const base = "/api/secure-messages/mls/";

test("production-shaped mounted text ingress: real local PostgreSQL cohort, signed status, room isolation and withdrawal", { skip: !run }, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test");
  assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));

  const db = createPrismaClient({ DATABASE_URL: url.href });
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
  const [a,b,outsider] = ids as [string,string,string];
  const actors = ids.map(userId => ({ userId, sessionId: randomUUID() }));
  const [chosen, other] = [randomUUID(), randomUUID()];
  const apps = actors.map(() => Fastify());
  t.after(async () => {
    await Promise.all(apps.map(app => app.close()));
    await db.conversation.deleteMany({ where: { id: { in: [chosen, other] } } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  await db.user.createMany({ data: ids.map(id => ({ id, name: "Synthetic canary owner", email: id + "@example.test" })) });
  await db.session.createMany({ data: actors.map(({userId, sessionId}) => ({
    id:sessionId, userId, token:randomUUID(), createdAt:new Date(), expiresAt:new Date(Date.now()+3600_000),
  })) });
  for (const id of [chosen,other]) await db.conversation.create({ data:{
    id, type:"dm", isPublic:false, createdById:a,
    participants:{create:[{userId:a, role:"owner", status:"active"},{userId:b, role:"member", status:"active"}]},
  } });
  for (const [i,app] of apps.entries()) {
    // Isolate from any shared service; actual Redis failure/atomic shared
    // decision behavior is tested separately in the strict limiter tests.
    const options = { db, origin, productionTextOnly:true, session:async()=>actors[i]!, redis:{eval:async()=>1} };
    registerNativeMlsDevicePilot(app,options);
    registerNativeMlsDmV3Pilot(app,options);
  }
  const request = (i:number, route:string, payload:object)=>apps[i]!.inject({
    method:"POST",url:base+route,payload,headers:{host:"www.incommon.rocks",origin,"content-type":"application/json"},
  });
  assert.equal((await request(0,"device/list",{expectedOwnerId:a})).statusCode,404);
  await db.$executeRaw`INSERT INTO public.native_mls_production_text_cohort
    (id,"conversationId","firstOwnerId","secondOwnerId","firstOwnerApprovedAt","secondOwnerApprovedAt","operatorApprovedAt",active)
    VALUES ('private-dm-v1',${chosen},${a},${b},(now() AT TIME ZONE 'UTC')-interval '2 minutes',(now() AT TIME ZONE 'UTC')-interval '1 minute',(now() AT TIME ZONE 'UTC')-interval '1 second',true)`;
  assert.equal((await request(0,"device/list",{expectedOwnerId:a})).statusCode,200);
  assert.equal((await request(1,"device/list",{expectedOwnerId:b})).statusCode,200);
  assert.equal((await request(2,"device/list",{expectedOwnerId:outsider})).statusCode,404);
  const signers = [];
  for (const [i,owner] of [a,b].entries()) {
    const pair = await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    const sign = async (value:string)=>Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,Buffer.from(value))).toString("base64url");
    const key = Buffer.from(await webcrypto.subtle.exportKey("raw",pair.publicKey)).toString("base64url");
    const challenge = await request(i,"device/challenge",{expectedOwnerId:owner,operation:"enroll",bindingPublicKey:key});
    assert.equal(challenge.statusCode,200,challenge.body);
    const c = challenge.json(), mlsPublicKey=randomBytes(32).toString("base64url");
    const signature=await sign(JSON.stringify(["incommon:native-mls-device:v1",c.operation,origin,owner,c.challengeId,c.deviceId,c.accountUuid,c.expiresAt,key,mlsPublicKey]));
    const complete=await request(i,"device/complete",{expectedOwnerId:owner,challengeId:c.challengeId,signature,mlsPublicKey});
    assert.equal(complete.statusCode,200,complete.body);
    signers.push({owner,deviceId:c.deviceId as string,sign});
  }
  const payload="{}";
  const query={expectedOwnerId:a,deviceId:signers[0]!.deviceId,conversationId:chosen,action:"status",payloadDigest:createHash("sha256").update(payload).digest("base64url")};
  assert.equal((await request(0,"conversation-v3/challenge",{...query,conversationId:other})).statusCode,404);
  assert.equal((await request(2,"conversation-v3/challenge",{...query,expectedOwnerId:outsider})).statusCode,404);
  const challenge=await request(0,"conversation-v3/challenge",query);
  assert.equal(challenge.statusCode,200,challenge.body);
  const c=challenge.json();
  const signature=await signers[0]!.sign(JSON.stringify(["incommon:native-mls-operation:v3","status",origin,a,c.challengeId,query.deviceId,chosen,c.expiresAt,query.payloadDigest]));
  const proof={...query,challengeId:c.challengeId,signature,payload};
  const status=await request(0,"conversation-v3/execute",proof);
  assert.equal(status.statusCode,200,status.body);
  assert.equal(status.json().plaintextWritesClosed,false);
  assert.equal(status.json().nativeRequired,false);
  assert.equal(status.json().cutoverAvailable,false);
  assert.equal(status.json().peerDevices.length,1);
  assert.equal(await db.message.count({where:{conversationId:chosen}}),0);
  await db.message.create({data:{conversationId:chosen,senderId:a,content:"Synthetic ordinary message remains available"}});
  const pending=await request(0,"conversation-v3/challenge",query);
  assert.equal(pending.statusCode,200,pending.body);
  const p=pending.json();
  const pendingSignature=await signers[0]!.sign(JSON.stringify(["incommon:native-mls-operation:v3","status",origin,a,p.challengeId,query.deviceId,chosen,p.expiresAt,query.payloadDigest]));
  await db.$executeRaw`UPDATE public.native_mls_production_text_cohort SET active=false WHERE id='private-dm-v1'`;
  assert.equal((await request(0,"device/list",{expectedOwnerId:a})).statusCode,404);
  assert.equal((await request(0,"conversation-v3/challenge",query)).statusCode,404);
  assert.equal((await request(0,"conversation-v3/execute",{...query,challengeId:p.challengeId,signature:pendingSignature,payload})).statusCode,404);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:chosen},select:{plaintextWritesClosed:true}})).plaintextWritesClosed,false);
  assert.equal(await db.message.count({where:{conversationId:chosen}}),1);
});
