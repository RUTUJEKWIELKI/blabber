import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import Fastify, { type FastifyRequest } from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDmV2Pilot, type NativeMlsV2GroupScope } from "./native-mls-dm-v2";
import { registerNativeMlsDmV3Pilot, type NativeMlsV3GroupScope } from "./native-mls-dm-v3";
import { nativeMlsMediaV3PilotEnabled, nativeMlsMediaV3Store, registerNativeMlsMediaV2, registerNativeMlsMediaV3 } from "./native-mls-media";
import { NATIVE_MEDIA_CONTENT_TYPE, type NativeMediaStore } from "@blabber/api/lib/native-mls-attachment-storage";

// Transport-only synthetic opaque fixtures, on explicitly disposable PostgreSQL.
// Real MLS group text/media encryption is exercised in the browser fixture.
const run=process.env.RUN_NATIVE_MLS_DM_PG==="1",origin="http://127.0.0.1:38341";
const hash=(value:string|Uint8Array)=>createHash("sha256").update(value).digest("base64url");
const opaque=()=>randomBytes(48).toString("base64url");
const deferred=()=>{let complete!:()=>void;return {promise:new Promise<void>(resolve=>{complete=resolve;}),complete:()=>complete()};};
const prefix=(protocol:2|3,media:boolean)=>`/api/secure-messages/mls/${media?"media":"conversation"}-v${protocol}/`;
async function device(ownerId:string,accountUuid=randomUUID(),sessionId=randomUUID()){
  const keys=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  return {ownerId,accountUuid,sessionId,deviceId:randomBytes(8).toString("hex"),bindingPublicKey:Buffer.from(await webcrypto.subtle.exportKey("raw",keys.publicKey)).toString("base64url"),mlsPublicKey:randomBytes(32).toString("base64url"),
    async sign(value:string){return Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},keys.privateKey,Buffer.from(value))).toString("base64url");}};
}
type Device=Awaited<ReturnType<typeof device>>;
type Scope=NativeMlsV3GroupScope;
const scope=(value:Scope)=>({generation:value.generation,groupId:value.groupId,rosterHash:value.rosterHash});

test("group media requires all local native flags and explicit private storage",()=>{
  const env={NODE_ENV:"test",E2EE_NATIVE_MLS_DEVICE_PILOT:"true",E2EE_NATIVE_MLS_DM_PILOT:"true",E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",
    E2EE_NATIVE_MLS_GROUP_PILOT:"true",E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"true",E2EE_NATIVE_MLS_WEB_ORIGIN:origin};
  assert.equal(nativeMlsMediaV3PilotEnabled(env,origin),true);
  for(const off of [{...env,NODE_ENV:"production"},{...env,VERCEL_ENV:"preview"},{...env,E2EE_NATIVE_MLS_GROUP_PILOT:"false"},{...env,E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT:"false"}])assert.equal(nativeMlsMediaV3PilotEnabled(off,origin),false);
  assert.equal(nativeMlsMediaV3Store(env,origin),undefined);
  assert.equal(nativeMlsMediaV3Store({...env,S3_ENDPOINT:"http://127.0.0.1:1",S3_BUCKET:"public",S3_PRIVATE_BUCKET:"public"},origin),undefined);
  assert.ok(nativeMlsMediaV3Store({...env,S3_ENDPOINT:"http://127.0.0.1:1",S3_BUCKET:"public",S3_PRIVATE_BUCKET:"synthetic-private"},origin));
});

test("v2 to v3 native media transition retires old storage and enforces exact selected-device group scope",{skip:!run,timeout:60000},async()=>{
  const url=new URL(process.env.DATABASE_URL!);assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");assert.ok(["localhost","127.0.0.1"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db=createPrismaClient({DATABASE_URL:url.href}),conversationId=randomUUID(),owners=[randomUUID(),randomUUID()];
  const a=await device(owners[0]!),b=await device(owners[1]!),second=await device(a.ownerId,a.accountUuid,a.sessionId),unselected=await device(b.ownerId,b.accountUuid,b.sessionId);
  const devices=[a,b,second,unselected],cookies=new Map<string,{userId:string;sessionId:string}>([a,b].map(d=>[randomUUID(),{userId:d.ownerId,sessionId:d.sessionId}]));
  const cookieFor=(d:Device)=>[...cookies].find(([,v])=>v.userId===d.ownerId)![0];
  const objects=new Map<string,Buffer>();const calls={put:0,get:0};let hold:{started:ReturnType<typeof deferred>;release:ReturnType<typeof deferred>}|undefined;
  let holdPut:typeof hold,holdOwnerRelease:ReturnType<typeof deferred>|undefined;
  const key=(o:{scope:object;id:string})=>JSON.stringify([o.scope,o.id]);
  const storage:NativeMediaStore={async put(o,bytes){calls.put++;assert.ok(!objects.has(key(o)));objects.set(key(o),Buffer.from(bytes));if(holdPut){holdPut.started.complete();await holdPut.release.promise;}},
    async get(o){calls.get++;assert.ok(objects.has(key(o)));const bytes=Buffer.from(objects.get(key(o))!);if(hold){hold.started.complete();await hold.release.promise;}return bytes;},
    async deleteRetired(o){objects.delete(key(o));}};
  const app=Fastify();const opts={db,origin,redis:null,session:async(req:FastifyRequest)=>cookies.get(req.headers.cookie??"")??null};
  registerNativeMlsDmV2Pilot(app,{...opts,mediaEnabled:true});registerNativeMlsDmV3Pilot(app,{...opts,mediaEnabled:true});
  registerNativeMlsMediaV2(app,{...opts,storage});registerNativeMlsMediaV3(app,{...opts,storage});
  try{
    await db.user.createMany({data:owners.map(id=>({id,name:"Native group media transport fixture",email:id+"@example.test"}))});
    await db.session.createMany({data:[a,b].map(d=>({id:d.sessionId,userId:d.ownerId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600000)}))});
    await db.nativeMlsIdentity.createMany({data:[a,b].map(d=>({ownerId:d.ownerId,accountUuid:d.accountUuid}))});
    await db.nativeMlsDevice.createMany({data:devices.map(d=>({id:d.deviceId,ownerId:d.ownerId,bindingPublicKey:d.bindingPublicKey,claimedMlsPublicKey:d.mlsPublicKey}))});
    await db.conversation.create({data:{id:conversationId,type:"dm",createdById:a.ownerId,participants:{create:[a,b].map((d,i)=>({userId:d.ownerId,status:"active",role:i?"member":"owner"}))}}});
    const base=await app.listen({host:"127.0.0.1",port:0});assert.equal(new URL(base).hostname,"127.0.0.1");
    const post=(path:string,d:Device,body:object)=>fetch(base+path,{method:"POST",redirect:"error",headers:{origin,cookie:cookieFor(d),"content-type":"application/json"},body:JSON.stringify(body)});
    function selectors(d:Device,action:string,payload:object){const encoded=JSON.stringify(payload);return {expectedOwnerId:d.ownerId,deviceId:d.deviceId,conversationId,action,payloadDigest:hash(encoded),payload:encoded};}
    async function signed(d:Device,protocol:2|3,media:boolean,action:string,payload:object){
      const body=selectors(d,action,payload),{payload:encoded,...textSelectors}=body;
      const response=await post(prefix(protocol,media)+"challenge",d,media?body:textSelectors);assert.equal(response.status,200,action+" challenge: "+(response.ok?"":await response.text()));
      const offer=await response.json() as {challengeId:string;expiresAt:string};
      const transcript=JSON.stringify([`incommon:native-mls-operation:v${protocol}`,action,origin,d.ownerId,offer.challengeId,d.deviceId,conversationId,offer.expiresAt,body.payloadDigest]);
      return {...textSelectors,challengeId:offer.challengeId,signature:await d.sign(transcript),payload:encoded};
    }
    async function text<T=unknown>(d:Device,protocol:2|3,action:string,payload:object,status=200){
      const reply=await post(prefix(protocol,false)+"execute",d,await signed(d,protocol,false,action,payload));
      const json=await reply.json();assert.equal(reply.status,status,`${action}: ${JSON.stringify(json)}`);return json as T;
    }
    const action=(d:Device,protocol:2|3,route:string,body:object)=>post(prefix(protocol,true)+route,d,body);
    const media=(d:Device,protocol:2|3,route:"reserve"|"read",payload:object)=>signed(d,protocol,true,route==="reserve"?"mediaReserve":"mediaRead",payload).then(proof=>action(d,protocol,route,proof));
    async function upload(d:Device,protocol:2|3,s:Scope,id:string,bytes:Buffer){
      const proof=await signed(d,protocol,true,"mediaUpload",{...s,epoch:1,id,size:bytes.length,cipherDigest:hash(bytes)});
      return fetch(base+prefix(protocol,true)+"upload",{method:"POST",redirect:"error",headers:{origin,cookie:cookieFor(d),"content-type":NATIVE_MEDIA_CONTENT_TYPE,"x-incommon-native-media-proof":Buffer.from(JSON.stringify(proof)).toString("base64url")},body:Uint8Array.from(bytes)});
    }
    // Hold the user row across post-storage reauthorization. The storage
    // callback is released only AFTER the competing lock is held, so the first
    // exact admission cannot obtain it. No storage operation may repeat.
    async function contendAfterStorage(kind:"put"|"get",ownerId:string,start:()=>Promise<Response>,sustained=false){
      const barrier={started:deferred(),release:deferred()};
      if(kind==="put")holdPut=barrier;else hold=barrier;
      const response=start();
      await Promise.race([barrier.started.promise,response.then(()=>{throw Error("storage did not reach contention barrier");})]);
      const locked=deferred(),ownerRelease=deferred();holdOwnerRelease=ownerRelease;
      const tx=db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM "user" WHERE id=${ownerId} FOR UPDATE`;
        locked.complete();barrier.release.complete();
        await ownerRelease.promise;
      },{maxWait:3000,timeout:5000});
      await Promise.race([locked.promise,tx.then(()=>{throw Error("owner lock was not acquired");})]);
      try{
        if(!sustained){
          // The old immediate-fail implementation responds 409 during this
          // window rather than reconciling; permanent contention stays denied.
          assert.equal(await Promise.race([delay(150).then(()=>true),response.then(()=>false)]),true,"transient lock must not discard an already transferred object");
          ownerRelease.complete();await tx;
          return await response;
        }
        const denied=await response;
        assert.equal(denied.status,409);
        assert.deepEqual(await denied.json(),{error:"retry_required"});
        return denied;
      }finally{ownerRelease.complete();await tx;holdOwnerRelease=undefined;holdPut=undefined;hold=undefined;}
    }
    async function activate(protocol:2|3,coordinator:Device,others:Device[],s:Scope){
      for(const d of [coordinator,...others])await text(d,protocol,"consent",s);
      for(const d of others){const bytes=opaque();const signature=await d.sign(JSON.stringify([`incommon:native-mls-dm-keypackage:v${protocol}`,origin,d.ownerId,d.accountUuid,d.deviceId,d.bindingPublicKey,d.mlsPublicKey,conversationId,s.groupId,s.generation,s.rosterHash,bytes]));await text(d,protocol,"publishPackage",{...s,bytes,signature});}
      await text(coordinator,protocol,protocol===2?"claimPackage":"claimPackages",s);
      await text(coordinator,protocol,"commit",{...s,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
      const groupStateTag=randomBytes(32).toString("base64url");
      for(const d of [coordinator,...others])await text(d,protocol,"confirm",{...s,epoch:1,...(protocol===3?{groupStateTag}:{})});
    }
    const first=scope(await text<NativeMlsV2GroupScope>(a,2,"request",{peerDeviceId:b.deviceId,receipt:randomUUID(),previous:null}));
    await activate(2,a,[b],first);
    const bytes=randomBytes(101),oldReservation={...first,epoch:1,receipt:randomUUID(),size:bytes.length,cipherDigest:hash(bytes)};
    const reserved=await media(a,2,"reserve",oldReservation);assert.equal(reserved.status,200);const old=(await reserved.json() as {id:string}).id;
    assert.equal((await upload(a,2,first,old,bytes)).status,200);
    const oldEvent={...first,receipt:randomUUID(),bytes:opaque(),attachmentIds:[old]};assert.deepEqual(await text(a,2,"send",oldEvent),{seq:2});
    const oldRead={...first,epoch:1,id:old,receipt:oldEvent.receipt,seq:2};
    const oldProof=await signed(b,2,true,"mediaRead",oldRead),unusedOldProof=await signed(b,2,true,"mediaRead",oldRead);
    hold={started:deferred(),release:deferred()};const held=action(b,2,"read",oldProof);
    await Promise.race([hold.started.promise,held.then(()=>{throw Error("expected held old group storage read");})]);
    const initial=await text<{restartFrom:Scope}>(a,3,"status",{});assert.deepEqual(initial.restartFrom,first);
    const next=scope(await text<Scope>(a,3,"request",{selectedDeviceIds:[a.deviceId,b.deviceId,second.deviceId].sort(),receipt:randomUUID(),previous:first}));
    assert.equal(next.generation,first.generation+1);assert.notEqual(next.groupId,first.groupId);
    assert.equal((await db.nativeMlsDmV2Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:first.generation}}})).state,"invalidated");
    assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:old}})).state,"retired");
    await activate(3,a,[second,b],next);
    hold.release.complete();hold=undefined;assert.ok([404,409].includes((await held).status),"released read from retired V2 group fails closed");
    assert.equal((await action(b,2,"read",unusedOldProof)).status,404,"unused proof from prior route does not authorize media");
    const before=calls.get;assert.equal((await media(b,3,"read",{...next,epoch:1,id:old,receipt:oldEvent.receipt,seq:2})).status,404);assert.equal(calls.get,before);
    assert.equal((await media(a,3,"reserve",{...oldReservation,...next})).status,409,"cross-version reservation receipt cannot be rebound");
    await text(a,3,"send",{...next,receipt:randomUUID(),bytes:opaque(),attachmentIds:[old]},409);
    assert.equal((await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:next.generation}}})).seq,1,"failed old ID bind rolls back event and sequence");
    const freshBytes=randomBytes(138),reservation={...next,epoch:1,receipt:randomUUID(),size:freshBytes.length,cipherDigest:hash(freshBytes)};
    const newReserve=await media(second,3,"reserve",reservation);assert.equal(newReserve.status,200);const fresh=(await newReserve.json() as {id:string}).id;
    // Non-key owner locking admits benign FK KEY SHARE transactions but still
    // excludes an actual owner/privacy mutation. Verify compatibility on the
    // real V3 challenge+signed status while the key-share lease remains held.
    await db.$transaction(async tx=>{
      await tx.$queryRaw`SELECT id FROM "user" WHERE id=${b.ownerId} FOR KEY SHARE`;
      const state=await text<{state:string}>(a,3,"status",{});assert.equal(state.state,"active");
    },{maxWait:3000,timeout:5000});
    const putsBefore=calls.put;
    assert.equal((await contendAfterStorage("put",b.ownerId,()=>upload(second,3,next,fresh,freshBytes))).status,200);
    assert.equal(calls.put,putsBefore+1,"already transferred opaque bytes are not PUT again");
    assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:fresh}})).state,"complete");

    const event={...next,receipt:randomUUID(),bytes:opaque(),attachmentIds:[fresh]};const readData={...next,epoch:1,id:fresh,receipt:event.receipt,seq:2};
    assert.equal((await media(b,3,"read",readData)).status,404,"complete but unattached is not published");
    assert.deepEqual(await text(second,3,"send",event),{seq:2});assert.deepEqual(await text(second,3,"send",event),{seq:2});
    await text(second,3,"send",{...event,attachmentIds:[]},409);
    const visible=(await text<{events:{attachmentIds?:string[]}[]}>(a,3,"read",{...next,after:1})).events;assert.equal(visible.length,1);assert.deepEqual(visible[0]!.attachmentIds,[fresh]);
    for(const d of [a,b]){
      const getsBefore=calls.get;
      const received=d===a?await contendAfterStorage("get",b.ownerId,()=>media(d,3,"read",readData)):await media(d,3,"read",readData);
      assert.equal(received.status,200);assert.equal(received.headers.get("content-type"),NATIVE_MEDIA_CONTENT_TYPE);assert.deepEqual(Buffer.from(await received.arrayBuffer()),freshBytes);assert.equal(calls.get,getsBefore+1);
    }
    // A longer owner lock is bounded and fail-closed. It may discard the
    // uploading opaque object, but must never publish an envelope or retry PUT.
    const extraBytes=randomBytes(139),extraReserve=await media(second,3,"reserve",{...next,epoch:1,receipt:randomUUID(),size:extraBytes.length,cipherDigest:hash(extraBytes)});
    assert.equal(extraReserve.status,200);const extra=(await extraReserve.json() as {id:string}).id;
    const extraPuts=calls.put;
    await contendAfterStorage("put",b.ownerId,()=>upload(second,3,next,extra,extraBytes),true);
    assert.equal(calls.put,extraPuts+1);
    assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:extra}})).state,"retired");
    assert.equal((await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:next.generation}}})).seq,2);
    const reads=calls.get;
    assert.equal((await post(prefix(3,true)+"challenge",unselected,selectors(unselected,"mediaRead",readData))).status,404,"unselected same-owner device denied");assert.equal(calls.get,reads);
    assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:fresh}})).protocol,3);
    const previouslyValid=await signed(b,3,true,"mediaRead",readData);
    await db.nativeMlsDevice.update({where:{id:second.deviceId},data:{revokedAt:new Date()}});
    assert.equal((await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:next.generation}}})).state,"invalidated");
    assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:fresh}})).state,"retired");
    assert.equal((await action(b,3,"read",previouslyValid)).status,404);assert.equal(calls.get,reads);
  }finally{hold?.release.complete();holdPut?.release.complete();holdOwnerRelease?.complete();await app.close();await db.conversation.deleteMany({where:{id:conversationId}});await db.user.deleteMany({where:{id:{in:owners}}});await db.$disconnect();}
});
