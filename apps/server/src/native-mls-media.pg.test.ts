import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDmV2Pilot, type NativeMlsV2GroupScope } from "./native-mls-dm-v2";
import { nativeMlsMediaV2PilotEnabled, nativeMlsMediaV2Store, registerNativeMlsMediaV2, sweepNativeMlsMedia } from "./native-mls-media";
import { NATIVE_MEDIA_CONTENT_TYPE, type NativeMediaStore } from "@blabber/api/lib/native-mls-attachment-storage";
const run=process.env.RUN_NATIVE_MLS_DM_PG==="1",origin="http://127.0.0.1:38339";
const textPrefix="/api/secure-messages/mls/conversation-v2/",mediaPrefix="/api/secure-messages/mls/media-v2/";
const hash=(body:string|Uint8Array)=>createHash("sha256").update(body).digest("base64url");
const opaque=()=>randomBytes(48).toString("base64url");
const deferred=()=>{let done!:()=>void;return {promise:new Promise<void>(resolve=>{done=resolve;}),done:()=>done()};};
async function device(ownerId:string,accountUuid=randomUUID(),sessionId=randomUUID()){
  const key=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  return {ownerId,accountUuid,sessionId,deviceId:randomBytes(8).toString("hex"),bindingPublicKey:Buffer.from(await webcrypto.subtle.exportKey("raw",key.publicKey)).toString("base64url"),mlsPublicKey:randomBytes(32).toString("base64url"),
    async sign(value:string){return Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key.privateKey,Buffer.from(value))).toString("base64url");}};
}
type Device=Awaited<ReturnType<typeof device>>;
const scope=(v:NativeMlsV2GroupScope)=>({generation:v.generation,groupId:v.groupId,rosterHash:v.rosterHash});

test("native media mount requires explicit loopback development flags AND separate private storage",()=>{
  const env={NODE_ENV:"test",E2EE_NATIVE_MLS_DEVICE_PILOT:"true",E2EE_NATIVE_MLS_DM_PILOT:"true",E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",E2EE_NATIVE_MLS_MEDIA_PILOT:"true",E2EE_NATIVE_MLS_WEB_ORIGIN:origin};
  assert.equal(nativeMlsMediaV2PilotEnabled(env,origin),true);
  for(const off of [{...env,NODE_ENV:"production"},{...env,VERCEL_ENV:"preview"},{...env,E2EE_NATIVE_MLS_MEDIA_PILOT:"false"},{...env,E2EE_NATIVE_MLS_DM_RESTART_PILOT:"false"}])assert.equal(nativeMlsMediaV2PilotEnabled(off,origin),false);
  assert.equal(nativeMlsMediaV2PilotEnabled(env,"https://www.incommon.rocks"),false);
  assert.equal(nativeMlsMediaV2Store(env,origin),undefined);
  assert.equal(nativeMlsMediaV2Store({...env,S3_ENDPOINT:"http://127.0.0.1:1",S3_BUCKET:"public",S3_PRIVATE_BUCKET:"public"},origin),undefined);
  assert.ok(nativeMlsMediaV2Store({...env,S3_ENDPOINT:"http://127.0.0.1:1",S3_BUCKET:"public",S3_PRIVATE_BUCKET:"synthetic-private"},origin));
});

test("real local HTTP signed v2 media binds opaque bytes atomically, rejects replay/foreign scopes and fences in-flight storage at restart",{skip:!run},async()=>{
  const url=new URL(process.env.DATABASE_URL!);assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");assert.ok(["localhost","127.0.0.1"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  // Synthetic cookie authentication and controlled private-storage substitute;
  // actual signed operation APIs, real PostgreSQL, actual HTTP octet-stream.
  const db=createPrismaClient({DATABASE_URL:url.href}),ids=[randomUUID(),randomUUID(),randomUUID()],conversationId=randomUUID();
  const a=await device(ids[0]!),b=await device(ids[1]!),c=await device(ids[2]!),replacement=await device(a.ownerId,a.accountUuid,a.sessionId);
  const files=new Map<string,Buffer>();const calls={put:0,get:0,delete:0};let holdPut:{started:ReturnType<typeof deferred>;release:ReturnType<typeof deferred>}|undefined,holdGet:typeof holdPut;
  const key=(o:{scope:object;id:string})=>JSON.stringify([o.scope,o.id]);
  const storage:NativeMediaStore={async put(o,bytes){calls.put++;assert.ok(!files.has(key(o)));files.set(key(o),Buffer.from(bytes));if(holdPut){holdPut.started.done();await holdPut.release.promise;}},
    async get(o){calls.get++;assert.ok(files.has(key(o)));const bytes=Buffer.from(files.get(key(o))!);if(holdGet){holdGet.started.done();await holdGet.release.promise;}return bytes;},
    async deleteRetired(o){calls.delete++;files.delete(key(o));}};
  const cookies=new Map<string,{userId:string;sessionId:string}>([a,b,c].map(d=>[randomUUID(),{userId:d.ownerId,sessionId:d.sessionId}]));
  const cookieFor=(d:Device)=>[...cookies].find(([,v])=>v.userId===d.ownerId)![0];
  const app=Fastify();const opts={db,origin,redis:null,session:async(req:import("fastify").FastifyRequest)=>cookies.get(req.headers.cookie??"")??null};
  registerNativeMlsDmV2Pilot(app,{...opts,mediaEnabled:true});registerNativeMlsMediaV2(app,{...opts,storage});
  let base="";
  try{
    await db.user.createMany({data:ids.map(id=>({id,name:"Native media real HTTP test",email:id+"@example.test"}))});
    await db.session.createMany({data:[a,b,c].map(d=>({id:d.sessionId,userId:d.ownerId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600000)}))});
    await db.nativeMlsIdentity.createMany({data:[a,b,c].map(d=>({ownerId:d.ownerId,accountUuid:d.accountUuid}))});
    await db.nativeMlsDevice.createMany({data:[a,b,c,replacement].map(d=>({id:d.deviceId,ownerId:d.ownerId,bindingPublicKey:d.bindingPublicKey,claimedMlsPublicKey:d.mlsPublicKey}))});
    await db.conversation.create({data:{id:conversationId,type:"dm",createdById:a.ownerId,participants:{create:[a,b].map((d,i)=>({userId:d.ownerId,status:"active",role:i?"member":"owner"}))}}});
    base=await app.listen({host:"127.0.0.1",port:0});assert.equal(new URL(base).hostname,"127.0.0.1");
    const post=(path:string,d:Device,body:object,headers:Record<string,string>={})=>fetch(base+path,{method:"POST",redirect:"error",headers:{origin,cookie:cookieFor(d),"content-type":"application/json",...headers},body:JSON.stringify(body)});
    async function signed(d:Device,prefix:string,action:string,payload:object){
      const encoded=JSON.stringify(payload),selectors={expectedOwnerId:d.ownerId,deviceId:d.deviceId,conversationId,action,payloadDigest:hash(encoded)};
      const result=await post(prefix+"challenge",d,prefix===mediaPrefix?{...selectors,payload:encoded}:selectors);assert.equal(result.status,200,action+" challenge");
      const offer=await result.json() as {challengeId:string;expiresAt:string};const transcript=JSON.stringify(["incommon:native-mls-operation:v2",action,origin,d.ownerId,offer.challengeId,d.deviceId,conversationId,offer.expiresAt,selectors.payloadDigest]);
      return {...selectors,challengeId:offer.challengeId,signature:await d.sign(transcript),payload:encoded};
    }
    async function text<T=unknown>(d:Device,action:string,payload:object,status=200){const proof=await signed(d,textPrefix,action,payload);const response=await post(textPrefix+"execute",d,proof);assert.equal(response.status,status,action+" execute");return await response.json() as T;}
    const mediaBody=(d:Device,action:string,payload:object)=>signed(d,mediaPrefix,action,payload);
    const media=(d:Device,route:string,proof:object)=>post(mediaPrefix+route,d,proof);
    const upload=(d:Device,proof:object,bytes:Buffer,headers:Record<string,string>={})=>fetch(base+mediaPrefix+"upload",{method:"POST",redirect:"error",headers:{origin,cookie:cookieFor(d),"content-type":NATIVE_MEDIA_CONTENT_TYPE,"x-incommon-native-media-proof":Buffer.from(JSON.stringify(proof)).toString("base64url"),...headers},body:Uint8Array.from(bytes)});
    async function activate(coordinator:Device,peer:Device,s:NativeMlsV2GroupScope){
      await text(coordinator,"consent",s);await text(peer,"consent",s);const bytes=opaque();
      const signature=await peer.sign(JSON.stringify(["incommon:native-mls-dm-keypackage:v2",origin,peer.ownerId,peer.accountUuid,peer.deviceId,peer.bindingPublicKey,peer.mlsPublicKey,conversationId,s.groupId,s.generation,s.rosterHash,bytes]));
      await text(peer,"publishPackage",{...s,bytes,signature});await text(coordinator,"claimPackage",s);await text(coordinator,"commit",{...s,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
      await text(coordinator,"confirm",{...s,epoch:1});await text(peer,"confirm",{...s,epoch:1});
    }
    const first=scope(await text<NativeMlsV2GroupScope>(a,"request",{peerDeviceId:b.deviceId,receipt:randomUUID(),previous:null}));
    const s={...first,epoch:1},bytes=randomBytes(149),reserveData={...s,receipt:randomUUID(),size:bytes.length,cipherDigest:hash(bytes)};
    const selectors={expectedOwnerId:a.ownerId,deviceId:a.deviceId,conversationId,action:"mediaReserve",payloadDigest:hash(JSON.stringify(reserveData)),payload:JSON.stringify(reserveData)};
    assert.equal((await post(mediaPrefix+"challenge",a,selectors)).status,409,"pending not active");
    await activate(a,b,first);
    assert.equal((await post(mediaPrefix+"challenge",a,selectors,{origin:"https://foreign.invalid"})).status,403);
    assert.equal((await post(mediaPrefix+"challenge",c,{...selectors,deviceId:c.deviceId,expectedOwnerId:c.ownerId})).status,404);
    const reserveProof=await mediaBody(a,"mediaReserve",reserveData),reserved=await media(a,"reserve",reserveProof);assert.equal(reserved.status,200);
    const {id}=await reserved.json() as {id:string};assert.match(id,/^[A-Za-z0-9_-]{43}$/);assert.equal((await media(a,"reserve",reserveProof)).status,409,"nonce replay");
    const retry=await media(a,"reserve",await mediaBody(a,"mediaReserve",reserveData));assert.equal(retry.status,200);assert.deepEqual(await retry.json(),{id});
    const uploadData={...s,id,size:bytes.length,cipherDigest:hash(bytes)},uploadProof=await mediaBody(a,"mediaUpload",uploadData);
    assert.equal((await upload(a,uploadProof,randomBytes(bytes.length))).status,400);assert.equal(calls.put,0);
    assert.equal((await upload(a,uploadProof,bytes,{"content-disposition":"attachment; filename=hidden.svg"})).status,400);assert.equal(calls.put,0);
    const uploaded=await upload(a,uploadProof,bytes);assert.equal(uploaded.status,200);assert.deepEqual(await uploaded.json(),{id});assert.equal(calls.put,1);
    assert.equal((await upload(a,uploadProof,bytes)).status,409);assert.equal(calls.put,1);
    const repeated=await upload(a,await mediaBody(a,"mediaUpload",uploadData),bytes);assert.equal(repeated.status,200);assert.equal(calls.put,1,"upload acknowledgement retry is not another PUT");
    const event={...first,receipt:randomUUID(),bytes:opaque(),attachmentIds:[id]},readData={...s,id,receipt:event.receipt,seq:2};
    assert.equal((await media(b,"read",await mediaBody(b,"mediaRead",readData))).status,404,"complete is not attached");assert.equal(calls.get,0);
    await text(b,"send",{...event,receipt:randomUUID()},409);
    const ack=await text(a,"send",event);assert.deepEqual(ack,{seq:2});assert.deepEqual(await text(a,"send",event),ack);
    await text(a,"send",{...first,receipt:event.receipt,bytes:event.bytes},409);
    const visible=(await text<{events:{attachmentIds?:string[]}[]}>(b,"read",{...first,after:1})).events;assert.equal(visible.length,1);assert.deepEqual(visible[0]!.attachmentIds,[id]);
    const received=await media(b,"read",await mediaBody(b,"mediaRead",readData));assert.equal(received.status,200);assert.equal(received.headers.get("content-type"),NATIVE_MEDIA_CONTENT_TYPE);assert.equal(received.headers.get("content-disposition"),"attachment");assert.equal(received.headers.get("cache-control"),"private, no-store");assert.deepEqual(Buffer.from(await received.arrayBuffer()),bytes);
    const priorGets=calls.get;assert.equal((await media(b,"read",await mediaBody(b,"mediaRead",{...readData,receipt:randomUUID()}))).status,404);assert.equal(calls.get,priorGets);
    // Freeze a PUT and a GET outside the DB lock. Rotation must proceed,
    // revoke the old row, and deny both late operations.
    const nextBytes=randomBytes(77),nextReserve={...s,receipt:randomUUID(),size:nextBytes.length,cipherDigest:hash(nextBytes)};
    const rr=await media(a,"reserve",await mediaBody(a,"mediaReserve",nextReserve));assert.equal(rr.status,200);const nextId=(await rr.json() as {id:string}).id;
    holdPut={started:deferred(),release:deferred()};holdGet={started:deferred(),release:deferred()};
    const [pProof,gProof]=await Promise.all([mediaBody(a,"mediaUpload",{...s,id:nextId,size:nextBytes.length,cipherDigest:hash(nextBytes)}),mediaBody(b,"mediaRead",readData)]);
    const pendingPut=upload(a,pProof,nextBytes),pendingGet=media(b,"read",gProof);
    await Promise.race([Promise.all([holdPut.started.promise,holdGet.started.promise]),pendingPut.then(()=>{throw Error("expected held put");}),pendingGet.then(()=>{throw Error("expected held get");})]);
    await db.nativeMlsDevice.update({where:{id:a.deviceId},data:{revokedAt:new Date()}});
    const second=scope(await text<NativeMlsV2GroupScope>(replacement,"request",{peerDeviceId:b.deviceId,receipt:randomUUID(),previous:first}));
    await activate(replacement,b,second);
    holdPut.release.done();holdGet.release.done();holdPut=undefined;holdGet=undefined;
    for(const result of await Promise.all([pendingPut,pendingGet])){assert.ok([404,409].includes(result.status));assert.match(result.headers.get("content-type")??"",/^application\/json/);}
    const retired=await db.nativeMlsMediaObject.findMany({where:{id:{in:[id,nextId]}}});assert.equal(retired.length,2);assert.ok(retired.every(row=>row.state==="retired"&&row.retiredAt&&row.purgeAfter&&row.deletedAt===null));
    const s2={...second,epoch:1};const secondRead={...s2,id,receipt:event.receipt,seq:2};
    const blocked=await media(b,"read",await mediaBody(b,"mediaRead",secondRead));assert.equal(blocked.status,404);
    assert.equal((await sweepNativeMlsMedia(db,storage)).picked,0,"do not delete an uncertain late PUT before delayed GC");
    // Create an independent aged retired reservation in the synthetic DB to
    // exercise physical cleanup without sleeping ten minutes.
    const agedBytes=randomBytes(21),agedData={...s2,receipt:randomUUID(),size:agedBytes.length,cipherDigest:hash(agedBytes)};
    const aged=(await (await media(b,"reserve",await mediaBody(b,"mediaReserve",agedData))).json() as {id:string}).id;
    const saved=await upload(b,await mediaBody(b,"mediaUpload",{...s2,id:aged,size:agedBytes.length,cipherDigest:hash(agedBytes)}),agedBytes);assert.equal(saved.status,200);
    await db.$executeRaw`UPDATE "native_mls_media_object" SET state='retired',"retiredAt"=(clock_timestamp() AT TIME ZONE 'UTC')-interval '11 minutes',"purgeAfter"=(clock_timestamp() AT TIME ZONE 'UTC')-interval '1 minute' WHERE id=${aged}`;
    assert.deepEqual(await sweepNativeMlsMedia(db,storage),{picked:1,failed:0});assert.equal(calls.delete,1);
    assert.ok((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:aged}})).deletedAt);
    assert.ok(await db.nativeMlsMediaObject.count({where:{conversationId}})>=3,"cleanup preserves durable tombstones");
  }finally{holdPut?.release.done();holdGet?.release.done();await app.close();await db.conversation.deleteMany({where:{id:conversationId}});await db.user.deleteMany({where:{id:{in:ids}}});await db.$disconnect();}
});
