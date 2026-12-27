import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsProductionGroupLifecycle } from "./native-mls-production-group-lifecycle";
import { registerNativeMlsDevicePilot } from "./native-mls-device";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";
const run=process.env.RUN_NATIVE_MLS_CUTOVER_PG==="1";
const origin="https://www.incommon.rocks",host="www.incommon.rocks",base="/api/secure-messages/mls/";
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("base64url");
const opaque=()=>randomBytes(48).toString("base64url");
type Device={owner:string,deviceId:string,accountUuid:string,bindingPublicKey:string,mlsPublicKey:string,sign(value:string):Promise<string>};
// Real mounted endpoints, authenticated synthetic accounts and real database
// triggers. Opaque fixture bytes exercise transport/control-plane semantics;
// the separate Wire browser fixture proves encryption and decryption.
test("ordinary private group consent binds the live revision; cutover and roster successor stay encrypted-only",{skip:!run},async t=>{
  const url=new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db=createPrismaClient({DATABASE_URL:url.href});
  const owners=Array.from({length:4},()=>randomUUID()) as [string,string,string,string], [a,b,c,outsider]=owners, chosen=randomUUID();
  const actors=owners.map(userId=>({userId,sessionId:randomUUID()}));
  const apps=actors.map(()=>Fastify());
  const policy=(v:boolean)=>db.$executeRaw`UPDATE native_mls_production_group_policy SET "acceptingNew"=${v} WHERE id='ordinary-group-v1'`;
  const requireRecovery=(v:boolean)=>db.$executeRaw`UPDATE native_mls_account_recovery_policy SET enabled=${v} WHERE id='account-recovery-v1'`;
  t.after(async()=>{await Promise.all(apps.map(app=>app.close()));await requireRecovery(false);await policy(false);
    await db.conversation.deleteMany({where:{id:chosen}});await db.user.deleteMany({where:{id:{in:owners}}});await db.$disconnect();});
  await db.user.createMany({data:owners.map(id=>({id,name:"Synthetic group member",email:id+"@example.test"}))});
  await db.session.createMany({data:actors.map(({userId,sessionId})=>({id:sessionId,userId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600_000)}))});
  await db.conversation.create({data:{id:chosen,type:"group",createdById:a,isPublic:false,participants:{create:[a,b,c].map(userId=>({userId,role:userId===a?"owner":"member",status:"active"}))}}});
  const old=await db.message.create({data:{senderId:a,conversationId:chosen,content:"existing plain history"}});
  for(const [i,app] of apps.entries()){
    const options={db,origin,session:async()=>actors[i]!,redis:{eval:async()=>1},productionDmLifecycle:true,productionGroupLifecycle:true};
    registerNativeMlsProductionGroupLifecycle(app,options);registerNativeMlsDevicePilot(app,options);registerNativeMlsDmV3Pilot(app,{...options,cutoverEnabled:true});
  }
  const api=(owner:string,path:string,body:object)=>apps[owners.indexOf(owner)]!.inject({method:"POST",url:base+path,headers:{origin,host,"content-type":"application/json"},payload:body});
  const checked=(res:Awaited<ReturnType<typeof api>>,status=200)=>{assert.equal(res.statusCode,status,res.body);return res.json();};
  const state=async(uid:string)=>checked(await api(uid,"production-group-admission",{expectedOwnerId:uid,conversationId:chosen}));
  const vote=async(uid:string,s:{rosterVersion:number,memberIds:string[]},decision="approve")=>api(uid,"production-group-consent",{expectedOwnerId:uid,conversationId:chosen,
      decision,rosterVersion:s.rosterVersion,memberIds:s.memberIds});
  const stopped=await state(a);assert.equal(stopped.acceptingNew,false);checked(await vote(a,stopped),409);
  // A stale first vote is not valid after an eligibility change during a STOP,
  // even if nobody had yet voted and the eventual list of IDs is identical.
  await db.conversation.update({where:{id:chosen},data:{isPublic:true}});
  assert.deepEqual((await state(a)).memberIds,[]);
  await db.conversation.update({where:{id:chosen},data:{isPublic:false}});
  await policy(true);checked(await vote(a,stopped),409);const initial=await state(a);assert.equal(initial.mode,"opt-in");assert.deepEqual(initial.memberIds,[a,b,c].sort());
  assert.deepEqual((await state(outsider)).memberIds,[]);checked(await vote(outsider,initial),409);
  checked(await vote(a,{...initial,memberIds:[a,b]}),409);
  assert.equal(checked(await vote(a,initial)).ownApproved,true);
  const canDevice=async(uid:string)=>checked(await api(uid,"production-group-device-admission",{expectedOwnerId:uid})).eligible;
  assert.equal(await canDevice(a),true);assert.equal(await canDevice(b),false);
  // The same names after leave/rejoin do not revive a former vote or stale UI.
  const member=(uid:string)=>({conversationId_userId:{conversationId:chosen,userId:uid}});
  await db.conversationParticipant.update({where:member(c),data:{status:"left"}});
  await db.conversationParticipant.update({where:member(c),data:{status:"active"}});
  const rejoined=await state(a);assert.ok(rejoined.rosterVersion>initial.rosterVersion);assert.equal(rejoined.ownApproved,false);
  assert.equal(await canDevice(a),false);checked(await vote(b,initial),409);
  for(const uid of [a,b,c])checked(await vote(uid,rejoined));
  assert.equal((await state(a)).mode,"ready");
  assert.equal(await db.nativeMlsProductionAccountConsent.count({where:{ownerId:{in:owners}}}),0);
  const enroll=async(owner:string):Promise<Device>=>{
    const key=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
    const sign=async(value:string)=>Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key.privateKey,Buffer.from(value))).toString("base64url");
    const bindingPublicKey=Buffer.from(await webcrypto.subtle.exportKey("raw",key.publicKey)).toString("base64url");
    const ch=checked(await api(owner,"device/challenge",{expectedOwnerId:owner,operation:"enroll",bindingPublicKey}));
    const mlsPublicKey=randomBytes(32).toString("base64url");
    const signature=await sign(JSON.stringify(["incommon:native-mls-device:v1",ch.operation,origin,owner,ch.challengeId,ch.deviceId,ch.accountUuid,ch.expiresAt,bindingPublicKey,mlsPublicKey]));
    checked(await api(owner,"device/complete",{expectedOwnerId:owner,challengeId:ch.challengeId,signature,mlsPublicKey}));
    return {owner,deviceId:ch.deviceId,accountUuid:ch.accountUuid,bindingPublicKey,mlsPublicKey,sign};
  };
  const input=(d:Device,action:string,value:object,conversationId:string=chosen)=>({expectedOwnerId:d.owner,deviceId:d.deviceId,conversationId,action,payloadDigest:hash(JSON.stringify(value))});
  const signed=async(d:Device,action:string,value:object,conversationId:string=chosen)=>{
    const query=input(d,action,value,conversationId), ch=checked(await api(d.owner,"conversation-v3/challenge",query));
    const signature=await d.sign(JSON.stringify(["incommon:native-mls-operation:v3",action,origin,d.owner,ch.challengeId,d.deviceId,conversationId,ch.expiresAt,query.payloadDigest]));
    return {...query,challengeId:ch.challengeId,signature,payload:JSON.stringify(value)};
  };
  const op=async(d:Device,action:string,value:object,conversationId:string=chosen)=>checked(await api(d.owner,"conversation-v3/execute",await signed(d,action,value,conversationId)));

  const devices=await Promise.all([a,b,c].map(enroll)), alice=devices[0]!,bob=devices[1]!,charlie=devices[2]!;
  const denied=async(d:Device,action:string,payload:object)=>{
    const x=await api(d.owner,"conversation-v3/challenge",input(d,action,payload)); assert.ok([403,404,409].includes(x.statusCode),x.body);
  };
  assert.equal((await op(alice,"status",{})).asyncSetupAvailable,undefined);
  await denied(alice,"send",{});
  const start=async(ds:Device[],previous:object|null)=>{
    const coord=ds[0]!,s=await op(coord,"request",{selectedDeviceIds:ds.map(d=>d.deviceId).sort(),receipt:randomUUID(),previous});
    const scope={generation:s.generation,groupId:s.groupId,rosterHash:s.rosterHash};
    for(const d of ds)await op(d,"consent",scope);
    for(const d of ds.slice(1)){
      const bytes=opaque(),signature=await d.sign(JSON.stringify(["incommon:native-mls-dm-keypackage:v3",origin,d.owner,d.accountUuid,d.deviceId,d.bindingPublicKey,d.mlsPublicKey,chosen,scope.groupId,scope.generation,scope.rosterHash,bytes]));
      await op(d,"publishPackage",{...scope,bytes,signature});
    }
    await op(coord,"claimPackages",scope);await op(coord,"commit",{...scope,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
    const groupStateTag=hash(randomBytes(32));for(const d of ds)await op(d,"confirm",{...scope,epoch:1,groupStateTag});
    return {scope,groupStateTag};
  };
  const first=await start(devices,null),approval=()=>({...first.scope,epoch:1,groupStateTag:first.groupStateTag,receipt:randomUUID(),expectedPlaintextWritesClosed:false,intent:"close-legacy-plaintext"});
  for(const d of [alice,bob])assert.equal((await op(d,"approveCutover",approval())).plaintextWritesClosed,false);
  await policy(false);await denied(charlie,"approveCutover",approval());
  await policy(true);assert.equal((await op(charlie,"approveCutover",approval())).plaintextWritesClosed,true);
  await policy(false);const encrypted=opaque();await op(alice,"send",{...first.scope,bytes:encrypted,receipt:randomUUID()});
  assert.ok((await op(bob,"read",{...first.scope,after:1})).events.some((e:{bytes:string})=>e.bytes===encrypted));
  const pendingCipher={...first.scope,bytes:opaque(),receipt:randomUUID()};
  const prePolicy=await signed(alice,"send",pendingCipher);
  const before=await db.nativeMlsV3Envelope.count({where:{conversationId:chosen}});
  await requireRecovery(true);
  assert.equal(checked(await api(a,"conversation-v3/challenge",input(alice,"send",pendingCipher)),409).error,"recovery_required");
  assert.equal(checked(await api(a,"conversation-v3/execute",prePolicy),409).error,"recovery_required");
  assert.equal(await db.nativeMlsV3Envelope.count({where:{conversationId:chosen}}),before);
  assert.ok((await op(charlie,"read",{...first.scope,after:1})).events.some((e:{bytes:string})=>e.bytes===encrypted));
  await requireRecovery(false);
  await assert.rejects(db.message.create({data:{senderId:a,conversationId:chosen,content:"fence must remain"}}));
  await db.conversationParticipant.update({where:member(c),data:{status:"removed"}});
  await denied(charlie,"read",first.scope);await denied(alice,"send",first.scope);
  assert.equal((await state(a)).converted,true);assert.equal((await state(a)).ownApproved,false);
  assert.equal((await db.nativeMlsV3Generation.findFirstOrThrow({where:{conversationId:chosen,generation:1}})).state,"invalidated");
  assert.equal((await db.message.findUniqueOrThrow({where:{id:old.id}})).content,"existing plain history");
  await db.conversationParticipant.create({data:{conversationId:chosen,userId:outsider,role:"member",status:"active"}});
  const changed=await state(a);assert.ok(changed.rosterVersion>rejoined.rosterVersion);assert.deepEqual(changed.memberIds,[a,b,outsider].sort());
  assert.equal(await canDevice(c),false);checked(await vote(c,changed),409);checked(await vote(a,changed),409);
  await policy(true);for(const uid of [a,b,outsider])checked(await vote(uid,changed));
  const dana=await enroll(outsider), next=await start([alice,bob,dana],first.scope);
  assert.equal(next.scope.generation,2);assert.notEqual(next.scope.groupId,first.scope.groupId);
  const stale=await api(dana.owner,"conversation-v3/execute",await signed(dana,"read",{...first.scope,after:0}));assert.equal(stale.statusCode,409);
  await denied(charlie,"read",next.scope);
  const newCipher=opaque();await op(alice,"send",{...next.scope,bytes:newCipher,receipt:randomUUID()});
  assert.ok((await op(dana,"read",{...next.scope,after:1})).events.some((e:{bytes:string})=>e.bytes===newCipher));
  const archive=await db.nativeMlsCutover.findUniqueOrThrow({where:{conversationId:chosen}});
  assert.deepEqual(archive.archiveMemberIds,[a,b,c].sort());assert.ok(!archive.archiveMemberIds.includes(outsider));
  checked(await vote(a,await state(a),"withdraw"));await denied(bob,"send",next.scope);
  await assert.rejects(db.message.create({data:{senderId:b,conversationId:chosen,content:"never fall back"}}));
});
