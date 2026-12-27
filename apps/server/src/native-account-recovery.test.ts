import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import test from "node:test";
import { nativeAccountRecoveryProofValid, nativeAccountRecoveryTranscript, nativeAccountRecoveryResetTranscript, nativeMlsDeviceTranscript } from "./native-mls-device";

export function fixtureSigner() {
  const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const point = keys.publicKey.export({format: "jwk"});
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(point.x!, "base64url"), Buffer.from(point.y!, "base64url")]).toString("base64url"),
    sign: (value: string) => sign("sha256", Buffer.from(value), {key: keys.privateKey, dsaEncoding: "ieee-p1363"}).toString("base64url"),
  };
}

test("recovery co-signatures prove two different keys on one specific device operation", () => {
  const device = fixtureSigner(), recovery = fixtureSigner();
  const c = {ownerId:"fixture-owner",purpose:"enroll",origin:"https://www.incommon.rocks",id:"challenge-one",deviceId:"device-one",
    bindingPublicKey:device.publicKey,expiresAt:new Date("2026-01-30T00:00:00Z")};
  const mlsKey = randomBytes(32).toString("base64url");
  const transcript = nativeMlsDeviceTranscript(c, "fixture-account", mlsKey);
  const bytes = nativeAccountRecoveryTranscript(transcript, recovery.publicKey);
  assert.deepEqual(JSON.parse(bytes), ["incommon:native-account-recovery:v1", transcript, recovery.publicKey]);
  assert.deepEqual(JSON.parse(nativeAccountRecoveryResetTranscript({
    id:c.id, ownerId:c.ownerId, origin:c.origin, expiresAt:c.expiresAt, version:2, publicKey:recovery.publicKey,
  }, "fixture-account")),["incommon:native-account-recovery-reset:v1","start-fresh-without-history-v1",
    c.origin,c.ownerId,"fixture-account",c.id,c.expiresAt.toISOString(),2,recovery.publicKey]);
  const proof = {publicKey:recovery.publicKey,proof:recovery.sign(bytes),bindingProof:device.sign(bytes)};
  assert.equal(nativeAccountRecoveryProofValid(transcript, device.publicKey, proof), true);
  assert.equal(nativeAccountRecoveryProofValid(transcript, device.publicKey, {...proof,bindingProof:proof.proof}), false);
  assert.equal(nativeAccountRecoveryProofValid(transcript, device.publicKey, {...proof,proof:proof.bindingProof}), false);
  assert.equal(nativeAccountRecoveryProofValid(transcript, device.publicKey, {...proof,proof:recovery.sign(transcript)}), false);
  assert.equal(nativeAccountRecoveryProofValid(transcript, device.publicKey, {...proof,publicKey:device.publicKey}), false);
  assert.equal(nativeAccountRecoveryProofValid(transcript, device.publicKey, {...proof,proof:"not-a-signature"}), false);
  for (const change of [{ownerId:"other"}, {purpose:"check"}, {origin:"https://other.invalid"}, {id:"second"}, {deviceId:"other"},
    {expiresAt:new Date(c.expiresAt.getTime()+1)}, {bindingPublicKey:recovery.publicKey}]) {
    assert.equal(nativeAccountRecoveryProofValid(nativeMlsDeviceTranscript({...c,...change},"fixture-account",mlsKey),device.publicKey,proof), false);
  }
  assert.equal(nativeAccountRecoveryProofValid(nativeMlsDeviceTranscript(c,"fixture-account",randomBytes(32).toString("base64url")),
    device.publicKey,proof),false);
});

test("production device recovery: own account only, step-up, bound file, no history reset or stale-client enrollment", {
  skip: process.env.RUN_NATIVE_MLS_RECOVERY_PG !== "1" && process.env.RUN_NATIVE_MLS_CUTOVER_PG !== "1",
}, async t => {
  const {createPrismaClient} = await import("@blabber/db");
  const {default:Fastify} = await import("fastify");
  const {registerNativeMlsDevicePilot} = await import("./native-mls-device");
  const {registerNativeMlsProductionLifecycle} = await import("./native-mls-production-lifecycle");
  const {randomUUID,createHash} = await import("node:crypto");
  const {registerNativeMlsDmV3Pilot} = await import("./native-mls-dm-v3");
  const dbUrl = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI,"true"); assert.equal(process.env.NODE_ENV,"test");
  assert.ok(["localhost","127.0.0.1"].includes(dbUrl.hostname)); assert.equal(dbUrl.pathname,"/blabber_test"); assert.equal(dbUrl.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({DATABASE_URL:dbUrl.href});
  const owner=randomUUID(), newcomer=randomUUID(), lostOriginal=randomUUID(), sid=randomUUID(), sid2=randomUUID(), sid3=randomUUID(), room=randomUUID();
  const origin="https://www.incommon.rocks", host="www.incommon.rocks";
  const sessions = [{userId:owner,sessionId:sid}, {userId:newcomer,sessionId:sid2}, {userId:lostOriginal,sessionId:sid3}];
  const apps=sessions.map(()=>Fastify());
  t.after(async()=>{
    await Promise.all(apps.map(x=>x.close()));
    await db.$executeRaw`UPDATE native_mls_account_recovery_policy SET enabled=false`;
    await db.$executeRaw`UPDATE native_mls_production_enrollment_policy SET "acceptingNew"=false WHERE id='ordinary-dm-v1'`;
    await db.conversation.deleteMany({where:{id:room}});
    await db.user.deleteMany({where:{id:{in:[owner,newcomer,lostOriginal]}}});
    await db.$disconnect();
  });
  assert.equal((await db.$queryRaw<{enabled:boolean}[]>`SELECT enabled FROM native_mls_account_recovery_policy`)[0]!.enabled,false);
  await db.user.createMany({data:sessions.map(({userId:id})=>({id,name:"Account recovery fixture",email:id+"@example.test"}))});
  await db.session.createMany({data:sessions.map(({userId,sessionId:id})=>({id,userId,token:randomUUID(),
    createdAt:new Date(),expiresAt:new Date(Date.now()+3600_000)}))});
  await db.conversation.create({data:{id:room,type:"dm",isPublic:false,createdById:owner,
    participants:{create:[{userId:owner,role:"owner",status:"active"},{userId:newcomer,role:"member",status:"active"}]}}});
  const oldMessage=await db.message.create({data:{conversationId:room,senderId:owner,content:"Synthetic legacy history"}});
  await db.$executeRaw`UPDATE native_mls_production_enrollment_policy SET "acceptingNew"=true WHERE id='ordinary-dm-v1'`;
  for (const [i,app] of apps.entries()) {
    const options={db,origin,session:async()=>sessions[i]!,redis:{eval:async()=>1},productionDmLifecycle:true};
    registerNativeMlsProductionLifecycle(app,options); registerNativeMlsDevicePilot(app,options);
    registerNativeMlsDmV3Pilot(app,{...options,cutoverEnabled:true});
  }
  const api=(i:number,path:string,body:object,from=origin)=>apps[i]!.inject({method:"POST",
    url:"/api/secure-messages/mls/"+path,headers:{origin:from,host,"content-type":"application/json"},payload:body});
  const checked=(r:Awaited<ReturnType<typeof api>>,status=200)=>{assert.equal(r.statusCode,status,r.body);return r.json();};
  for (const [i,s] of sessions.entries()) {
    checked(await api(i,"production-consent",{expectedOwnerId:s.userId,decision:"approve"}));
    if (i<2) checked(await api(i,"production-consent",{expectedOwnerId:s.userId,conversationId:room,decision:"approve"}));
  }
  const first=fixtureSigner(), second=fixtureSigner(), root=fixtureSigner(), wrong=fixtureSigner();
  const mls1=randomBytes(32).toString("base64url"),mls2=randomBytes(32).toString("base64url");
  const status=(i:number)=>api(i,"device/recovery-status",{expectedOwnerId:sessions[i]!.userId});
  assert.deepEqual(checked(await status(0)),{required:false,configured:false,publicKey:null});
  checked(await api(0,"device/recovery-status",{expectedOwnerId:newcomer}),403);
  checked(await api(0,"device/recovery-status",{expectedOwnerId:owner},"https://other.invalid"),403);
  const challenge=async(i:number,key:ReturnType<typeof fixtureSigner>,id?:string)=>checked(await api(i,"device/challenge",{
    expectedOwnerId:sessions[i]!.userId,...(id?{operation:"check",deviceId:id}:{operation:"enroll",bindingPublicKey:key.publicKey})}));
  const proof=(c:ReturnType<typeof checked>,leaf:ReturnType<typeof fixtureSigner>,mls:string,recovery?:ReturnType<typeof fixtureSigner>)=>{
    const transcript = JSON.stringify(["incommon:native-mls-device:v1",c.operation,c.origin,c.expectedOwnerId,c.challengeId,c.deviceId,
      c.accountUuid,c.expiresAt,c.bindingPublicKey,mls]);
    const bytes=JSON.stringify(["incommon:native-account-recovery:v1",transcript,recovery?.publicKey]);
    return {expectedOwnerId:c.expectedOwnerId,challengeId:c.challengeId,signature:leaf.sign(transcript),
      ...(c.operation==="enroll"?{mlsPublicKey:mls}:{}),...(recovery?{recovery:{publicKey:recovery.publicKey,
        proof:recovery.sign(bytes),bindingProof:leaf.sign(bytes)}}:{})};
  };
  // An old browser enrolled before account recovery was introduced; it is
  // no longer available to the owner, and no account recovery root exists.
  const legacyOnly=fixtureSigner(), legacyOnlyMls=randomBytes(32).toString("base64url");
  const legacyOnlyChallenge=await challenge(2,legacyOnly);
  checked(await api(2,"device/complete",proof(legacyOnlyChallenge,legacyOnly,legacyOnlyMls)));
  const initial=await challenge(0,first);
  checked(await api(0,"device/complete",proof(initial,first,mls1)));
  const fresh=await challenge(0,second);
  assert.equal(checked(await api(0,"device/complete",proof(fresh,second,mls2,wrong)),409).error,"recovery_original_device_required");
  // A stale request issued before the operator switch cannot complete bare.
  await db.$executeRaw`UPDATE native_mls_account_recovery_policy SET enabled=true`;
  assert.equal(checked(await api(0,"device/complete",proof(fresh,second,mls2)),409).error,"recovery_required");
  const originalCheck=await challenge(0,first,initial.deviceId);
  const setup=proof(originalCheck,first,mls1,root);
  // A recovery operation on an existing device still requires fresh step-up.
  await db.session.update({where:{id:sid},data:{createdAt:new Date(Date.now()-3600_000)}});
  assert.equal(checked(await api(0,"device/complete",setup),403).error,"step_up_required");
  await db.session.update({where:{id:sid},data:{createdAt:new Date()}});
  const bad={...setup,recovery:{...setup.recovery!,bindingProof:setup.signature}};
  assert.equal(checked(await api(0,"device/complete",bad),409).error,"recovery_invalid");
  assert.deepEqual(checked(await status(0)),{required:true,configured:false,publicKey:null});
  checked(await api(0,"device/complete",setup));
  checked(await api(0,"device/complete",setup),409);
  assert.deepEqual(checked(await status(0)),{required:true,configured:true,publicKey:root.publicKey});
  assert.equal(checked(await api(0,"device/complete",proof(fresh,second,mls2,wrong)),409).error,"recovery_invalid");
  // Rolling the default policy back never strips an individual owner's gate.
  await db.$executeRaw`UPDATE native_mls_account_recovery_policy SET enabled=false`;
  assert.equal(checked(await api(0,"device/complete",proof(fresh,second,mls2)),409).error,"recovery_required");
  checked(await api(0,"device/complete",proof(fresh,second,mls2,root)));
  // Neither imported files nor registered credentials inherit peer approval.
  const subsequent=await challenge(0,second,fresh.deviceId);
  assert.equal(checked(await api(0,"device/complete",proof(subsequent,second,mls2))).credentialState,"candidate");
  await assert.rejects(db.$executeRaw`UPDATE native_mls_account_recovery SET "publicKey"=${wrong.publicKey} WHERE "ownerId"=${owner}`);
  await assert.rejects(db.$executeRaw`DELETE FROM native_mls_account_recovery WHERE "ownerId"=${owner}`);
  await assert.rejects(db.nativeMlsDevice.create({data:{id:randomBytes(8).toString("hex"),ownerId:owner,
    bindingPublicKey:fixtureSigner().publicKey,claimedMlsPublicKey:randomBytes(32).toString("base64url")}}));
  // An account without *any* previous device can bootstrap both atomically.
  await db.$executeRaw`UPDATE native_mls_account_recovery_policy SET enabled=true`;
  const third=fixtureSigner(), thirdRoot=fixtureSigner(), ch=await challenge(1,third);
  checked(await api(1,"device/complete",proof(ch,third,randomBytes(32).toString("base64url"),thirdRoot)));
  assert.deepEqual(checked(await status(1)),{required:true,configured:true,publicKey:thirdRoot.publicKey});

  // The old leaf is part of an actual signed pending MLS generation. A
  // reset does not delete the generation, salts, or existing messages.
  const v3Proof=async (action:string,value:object)=>{
    const payload=JSON.stringify(value), payloadDigest=createHash("sha256").update(payload).digest("base64url");
    const selector={expectedOwnerId:owner,deviceId:fresh.deviceId,conversationId:room,action,payloadDigest};
    const c=checked(await api(0,"conversation-v3/challenge",selector));
    const signature=second.sign(JSON.stringify(["incommon:native-mls-operation:v3",action,origin,owner,c.challengeId,fresh.deviceId,room,c.expiresAt,payloadDigest]));
    return {...selector,challengeId:c.challengeId,signature,payload};
  };
  const pendingRequest=await v3Proof("request",{selectedDeviceIds:[fresh.deviceId,ch.deviceId].sort(),receipt:randomUUID(),previous:null,asyncSetup:"async-v1"});
  const pendingGeneration=checked(await api(0,"conversation-v3/execute",pendingRequest));
  const pendingStatusProof=await v3Proof("status",{});
  const oldEnrollKey=fixtureSigner(), oldEnrollment=await challenge(0,oldEnrollKey);
  const oldDeviceProof=proof(oldEnrollment,oldEnrollKey,mls1,root);
  const intent="start-fresh-without-history-v1", resetRoot=fixtureSigner(), delayedRoot=fixtureSigner();
  const resetChallenge=(key:ReturnType<typeof fixtureSigner>)=>api(0,"device/recovery-reset-challenge",{
    expectedOwnerId:owner,publicKey:key.publicKey,confirmation:intent});
  const resetProof=(reset:ReturnType<typeof checked>,key:ReturnType<typeof fixtureSigner>)=>({
    expectedOwnerId:owner,confirmation:intent,challengeId:reset.challengeId,
    proof:key.sign(JSON.stringify(["incommon:native-account-recovery-reset:v1",intent,origin,owner,reset.accountUuid,
      reset.challengeId,reset.expiresAt,reset.version,reset.publicKey])),
  });
  const resetComplete=(body:object,from=origin)=>api(0,"device/recovery-reset-complete",body,from);
  checked(await resetChallenge(root),409);
  checked(await resetChallenge(first),409);
  checked(await api(0,"device/recovery-reset-challenge",{expectedOwnerId:owner,publicKey:resetRoot.publicKey}),400);
  checked(await api(0,"device/recovery-reset-challenge",{expectedOwnerId:newcomer,publicKey:resetRoot.publicKey,confirmation:intent}),403);
  const expired=checked(await resetChallenge(delayedRoot));
  await db.nativeMlsRecoveryResetChallenge.update({where:{id:expired.challengeId},data:{createdAt:new Date(Date.now()-120_000),
    expiresAt:new Date(Date.now()-1000)}});
  checked(await resetComplete(resetProof(expired,delayedRoot)),409);
  const oldReset=checked(await resetChallenge(delayedRoot));
  const reset=checked(await resetChallenge(resetRoot));
  assert.equal(reset.version,2); assert.equal(reset.accountUuid,initial.accountUuid);
  checked(await resetComplete(resetProof(oldReset,delayedRoot)),409);
  checked(await resetComplete(resetProof(reset,wrong)),409);
  const authorizedReset=resetProof(reset,resetRoot);
  checked(await resetComplete(authorizedReset,"https://other.invalid"),403);
  await db.session.update({where:{id:sid},data:{createdAt:new Date(Date.now()-3600_000)}});
  assert.equal(checked(await resetComplete(authorizedReset),403).error,"step_up_required");
  assert.equal(checked(await resetChallenge(resetRoot),403).error,"step_up_required");
  await db.session.update({where:{id:sid},data:{createdAt:new Date()}});
  const otherSession=randomUUID();
  await db.session.create({data:{id:otherSession,userId:owner,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600_000)}});
  sessions[0]!.sessionId=otherSession;
  checked(await resetComplete(authorizedReset),409);
  sessions[0]!.sessionId=sid;
  const replies=await Promise.all([resetComplete(authorizedReset),resetComplete(authorizedReset)]);
  assert.ok(replies.filter(r=>r.statusCode===200).length===1,JSON.stringify(replies.map(r=>[r.statusCode,r.body])));
  assert.ok(replies.every(r=>[200,409,404].includes(r.statusCode))); // Busy production eligibility can fail closed with 404.
  checked(await resetComplete(authorizedReset),409);
  assert.deepEqual(replies.find(r=>r.statusCode===200)!.json(),{reset:true,publicKey:resetRoot.publicKey,version:2,revokedDevices:2});
  assert.deepEqual(checked(await status(0)),{required:true,configured:true,publicKey:resetRoot.publicKey});
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:owner,revokedAt:null}}),0);
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:owner,revokedAt:{not:null}}}),2);
  assert.equal(await db.nativeMlsV3Challenge.count({where:{id:pendingStatusProof.challengeId}}),0);
  assert.equal(await db.nativeMlsDeviceChallenge.count({where:{ownerId:owner}}),0);
  checked(await api(0,"device/complete",oldDeviceProof),409);
  assert.notEqual((await api(0,"conversation-v3/execute",pendingStatusProof)).statusCode,200);
  assert.equal((await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId:room,
    generation:pendingGeneration.generation}}})).state,"invalidated");
  assert.equal(await db.message.count({where:{id:oldMessage.id}}),1);
  const roots=await db.nativeMlsAccountRecovery.findMany({where:{ownerId:owner},orderBy:{version:"asc"}});
  assert.deepEqual(roots.map(r=>[r.version,r.publicKey,r.retiredAt!==null]),[[1,root.publicKey,true],[2,resetRoot.publicKey,false]]);
  checked(await resetChallenge(root),409);
  checked(await api(1,"device/recovery-reset-challenge",{expectedOwnerId:newcomer,publicKey:root.publicKey,confirmation:intent}),409);
  // Retiring without a replacement in the same transaction is forbidden.
  await assert.rejects(db.$executeRaw`UPDATE public.native_mls_account_recovery SET "retiredAt"=clock_timestamp()
    WHERE "ownerId"=${owner} AND "retiredAt" IS NULL`);
  const next=fixtureSigner(), mlsNext=randomBytes(32).toString("base64url"), nextChallenge=await challenge(0,next);
  checked(await api(0,"device/complete",proof(nextChallenge,next,mlsNext,root)),409);
  assert.equal(checked(await api(0,"device/complete",proof(nextChallenge,next,mlsNext,resetRoot))).credentialState,"candidate");
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:owner,revokedAt:null}}),1);
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:newcomer,revokedAt:null}}),1);

  // Mandatory recovery must not strand accounts with an inaccessible old
  // browser and no recovery key. Only the explicit fresh-start protocol can
  // register a root without proof of that original browser.
  assert.deepEqual(checked(await status(2)),{required:true,configured:false,publicKey:null});
  const replacementRoot=fixtureSigner();
  const replacement=checked(await api(2,"device/recovery-reset-challenge",{
    expectedOwnerId:lostOriginal,publicKey:replacementRoot.publicKey,confirmation:intent}));
  assert.equal(replacement.version,1); assert.equal(replacement.accountUuid,legacyOnlyChallenge.accountUuid);
  const replacementProof={expectedOwnerId:lostOriginal,confirmation:intent,challengeId:replacement.challengeId,
    proof:replacementRoot.sign(JSON.stringify(["incommon:native-account-recovery-reset:v1",intent,origin,lostOriginal,
      replacement.accountUuid,replacement.challengeId,replacement.expiresAt,replacement.version,replacement.publicKey]))};
  assert.deepEqual(checked(await api(2,"device/recovery-reset-complete",replacementProof)),
    {reset:true,publicKey:replacementRoot.publicKey,version:1,revokedDevices:1});
  assert.deepEqual(checked(await status(2)),{required:true,configured:true,publicKey:replacementRoot.publicKey});
  checked(await api(2,"device/challenge",{expectedOwnerId:lostOriginal,operation:"check",deviceId:legacyOnlyChallenge.deviceId}),404);
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:lostOriginal,revokedAt:{not:null}}}),1);
  const replacementLeaf=fixtureSigner(), replacementMls=randomBytes(32).toString("base64url");
  const replacementEnrollment=await challenge(2,replacementLeaf);
  assert.equal(checked(await api(2,"device/complete",proof(replacementEnrollment,replacementLeaf,replacementMls,replacementRoot))).credentialState,"candidate");
});
