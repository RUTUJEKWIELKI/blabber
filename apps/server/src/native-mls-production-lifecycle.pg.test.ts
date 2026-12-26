import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsProductionLifecycle } from "./native-mls-production-lifecycle";
import { registerNativeMlsDevicePilot } from "./native-mls-device";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

const run=process.env.RUN_NATIVE_MLS_CUTOVER_PG==="1";
const origin="https://www.incommon.rocks",host="www.incommon.rocks",base="/api/secure-messages/mls/";
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("base64url");
const opaque=()=>randomBytes(48).toString("base64url");
type Device={owner:string,deviceId:string,accountUuid:string,bindingPublicKey:string,mlsPublicKey:string,sign(value:string):Promise<string>};

// Synthetic opaque control-plane messages; this tests real API/database
// lifecycle and exact signed routing, not MLS cryptography or hosted TLS.
for(const asyncSetup of [false,true])test(`production DM lifecycle (async=${asyncSetup}): explicit live owners, signed closure, STOP + converted recovery and live ACL`, {skip:!run},async t=>{
  const url=new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db=createPrismaClient({DATABASE_URL:url.href});
  const owners:string[]=[randomUUID(),randomUUID(),randomUUID()], [a,b,c]=owners as [string,string,string];
  const actors=owners.map(userId=>({userId,sessionId:randomUUID()}));
  const [chosen,sibling]=[randomUUID(),randomUUID()];
  const apps=actors.map(()=>Fastify());
  const policy=(value:boolean)=>db.$executeRaw`UPDATE public.native_mls_production_enrollment_policy SET "acceptingNew"=${value} WHERE id='ordinary-dm-v1'`;
  t.after(async()=>{
    await Promise.all(apps.map(app=>app.close()));
    await policy(false);
    await db.conversation.deleteMany({where:{id:{in:[chosen,sibling]}}});
    await db.user.deleteMany({where:{id:{in:owners}}});
    await db.$disconnect();
  });
  await db.user.createMany({data:owners.map(id=>({id,name:"Synthetic native DM fixture",email:id+"@example.test"}))});
  await db.session.createMany({data:actors.map(({userId,sessionId})=>({id:sessionId,userId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+(asyncSetup?18:1)*3600_000)}))});
  for(const [id,peer] of [[chosen,b],[sibling,c]] as const)await db.conversation.create({data:{
    id,type:"dm",isPublic:false,createdById:a,participants:{create:[{userId:a,role:"owner",status:"active"},{userId:peer,role:"member",status:"active"}]},
  }});
  const old=await db.message.create({data:{conversationId:chosen,senderId:a,content:"Synthetic pre-existing history"}});
  for(const [i,app] of apps.entries()){
    const options={db,origin,session:async()=>actors[i]!,redis:{eval:async()=>1},productionDmLifecycle:true};
    registerNativeMlsProductionLifecycle(app,options);
    registerNativeMlsDevicePilot(app,options);
    registerNativeMlsDmV3Pilot(app,{...options,cutoverEnabled:true});
  }
  const api=(owner:string,path:string,body:object)=>apps[owners.indexOf(owner)]!.inject({method:"POST",url:base+path,headers:{origin,host,"content-type":"application/json"},payload:body});
  const account=(owner:string,decision="approve")=>api(owner,"production-consent",{expectedOwnerId:owner,decision});
  const consent=(owner:string,conversationId:string,decision="approve")=>api(owner,"production-consent",{expectedOwnerId:owner,conversationId,decision});
  const state=(owner:string,conversationId?:string)=>api(owner,"production-admission",{expectedOwnerId:owner,...(conversationId?{conversationId}:{})});
  const checked=(res:Awaited<ReturnType<typeof api>>,status=200)=>{assert.equal(res.statusCode,status,res.body);return res.json();};
  assert.equal(checked(await state(a,chosen)).acceptingNew,false);
  checked(await account(a),409);
  await policy(true);
  assert.equal(checked(await state(a,chosen)).mode,"opt-in");
  checked(await consent(a,chosen),409);
  for(const owner of owners)assert.equal(checked(await account(owner)).accountApproved,true);
  assert.equal(checked(await consent(a,chosen)).ownApproved,true);
  assert.equal(checked(await state(a,chosen)).peerApproved,false);
  checked(await consent(c,chosen),409);
  assert.equal(checked(await consent(b,chosen)).mode,"ready");
  assert.equal(checked(await state(a,chosen)).peerApproved,true);
  checked(await consent(a,sibling));assert.equal(checked(await consent(c,sibling)).mode,"ready");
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
  const alice=await enroll(a),bob=await enroll(b);
  const input=(d:Device,action:string,value:object,conversationId=chosen)=>({expectedOwnerId:d.owner,deviceId:d.deviceId,conversationId,action,payloadDigest:hash(JSON.stringify(value))});
  const signed=async(d:Device,action:string,value:object,conversationId=chosen)=>{
    const query=input(d,action,value,conversationId), ch=checked(await api(d.owner,"conversation-v3/challenge",query));
    const signature=await d.sign(JSON.stringify(["incommon:native-mls-operation:v3",action,origin,d.owner,ch.challengeId,d.deviceId,conversationId,ch.expiresAt,query.payloadDigest]));
    return {...query,challengeId:ch.challengeId,signature,payload:JSON.stringify(value)};
  };
  const op=async(d:Device,action:string,value:object,conversationId=chosen)=>checked(await api(d.owner,"conversation-v3/execute",await signed(d,action,value,conversationId)));
  checked(await api(a,"conversation-v3/challenge",input(alice,"send",{})),409);
  assert.equal((await op(alice,"status",{})).asyncSetupAvailable,true);
  const start=await op(alice,"request",{selectedDeviceIds:[alice.deviceId,bob.deviceId].sort(),receipt:randomUUID(),previous:null,...(asyncSetup?{asyncSetup:"async-v1"}:{})});
  assert.equal(start.asyncSetup,asyncSetup?"async-v1":undefined);
  const generation=await db.nativeMlsV3Generation.findFirstOrThrow({where:{conversationId:chosen}});
  assert.equal(generation.expiresAt.getTime()-generation.createdAt.getTime(),asyncSetup?7*86400_000:1800_000);
  const rejected=async(d:Device,action:string,value:object)=>checked(await api(d.owner,"conversation-v3/execute",await signed(d,action,value)),409);
  const scope={generation:start.generation,groupId:start.groupId,rosterHash:start.rosterHash};
  if(!asyncSetup)await op(alice,"consent",scope);
  const bytes=opaque();
  const pkgSig=await bob.sign(JSON.stringify(["incommon:native-mls-dm-keypackage:v3",origin,b,bob.accountUuid,bob.deviceId,bob.bindingPublicKey,bob.mlsPublicKey,chosen,scope.groupId,scope.generation,scope.rosterHash,bytes]));
  const until=new Date(Date.now()+12*3600_000).toISOString();
  const pub={...scope,bytes,signature:pkgSig};
  await rejected(bob,"publishPackage",{...pub,...(asyncSetup?{packageExpiresAt:until}:{})});
  await op(bob,"consent",scope);
  await rejected(bob,"publishPackage",{...pub,packageExpiresAt:new Date(Date.now()+48*3600_000).toISOString()});
  await rejected(bob,"publishPackage",{...pub,packageExpiresAt:new Date(Date.now()-1000).toISOString()});
  if(!asyncSetup)await rejected(bob,"publishPackage",{...pub,packageExpiresAt:until});
  const publication={...pub,...(asyncSetup?{packageExpiresAt:until}:{})};
  await op(bob,"publishPackage",publication);
  const stored=await db.nativeMlsV3Package.findFirstOrThrow({where:{conversationId:chosen}});
  if(asyncSetup){
    assert.equal(stored.expiresAt.toISOString(),until);
    // Retry never refreshes the package lifetime, even with a valid new
    // device signature over a different deadline.
    await rejected(bob,"publishPackage",{...pub,packageExpiresAt:new Date(Date.parse(until)+1000).toISOString()});
  }else assert.ok(stored.expiresAt.getTime()<=Date.now()+600_000);
  await op(bob,"publishPackage",publication);
  if(asyncSetup){
    await rejected(alice,"claimPackages",scope);await rejected(alice,"read",{...scope,after:0});
    await rejected(alice,"commit",{...scope,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
    // Bob has approved and deposited the package. He does not participate in
    // Alice's later consent, claim, or commit.
    await op(alice,"consent",scope);
  }
  await op(alice,"claimPackages",scope);
  await op(alice,"commit",{...scope,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
  const groupStateTag=hash(randomBytes(32));for(const d of [alice,bob])await op(d,"confirm",{...scope,epoch:1,groupStateTag});
  checked(await api(a,"conversation-v3/challenge",input(alice,"send",{})),409);
  const approval=()=>({...scope,epoch:1,groupStateTag,receipt:randomUUID(),expectedPlaintextWritesClosed:false,intent:"close-legacy-plaintext"});
  const aApproval={...approval(),...(asyncSetup?{approvalWindow:"24h"}:{})}, bApproval=approval();
  if(!asyncSetup)await rejected(alice,"approveCutover",{...aApproval,approvalWindow:"24h"});
  assert.equal((await op(alice,"approveCutover",aApproval)).plaintextWritesClosed,false);
  const firstVote=await db.nativeMlsCutoverApproval.findFirstOrThrow({where:{conversationId:chosen,deviceId:alice.deviceId}});
  if(asyncSetup){
    // Session expires before the 24h consent window. A participant who has
    // closed their browser does not need to be online, but revoking this
    // session before final closure would invalidate their pending vote.
    const live=await db.session.findUniqueOrThrow({where:{id:actors[0]!.sessionId}});
    assert.equal(firstVote.expiresAt.getTime(),live.expiresAt.getTime());
    assert.ok(firstVote.expiresAt.getTime()-firstVote.approvedAt.getTime()>17*3600_000);
  }else assert.equal(firstVote.expiresAt.getTime()-firstVote.approvedAt.getTime(),300_000);
  const final=await signed(bob,"approveCutover",bApproval);
  await policy(false);
  checked(await api(b,"conversation-v3/execute",final),409);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:chosen}})).plaintextWritesClosed,false);
  assert.equal(checked(await state(a,sibling)).acceptingNew,false);
  checked(await api(a,"conversation-v3/challenge",input(alice,"request",{},sibling)),409);
  await policy(true);
  if(asyncSetup){
    // Revocation trumps an otherwise valid long vote; a replacement session
    // must supply fresh step-up, receipt and signature. Logging out the first
    // participant does not revoke the other participant's pending intent.
    await db.session.delete({where:{id:actors[0]!.sessionId}});
    assert.equal((await op(bob,"approveCutover",bApproval)).plaintextWritesClosed,false);
    const freshId=randomUUID();actors[0]!.sessionId=freshId;
    await db.session.create({data:{id:freshId,userId:a,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600_000)}});
    await rejected(alice,"approveCutover",aApproval);
    assert.equal((await op(alice,"approveCutover",{...approval(),approvalWindow:"24h"})).plaintextWritesClosed,true);
  }else assert.equal((await op(bob,"approveCutover",bApproval)).plaintextWritesClosed,true);
  assert.equal(checked(await state(a,chosen)).mode,"active");
  await assert.rejects(db.message.create({data:{conversationId:chosen,senderId:a,content:"must never become plaintext"}}));
  assert.equal((await db.message.findUniqueOrThrow({where:{id:old.id}})).content,"Synthetic pre-existing history");
  await policy(false);
  checked(await account(a,"withdraw"));
  assert.equal(checked(await state(a,chosen)).mode,"active");
  const sent=opaque();
  assert.ok((await op(alice,"send",{...scope,bytes:sent,receipt:randomUUID()})).seq>1);
  assert.ok((await op(bob,"read",{...scope,after:1})).events.some((event:{bytes:string})=>event.bytes===sent));
  // Replacement enrollment remains possible for an owner of a converted
  // room after enrollment stops; actual successor cryptography still needs
  // separately verified roster and consent in the existing protocol.
  await enroll(a);
  checked(await api(a,"device/list",{expectedOwnerId:a}));
  checked(await api(a,"conversation-v3/challenge",input(alice,"request",{},sibling)),409);
  // Re-opt-in with a new account epoch must not revive the stale mutual
  // approvals of an unconverted sibling. Converted access is unchanged.
  await policy(true);
  assert.equal(checked(await account(a)).accountApproved,true);
  assert.deepEqual(checked(await state(a,sibling)),{
    eligible:false,mode:"off",accountApproved:false,ownApproved:false,peerApproved:false,acceptingNew:false,
  });
  checked(await consent(a,sibling),409);
  assert.equal(checked(await state(a,chosen)).mode,"active");
  await policy(false);
  await db.message.create({data:{conversationId:sibling,senderId:c,content:"Unconverted sibling remains ordinary"}});
  await db.blockedUser.create({data:{blockerId:b,blockedId:a}});
  const inaccessible=await api(a,"conversation-v3/challenge",input(alice,"read",{...scope,after:1}));
  assert.ok([403,404,409].includes(inaccessible.statusCode),inaccessible.body);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:chosen}})).plaintextWritesClosed,true);
});
