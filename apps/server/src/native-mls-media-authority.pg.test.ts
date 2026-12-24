import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { createPrismaClient } from "@blabber/db";
import { lockNativeMlsV2Scope, registerNativeMlsDmV2Pilot, requireCurrentNativeMlsV2Media, type NativeMlsV2GroupScope } from "./native-mls-dm-v2";
import { beginNativeMediaAuthorityFixture, type MediaAdmission } from "../test/native-mls-media-authority-fixture";

// Real signed native v2 control plane and disposable PostgreSQL state, with
// synthetic ciphertext and an UNMOUNTED media-only fixture table/adapter.
// This is not a production media ACL, proof endpoint, or browser MLS test.
const run = process.env.RUN_NATIVE_MLS_DM_PG === "1";
const origin="http://127.0.0.1:38329", prefix="/api/secure-messages/mls/conversation-v2/";
const hash=(value:string)=>createHash("sha256").update(value).digest("base64url");
const opaque=()=>randomBytes(48).toString("base64url");
async function device(ownerId:string,accountUuid=randomUUID(),sessionId=randomUUID()) {
  const keys=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  return { ownerId,accountUuid,sessionId,deviceId:randomBytes(8).toString("hex"),
    bindingPublicKey:Buffer.from(await webcrypto.subtle.exportKey("raw",keys.publicKey)).toString("base64url"),mlsPublicKey:randomBytes(32).toString("base64url"),
    async sign(value:string){return Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},keys.privateKey,Buffer.from(value))).toString("base64url");} };
}
type Device=Awaited<ReturnType<typeof device>>;
const scope=(v:NativeMlsV2GroupScope):NativeMlsV2GroupScope=>({generation:v.generation,groupId:v.groupId,rosterHash:v.rosterHash});

test("native media reservation authority fences a real v2 generation restart and never serves stale or cross-roster bytes",{skip:!run},async()=>{
  const url=new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db=createPrismaClient({DATABASE_URL:url.href}), ids=[randomUUID(),randomUUID(),randomUUID()],conversationId=randomUUID();
  const a=await device(ids[0]!),b=await device(ids[1]!),c=await device(ids[2]!);const replacement=await device(a.ownerId,a.accountUuid,a.sessionId);
  const apps=new Map<string,FastifyInstance>();let media:Awaited<ReturnType<typeof beginNativeMediaAuthorityFixture>>|undefined;
  try {
    await db.user.createMany({data:ids.map(id=>({id,name:"Native media scope fixture",email:id+"@example.test"}))});
    await db.session.createMany({data:[a,b,c].map(d=>({id:d.sessionId,userId:d.ownerId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600000)}))});
    await db.nativeMlsIdentity.createMany({data:[a,b,c].map(d=>({ownerId:d.ownerId,accountUuid:d.accountUuid}))});
    await db.nativeMlsDevice.createMany({data:[a,b,c,replacement].map(d=>({id:d.deviceId,ownerId:d.ownerId,bindingPublicKey:d.bindingPublicKey,claimedMlsPublicKey:d.mlsPublicKey}))});
    await db.conversation.create({data:{id:conversationId,type:"dm",createdById:a.ownerId,participants:{create:[a,b].map((d,index)=>({userId:d.ownerId,status:"active",role:index?"member":"owner"}))}}});
    for(const d of [a,b,c]){
      const app=Fastify();apps.set(d.ownerId,app);registerNativeMlsDmV2Pilot(app,{db,origin,redis:null,session:async()=>({userId:d.ownerId,sessionId:d.sessionId})});
    }
    function api(d:Device,route:string,payload:object){return apps.get(d.ownerId)!.inject({method:"POST",url:prefix+route,headers:{origin,"content-type":"application/json"},payload});}
    async function call(d:Device,action:string,payload:object,expected=200){
      const encoded=JSON.stringify(payload),input={expectedOwnerId:d.ownerId,deviceId:d.deviceId,conversationId,action,payloadDigest:hash(encoded)};
      const challenge=await api(d,"challenge",input);assert.equal(challenge.statusCode,200,action+" challenge: "+challenge.body);
      const offer=challenge.json();const transcript=JSON.stringify(["incommon:native-mls-operation:v2",action,origin,d.ownerId,offer.challengeId,d.deviceId,conversationId,offer.expiresAt,input.payloadDigest]);
      const response=await api(d,"execute",{...input,challengeId:offer.challengeId,signature:await d.sign(transcript),payload:encoded});
      assert.equal(response.statusCode,expected,action+" execute: "+response.body);assert.equal(response.headers["cache-control"],"private, no-store");
      if(expected!==200)await db.nativeMlsDmV2Challenge.deleteMany({where:{id:offer.challengeId}});
      return response.json();
    }
    const admit:MediaAdmission=async(tx,actor,wanted)=>{
      assert.equal(wanted.epoch,1);
      const current=await lockNativeMlsV2Scope(tx,{userId:actor.ownerId,sessionId:actor.sessionId},actor.deviceId,wanted.conversationId,origin);
      const granted=await requireCurrentNativeMlsV2Media(tx,current,{generation:wanted.generation,groupId:wanted.groupId,rosterHash:wanted.rosterHash,epoch:1});
      assert.equal(granted.ownerId,actor.ownerId);assert.equal(granted.deviceId,actor.deviceId);assert.equal(granted.conversationId,wanted.conversationId);
    };
    async function activate(coordinator:Device,peer:Device,s:NativeMlsV2GroupScope){
      // Neither pending consent nor a quarantined MLS commit grants attachment access.
      const check=()=>db.$transaction(tx=>admit(tx,coordinator,{conversationId,...s,epoch:1}));
      await assert.rejects(check());
      await call(coordinator,"consent",s);await call(peer,"consent",s);
      const bytes=opaque(),signature=await peer.sign(JSON.stringify(["incommon:native-mls-dm-keypackage:v2",origin,peer.ownerId,peer.accountUuid,peer.deviceId,peer.bindingPublicKey,peer.mlsPublicKey,conversationId,s.groupId,s.generation,s.rosterHash,bytes]));
      await call(peer,"publishPackage",{...s,bytes,signature});await call(coordinator,"claimPackage",s);
      await call(coordinator,"commit",{...s,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
      await assert.rejects(check());await call(coordinator,"confirm",{...s,epoch:1});await assert.rejects(check());
      await call(peer,"confirm",{...s,epoch:1});await check();
      const receipt=randomUUID();await call(coordinator,"send",{...s,receipt,bytes:opaque()});return receipt;
    }
    const first=scope(await call(a,"request",{peerDeviceId:b.deviceId,receipt:randomUUID(),previous:null}));
    const firstReceipt=await activate(a,b,first);
    // There is no mounted native media API nor a body-field exemption in
    // plain native text delivery. Such data must only be inside actual MLS.
    assert.equal((await api(a,"media/reserve",{...first})).statusCode,404);
    assert.equal((await api(a,"media/download",{...first})).statusCode,404);
    const count=await db.nativeMlsDmV2Envelope.count({where:{conversationId,generation:first.generation}});
    await call(a,"send",{...first,receipt:randomUUID(),bytes:opaque(),attachment:{name:"private.txt",url:"https://invalid.example/private",mime:"text/plain"}},400);
    assert.equal(await db.nativeMlsDmV2Envelope.count({where:{conversationId,generation:first.generation}}),count);
    media=await beginNativeMediaAuthorityFixture({db,admit,conversationId,first,uploader:a,recipient:b,outsider:c,firstReceipt});
    // Real device lifecycle trigger + actual signed v2 CAS restart. Both
    // media operations are deliberately held between storage and final ACL.
    await db.nativeMlsDevice.update({where:{id:a.deviceId},data:{revokedAt:new Date()}});
    const second=scope(await call(replacement,"request",{peerDeviceId:b.deviceId,receipt:randomUUID(),previous:first}));
    const secondReceipt=await activate(replacement,b,second);
    await media.afterRestart(second,replacement,secondReceipt);
    await media.dispose();media=undefined;
  } finally {
    await media?.dispose();
    await db.$executeRaw`DROP TABLE IF EXISTS native_mls_media_assurance_fixture`;
    await Promise.all([...apps.values()].map(app=>app.close()));
    await db.conversation.deleteMany({where:{id:conversationId}});await db.user.deleteMany({where:{id:{in:ids}}});await db.$disconnect();
  }
});
