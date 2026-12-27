import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { uploadRouter } from "@blabber/api/routers/upload";
import { registerNativeMlsProductionLifecycle } from "./native-mls-production-lifecycle";
import { registerNativeMlsDevicePilot } from "./native-mls-device";
import { createProductionNativeMediaStore, prepareProductionFileBudget } from "./native-mls-production-files";
import { registerNativeMlsProductionMedia } from "./native-mls-media";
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
  const requireRecovery=(value:boolean)=>db.$executeRaw`UPDATE public.native_mls_account_recovery_policy SET enabled=${value} WHERE id='account-recovery-v1'`;
  t.after(async()=>{
    await Promise.all(apps.map(app=>app.close()));
    await requireRecovery(false);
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
  let duringRead:(()=>Promise<void>)|undefined;
  let duringUpload:(()=>Promise<void>)|undefined;
  let attachedFile:string|undefined;
  for(const [i,app] of apps.entries()){
    const options={db,origin,session:async()=>actors[i]!,redis:{eval:async()=>1},productionDmLifecycle:true};
    registerNativeMlsProductionLifecycle(app,options);
    registerNativeMlsDevicePilot(app,options);
    registerNativeMlsDmV3Pilot(app,{...options,cutoverEnabled:true,productionMediaEnabled:asyncSetup});
    if(asyncSetup){
      const store=createProductionNativeMediaStore(db);
      registerNativeMlsProductionMedia(app,{...options,storage:{...store,async put(...args){
        await store.put(...args);const change=duringUpload;duringUpload=undefined;await change?.();
      },async get(...args){
        const bytes=await store.get(...args);const change=duringRead;duringRead=undefined;await change?.();return bytes;
      }}});
    }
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
  const request={selectedDeviceIds:[alice.deviceId,bob.deviceId].sort(),receipt:randomUUID(),previous:null,...(asyncSetup?{asyncSetup:"async-v1"}:{})};
  const priorRequest=await signed(alice,"request",request);
  await requireRecovery(true);
  assert.equal(checked(await api(a,"conversation-v3/challenge",input(alice,"request",request)),409).error,"recovery_required");
  assert.equal(checked(await api(a,"conversation-v3/execute",priorRequest),409).error,"recovery_required");
  assert.equal(await db.nativeMlsV3Generation.count({where:{conversationId:chosen}}),0);
  assert.equal((await op(alice,"status",{})).asyncSetupAvailable,true);
  checked(await api(a,"device/list",{expectedOwnerId:a}));
  await requireRecovery(false);
  const start=await op(alice,"request",request);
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
  if(asyncSetup){
    // The existing TEXT grant does not opt either account into media. Browser
    // crypto is tested separately; this uses real signed device operations,
    // mounted HTTP boundaries and PostgreSQL BYTEA (not an in-memory store).
    const preference=(owner:string,decision?:"approve"|"withdraw")=>api(owner,"production-media-preference",{expectedOwnerId:owner,...(decision?{decision}:{})});
    // A service-wide nonstandard repeatable-read default must not turn the
    // cross-function budget into a stale snapshot protected only by a lock.
    await assert.rejects(db.$transaction(tx=>prepareProductionFileBudget(tx,64),{isolationLevel:"RepeatableRead"}),/unavailable/);
    const ciphertext=randomBytes(217), cipherDigest=hash(ciphertext);
    const reserve={...scope,epoch:1,receipt:randomUUID(),size:ciphertext.length,cipherDigest};
    function mediaSelectors(d:Device,action:string,v:object){return {...input(d,action,v),payload:JSON.stringify(v)};}
    async function mediaProof(d:Device,action:string,v:object){
      const sel=mediaSelectors(d,action,v),ch=checked(await api(d.owner,"media-v3/challenge",sel));
      return {...sel,challengeId:ch.challengeId,signature:await d.sign(JSON.stringify(["incommon:native-mls-operation:v3",action,origin,d.owner,ch.challengeId,d.deviceId,chosen,ch.expiresAt,sel.payloadDigest]))};
    }
    checked(await api(a,"media-v3/challenge",mediaSelectors(alice,"mediaReserve",reserve)),409);
    assert.deepEqual(checked(await preference(a)),{enabled:false});
    checked(await api(a,"production-media-preference",{expectedOwnerId:b,decision:"approve"}),403);
    const wrongHost=await apps[0]!.inject({method:"POST",url:base+"production-media-preference",
      headers:{host:"preview.example.test",origin,"content-type":"application/json"},payload:{expectedOwnerId:a,decision:"approve"}});
    checked(wrongHost,403);
    await db.user.update({where:{id:c},data:{suspendedUntil:new Date(Date.now()+60000)}});
    checked(await preference(c,"approve"),403);
    await db.user.update({where:{id:c},data:{suspendedUntil:null}});
    checked(await preference(a,"approve"));assert.equal((await op(alice,"status",{})).mediaV1Available,undefined);
    checked(await api(a,"media-v3/challenge",mediaSelectors(alice,"mediaReserve",reserve)),409);
    checked(await preference(b,"approve"));assert.equal((await op(alice,"status",{})).mediaV1Available,true);
    const prePolicyReservation=await mediaProof(alice,"mediaReserve",reserve);
    await requireRecovery(true);
    assert.equal(checked(await api(a,"media-v3/challenge",mediaSelectors(alice,"mediaReserve",reserve)),409).error,"recovery_required");
    assert.equal(checked(await api(a,"media-v3/reserve",prePolicyReservation),409).error,"recovery_required");
    await requireRecovery(false);
    const stale=await mediaProof(alice,"mediaReserve",reserve);
    checked(await preference(b,"withdraw"));checked(await preference(b,"approve"));
    checked(await api(a,"media-v3/reserve",stale),409); // an earlier acknowledgment cannot outlive a grant change
    // Activation after the upload's first admission but before its final
    // transaction must retire the unpublished slot, not complete it.
    const transitionReservation={...reserve,receipt:randomUUID()};
    const transition=checked(await api(a,"media-v3/reserve",await mediaProof(alice,"mediaReserve",transitionReservation)));
    const transitionPayload={...scope,epoch:1,id:transition.id,size:ciphertext.length,cipherDigest};
    const staleUpload=await mediaProof(alice,"mediaUpload",transitionPayload);
    const upload=(proof:object)=>apps[0]!.inject({method:"POST",url:base+"media-v3/upload",
      headers:{host,origin,"content-type":"application/octet-stream","content-length":String(ciphertext.length),
        "x-incommon-native-media-proof":Buffer.from(JSON.stringify(proof)).toString("base64url")},payload:ciphertext});
    await requireRecovery(true);
    assert.equal(checked(await api(a,"media-v3/challenge",mediaSelectors(alice,"mediaUpload",transitionPayload)),409).error,"recovery_required");
    assert.equal(checked(await upload(staleUpload),409).error,"recovery_required");
    await requireRecovery(false);
    duringUpload=async()=>{await requireRecovery(true);};
    assert.equal(checked(await upload(await mediaProof(alice,"mediaUpload",transitionPayload)),409).error,"recovery_required");
    assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:transition.id}})).state,"retired");
    await requireRecovery(false);
    const reserved=checked(await api(a,"media-v3/reserve",await mediaProof(alice,"mediaReserve",reserve)));
    const fileId=reserved.id as string;attachedFile=fileId;
    assert.match(fileId,/^[A-Za-z0-9_-]{43}$/);
    const fileProof=await mediaProof(alice,"mediaUpload",{...scope,epoch:1,id:fileId,size:ciphertext.length,cipherDigest});
    const uploaded=await apps[0]!.inject({method:"POST",url:base+"media-v3/upload",headers:{host,origin,"content-type":"application/octet-stream",
      "content-length":String(ciphertext.length),"x-incommon-native-media-proof":Buffer.from(JSON.stringify(fileProof)).toString("base64url")},payload:ciphertext});
    checked(uploaded);
    const event={...scope,bytes:opaque(),receipt:randomUUID(),attachmentIds:[fileId]};
    const get=(seq:number)=>({...scope,epoch:1,id:fileId,receipt:event.receipt,seq});
    const notBound=await mediaProof(bob,"mediaRead",get(2));
    checked(await api(b,"media-v3/read",notBound),404);
    const published=await op(alice,"send",event);
    assert.deepEqual(await op(alice,"send",event),published);
    const downloaded=await api(b,"media-v3/read",await mediaProof(bob,"mediaRead",get(published.seq)));
    assert.equal(downloaded.statusCode,200,downloaded.body);assert.equal(downloaded.headers["content-disposition"],"attachment");
    assert.equal(downloaded.headers["content-type"],"application/octet-stream");assert.equal(downloaded.headers["cache-control"],"private, no-store");
    assert.deepEqual(downloaded.rawPayload,ciphertext);
    await requireRecovery(true);
    const readWithoutRoot=await api(b,"media-v3/read",await mediaProof(bob,"mediaRead",get(published.seq)));
    assert.equal(readWithoutRoot.statusCode,200);assert.deepEqual(readWithoutRoot.rawPayload,ciphertext);
    await requireRecovery(false);
    const stored=await db.nativeMlsProductionFileSlotV1.findUniqueOrThrow({where:{id:fileId}});
    assert.deepEqual(Buffer.from(stored.ciphertext!),ciphertext);
    assert.equal(await db.message.count({where:{conversationId:chosen}}),1);
    const late=await mediaProof(bob,"mediaRead",get(published.seq));
    checked(await preference(a,"withdraw"));checked(await api(b,"media-v3/read",late),409);
    assert.equal((await op(bob,"status",{})).mediaV1Available,undefined);
    checked(await preference(a,"approve"));
    // Previously published data is available again only via fresh proof from
    // a currently authorized leaf; former grants cannot be replayed.
    checked(await api(b,"media-v3/read",late),409);
    const again=await api(b,"media-v3/read",await mediaProof(bob,"mediaRead",get(published.seq)));
    assert.equal(again.statusCode,200);assert.deepEqual(again.rawPayload,ciphertext);
    // A real preference change commits between DB fetch and the final access
    // check. Even an immediate reapproval cannot release this in-flight buffer.
    duringRead=async()=>{checked(await preference(a,"withdraw"));checked(await preference(a,"approve"));};
    const changed=await api(b,"media-v3/read",await mediaProof(bob,"mediaRead",get(published.seq)));
    checked(changed,404);assert.notDeepEqual(changed.rawPayload,ciphertext);
  }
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
  // A legacy rootless device cannot send new ciphertext. Existing read and
  // device management remain available, and adding a recovery key on the
  // initial verified browser enables only that owner's future writes.
  const pendingCiphertext={...scope,bytes:opaque(),receipt:randomUUID()};
  const staleSend=await signed(alice,"send",pendingCiphertext);
  const before=await db.nativeMlsV3Envelope.count({where:{conversationId:chosen}});
  await requireRecovery(true);
  assert.equal(checked(await api(a,"conversation-v3/challenge",input(alice,"send",pendingCiphertext)),409).error,"recovery_required");
  assert.equal(checked(await api(a,"conversation-v3/execute",staleSend),409).error,"recovery_required");
  assert.equal(await db.nativeMlsV3Envelope.count({where:{conversationId:chosen}}),before);
  assert.ok((await op(alice,"status",{})).plaintextWritesClosed);
  assert.ok((await op(bob,"read",{...scope,after:1})).events.some((event:{bytes:string})=>event.bytes===sent));
  const root=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  const publicKey=Buffer.from(await webcrypto.subtle.exportKey("raw",root.publicKey)).toString("base64url");
  const check=checked(await api(a,"device/challenge",{expectedOwnerId:a,operation:"check",deviceId:alice.deviceId}));
  const transcript=JSON.stringify(["incommon:native-mls-device:v1",check.operation,origin,a,check.challengeId,
    alice.deviceId,alice.accountUuid,check.expiresAt,alice.bindingPublicKey,alice.mlsPublicKey]);
  const recoveryTranscript=JSON.stringify(["incommon:native-account-recovery:v1",transcript,publicKey]);
  const rootProof=Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},root.privateKey,Buffer.from(recoveryTranscript))).toString("base64url");
  const recovery={publicKey,proof:rootProof,bindingProof:await alice.sign(recoveryTranscript)};
  checked(await api(a,"device/complete",{expectedOwnerId:a,challengeId:check.challengeId,signature:await alice.sign(transcript),recovery}));
  const permitted=opaque();
  assert.ok((await op(alice,"send",{...scope,bytes:permitted,receipt:randomUUID()})).seq>1);
  assert.ok((await op(bob,"read",{...scope,after:1})).events.some((event:{bytes:string})=>event.bytes===permitted));
  assert.equal(checked(await api(b,"conversation-v3/challenge",input(bob,"send",pendingCiphertext)),409).error,"recovery_required");
  await requireRecovery(false);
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
  if(attachedFile){
    // Membership invalidation retires attached metadata and erases actual
    // private bytes in the same DB transaction. No reaper/service is running.
    await db.conversationParticipant.delete({where:{conversationId_userId:{conversationId:chosen,userId:b}}});
    const retired=await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:attachedFile}});
    assert.equal(retired.state,"retired");assert.ok(retired.deletedAt);
    assert.equal(await db.nativeMlsProductionFileSlotV1.count({where:{id:attachedFile}}),0);
  }
});

test("versioned account-wide DM enrollment: mutual scopes, offline recipient, no invented device vote or automatic closure", {skip:!run},async t=>{
  const url=new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db=createPrismaClient({DATABASE_URL:url.href});
  const users:string[]=[randomUUID(),randomUUID(),randomUUID()], [a,b,c]=users as [string,string,string];
  const rooms=[randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID()], [chosen,sibling,mixed,racing,group]=rooms as [string,string,string,string,string];
  const sessions=new Map(users.map(uid=>[uid,randomUUID()])), apps=new Map(users.map(uid=>[uid,Fastify()]));
  const policy=(value:boolean)=>db.$executeRaw`UPDATE public.native_mls_production_enrollment_policy SET "acceptingNew"=${value} WHERE id='ordinary-dm-v1'`;
  t.after(async()=>{
    await Promise.all([...apps.values()].map(app=>app.close()));
    await policy(false);
    await db.conversation.deleteMany({where:{id:{in:rooms}}});
    await db.user.deleteMany({where:{id:{in:users}}});
    await db.$disconnect();
  });
  await db.user.createMany({data:users.map(id=>({id,name:"Synthetic account-default fixture",email:id+"@example.test"}))});
  await db.session.createMany({data:users.map(userId=>({id:sessions.get(userId)!,userId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600_000)}))});
  for(const [id,peer] of [[chosen,b],[sibling,c],[mixed,c],[racing,b]] as const)await db.conversation.create({data:{
    id,type:"dm",isPublic:false,createdById:a,participants:{create:[{userId:a,role:"owner",status:"active"},{userId:peer,role:"member",status:"active"}]},
  }});
  await db.conversation.create({data:{id:group,type:"group",isPublic:false,createdById:a,
    participants:{create:[{userId:a,role:"owner",status:"active"},{userId:b,role:"member",status:"active"}]}}});
  const old=await db.message.create({data:{conversationId:chosen,senderId:a,content:"Synthetic legacy history"}});
  for(const [userId,app] of apps)registerNativeMlsProductionLifecycle(app,{db,origin,session:async()=>({userId,sessionId:sessions.get(userId)!}),redis:{eval:async()=>1}});
  const send=(owner:string,path:string,body:object,headerOrigin=origin)=>apps.get(owner)!.inject({method:"POST",url:base+"production-"+path,headers:{origin:headerOrigin,host,"content-type":"application/json"},payload:{expectedOwnerId:owner,accountDefaultsVersion:1,...body}});
  const ok=(res:Awaited<ReturnType<typeof send>>,code=200)=>{assert.equal(res.statusCode,code,res.body);return res.json();};
  const enable=(owner:string)=>send(owner,"consent",{decision:"approve",scope:"all-private-dms-v1"});
  const prep=(owner:string,cid=chosen)=>send(owner,"prepare",{conversationId:cid});
  const countRooms=()=>db.nativeMlsProductionDmConsent.count({where:{conversationId:{in:rooms}}});
  await policy(true);
  for(const owner of users)assert.equal(ok(await send(owner,"consent",{decision:"approve"})).accountWideDm,false);
  ok(await prep(a),409);ok(await send(a,"consent",{decision:"approve",scope:"all-private-dms-v1",conversationId:chosen}),400);
  ok(await send(a,"consent",{decision:"withdraw",scope:"all-private-dms-v1"}),400);
  ok(await send(a,"consent",{decision:"approve",scope:"all-private-dms-v1",expectedOwnerId:c}),403);
  ok(await send(a,"consent",{decision:"approve",scope:"all-private-dms-v1"},"https://other.example"),403);
  await db.session.update({where:{id:sessions.get(a)!},data:{createdAt:new Date(Date.now()-3600_000)}});
  ok(await enable(a),403);
  await db.session.update({where:{id:sessions.get(a)!},data:{createdAt:new Date()}});
  // Race the last already-authorized scheduled write against activation;
  // observe an actual advisory lock waiter before allowing it to commit.
  const gotWriter=Promise.withResolvers<{id:string,pid:number}>();
  const commit=Promise.withResolvers<void>();
  const transaction=db.$transaction(async tx=>{
    const row=await tx.message.create({data:{conversationId:chosen,senderId:a,content:"Synthetic queued send",scheduledAt:new Date(Date.now()+3600_000)}});
    const [backend]=await tx.$queryRaw<{pid:number}[]>`SELECT pg_backend_pid() AS pid`;
    gotWriter.resolve({id:row.id,pid:backend!.pid});await commit.promise;
  },{timeout:10000});
  const scheduled=await Promise.race([gotWriter.promise,transaction.then(()=>{throw Error("writer ended without holding the lock");})]);
  const concurrentGrant=enable(a);
  try {
    let waiting=false;
    for(let i=0;i<150&&!waiting;i++){
      waiting=(await db.$queryRaw<{waiting:boolean}[]>`SELECT EXISTS (SELECT 1 FROM pg_locks waiter WHERE NOT waiter.granted
        AND waiter.locktype='advisory' AND ${scheduled.pid}::int=ANY(pg_blocking_pids(waiter.pid))) AS waiting`)[0]!.waiting;
      if(!waiting)await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(waiting,true,"grant and pending writer serialize on the same account lock");
  } finally {commit.resolve(); await transaction;}
  assert.equal(ok(await concurrentGrant,409).error,"pending_legacy_writes");
  assert.equal(ok(await send(a,"admission",{})).accountWideDm,false);
  await db.message.delete({where:{id:scheduled.id}});
  const expires=Date.now()+2500;
  await db.conversation.update({where:{id:chosen},data:{legacyChatUploadUntil:new Date(expires)}});
  assert.equal(ok(await enable(a),409).error,"pending_legacy_writes"); assert.equal(await db.nativeMlsAccountDefaultV1.count({where:{ownerId:a}}),0);
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,expires-Date.now()+30))); // real lease expiry; never shorten it
  // Legacy writers using stricter isolation must still work when the
  // account's standing preference has not changed. Before this revision
  // fence ordinary RR writes were accidentally denied unconditionally.
  for(const isolationLevel of ["RepeatableRead","Serializable"] as const) {
    await db.$transaction(async tx=>{
      const row=await tx.message.create({data:{conversationId:sibling,senderId:a,content:"ordinary writer at "+isolationLevel}});
      await tx.message.delete({where:{id:row.id}});
    },{isolationLevel});
  }
  const snapshotsReady=[Promise.withResolvers<void>(),Promise.withResolvers<void>()];
  const releaseSnapshots=Promise.withResolvers<void>();
  const staleIds=[randomUUID(),randomUUID()];
  const staleWriters=(["RepeatableRead","Serializable"] as const).map((isolationLevel,index)=>{
    const writer=db.$transaction(async tx=>{
      assert.equal((await tx.nativeMlsAccountDefaultFenceV1.findUniqueOrThrow({where:{ownerId:a}})).revision,0n);
      snapshotsReady[index]!.resolve();
      await releaseSnapshots.promise;
      // This snapshot contains no standing consent, and sibling has not
      // changed. Only the persistent owner fence can reject this stale write.
      await tx.message.create({data:{id:staleIds[index]!,conversationId:sibling,senderId:a,content:"stale "+isolationLevel}});
    },{isolationLevel,timeout:10000});
    void writer.catch(()=>undefined);
    return writer;
  });
  try {
    await Promise.race([
      Promise.all(snapshotsReady.map(x=>x.promise)),
      ...staleWriters.map(x=>x.then(()=>assert.fail("writer completed before activation"))),
    ]);
    assert.equal(ok(await enable(a)).accountWideDm,true);
    assert.equal((await db.nativeMlsAccountDefaultFenceV1.findUniqueOrThrow({where:{ownerId:a}})).revision,1n);
  } finally {releaseSnapshots.resolve();}
  for(const writer of staleWriters)await assert.rejects(writer,error=> {
    assert.match(String(error),/40001|serialization|write conflict/i);return true;
  });
  assert.equal(await db.message.count({where:{id:{in:staleIds}}}),0);
  assert.equal(ok(await enable(a)).accountWideDm,true); // idempotent, same scope/epoch
  assert.equal((await db.nativeMlsAccountDefaultFenceV1.findUniqueOrThrow({where:{ownerId:a}})).revision,1n);
  assert.equal(ok(await prep(a)).mode,"opt-in");
  assert.equal(await countRooms(),0); // no peer consent, not even a room marker
  await assert.rejects(db.message.create({data:{conversationId:chosen,senderId:a,content:"not even from a stale client"}}));
  await assert.rejects(db.message.create({data:{conversationId:chosen,senderId:a,content:"no new schedules",scheduledAt:new Date(Date.now()+3600_000)}}));
  await assert.rejects(db.message.updateMany({where:{conversationId:chosen,senderId:a},data:{content:"no cleartext edit"}}));
  assert.equal((await db.$queryRaw<{blocked:boolean}[]>`SELECT public.incommon_native_account_default_blocks_plaintext_v1(${chosen},${a}) AS blocked`)[0]?.blocked,true);
  await assert.rejects(uploadRouter.createCaller({db,session:{user:{id:a,username:"scopefixture"}}} as never)
    .createPresignedUpload({purpose:"chat",conversationId:chosen,contentType:"image/png",size:128}),{code:"PRECONDITION_FAILED",message:"PRECONDITION_FAILED"});
  await assert.rejects(db.messageMeta.create({data:{messageId:old.id,senderId:a,conversationId:chosen,mediaKey:"no-clear-key"}}));
  const ordinaryGroup=await db.message.create({data:{conversationId:group,senderId:a,content:"group outside this specific scope"}});
  await db.message.delete({where:{id:ordinaryGroup.id}});
  const legacy=await db.message.create({data:{conversationId:sibling,senderId:c,content:"unopted owner unaffected"}});
  await db.message.delete({where:{id:legacy.id}});
  ok(await prep(c),409);
  ok(await enable(b));
  assert.equal(ok(await send(a,"admission",{conversationId:chosen})).mode,"opt-in");
  assert.equal(await countRooms(),0); // status reads never mutate
  // Racing tabs/users cannot double-materialize. A SKIP LOCKED loser may
  // receive 409; a fresh retry uses exactly the same durable authorization.
  const raced=await Promise.all([prep(a,racing),prep(b,racing),prep(a,racing)]);
  assert.ok(raced.some(x=>x.statusCode===200)); assert.ok(raced.every(x=>[200,409].includes(x.statusCode)),raced.map(x=>x.body).join(" "));
  const stable=await db.nativeMlsProductionDmConsent.findUniqueOrThrow({where:{conversationId:racing}});
  for(const uid of [a,b])assert.equal(ok(await prep(uid,racing)).mode,"ready");
  assert.deepEqual(await db.nativeMlsProductionDmConsent.findUniqueOrThrow({where:{conversationId:racing}}),stable);
  ok(await send(b,"consent",{decision:"withdraw",conversationId:racing}));
  ok(await prep(a,racing),409);ok(await prep(b,racing),409);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:racing}})).plaintextWritesClosed,false);
  assert.equal(ok(await send(b,"admission",{})).accountWideDm,true); // room denial does not revoke account preference
  // Only the two account owners approved. Bob's authenticated session can end
  // before Alice first opens the DM; preparing it does not mint a Bob session.
  await db.session.delete({where:{id:sessions.get(b)!}});
  assert.equal(ok(await prep(a)).mode,"ready");
  const marker=await db.nativeMlsProductionDmConsent.findUniqueOrThrow({where:{conversationId:chosen}});
  assert.equal(marker.firstApprovalScope,"all-private-dms-v1");assert.equal(marker.secondApprovalScope,"all-private-dms-v1");
  assert.equal(marker.firstSessionId,sessions.get(marker.firstOwnerId));assert.equal(marker.secondSessionId,sessions.get(marker.secondOwnerId));
  assert.equal(ok(await prep(a)).mode,"ready");
  assert.equal((await db.nativeMlsProductionDmConsent.findUniqueOrThrow({where:{conversationId:chosen}})).enrolledAt?.getTime(),marker.enrolledAt?.getTime());
  assert.equal(await db.nativeMlsV3Generation.count({where:{conversationId:chosen}}),0);
  assert.equal(await db.nativeMlsCutoverApproval.count({where:{conversationId:chosen}}),0);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:chosen}})).plaintextWritesClosed,false);
  assert.equal(await db.message.count({where:{conversationId:chosen}}),1);
  await db.message.update({where:{id:old.id},data:{content:null,deletedAt:new Date()}}); // owner may erase legacy history
  await assert.rejects(db.$executeRaw`UPDATE public.native_mls_production_dm_consent SET "firstApprovalScope"=NULL WHERE "conversationId"=${chosen}`);
  ok(await send(c,"consent",{conversationId:mixed,decision:"approve"})); // mixed legacy/standing
  assert.equal(ok(await prep(a,mixed)).mode,"ready");
  const mixedBasis=await db.nativeMlsProductionDmConsent.findUniqueOrThrow({where:{conversationId:mixed}});
  assert.equal(mixedBasis.firstOwnerId===c?mixedBasis.firstApprovalScope:mixedBasis.secondApprovalScope,null);
  await policy(false);
  ok(await prep(a,sibling),409);ok(await enable(c),409);
  await policy(true);ok(await enable(c));
  await db.user.update({where:{id:c},data:{chatWhoCanMessage:"nobody"}});
  ok(await prep(a,sibling),409);assert.equal(await db.nativeMlsProductionDmConsent.count({where:{conversationId:sibling}}),0);
  await db.user.update({where:{id:c},data:{chatWhoCanMessage:"everyone"}});
  await db.blockedUser.create({data:{blockerId:c,blockedId:a}});
  ok(await prep(a,sibling),409);
  await db.blockedUser.deleteMany({where:{blockerId:c,blockedId:a}});
  ok(await send(a,"consent",{decision:"withdraw"}));
  assert.equal(ok(await send(a,"admission",{})).accountWideDm,false);
  assert.equal((await db.nativeMlsAccountDefaultFenceV1.findUniqueOrThrow({where:{ownerId:a}})).revision,2n);
  const afterWithdrawal=await db.message.create({data:{conversationId:sibling,senderId:a,content:"ordinary, never converted"}});
  await db.message.delete({where:{id:afterWithdrawal.id}});
  ok(await prep(a,sibling),409);
  ok(await send(a,"consent",{decision:"approve"}));
  assert.equal(ok(await send(a,"admission",{})).accountWideDm,false); // old default cannot revive
  ok(await enable(a));
  assert.equal((await db.nativeMlsAccountDefaultFenceV1.findUniqueOrThrow({where:{ownerId:a}})).revision,3n);
  assert.equal(ok(await send(a,"admission",{conversationId:chosen})).mode,"off"); // old room basis is retired
  ok(await prep(a),409);
  assert.equal(ok(await prep(a,sibling)).mode,"ready"); // fresh epoch, fresh basis
});
