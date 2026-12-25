import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID, webcrypto } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { queueGroupInvitations, respondToGroupInvitation } from "@blabber/api/lib/group-invitations";
import { initRealtimeRedis } from "@blabber/api/lib/realtime";
import { chatRouter } from "@blabber/api/routers/chat";
import { registerNativeMlsDmV3Pilot } from "./native-mls-dm-v3";

// Control-plane acceptance, NOT evidence of MLS decryption. Wire/browser tests
// separately exercise the cryptographic implementation. Disposable dedicated DB.
const origin = "http://127.0.0.1:38331";
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("base64url");
const opaque = () => randomBytes(48).toString("base64url");
async function makeDevice(owner: string, account: string) {
  const keys = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  return { owner, account, id: randomBytes(8).toString("hex"), binding: Buffer.from(await webcrypto.subtle.exportKey("raw", keys.publicKey)).toString("base64url"),
    mls: randomBytes(32).toString("base64url"), sign: async (s: string) => Buffer.from(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, Buffer.from(s))).toString("base64url") };
}
type Leaf = Awaited<ReturnType<typeof makeDevice>>;
type Scope = {generation: number; groupId: string; rosterHash: string};

test("wide16 is a separately admitted immutable tier; up to eight accepted owners and sixteen signed leaves, with fresh successor after revocation", {skip: process.env.RUN_NATIVE_MLS_CAPACITY_PG !== "1"}, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI,"true"); assert.equal(process.env.NODE_ENV,"test");
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname)); assert.equal(url.pathname,"/blabber_test"); assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  initRealtimeRedis({});
  const db=createPrismaClient({DATABASE_URL:url.href});
  const accounts=Array.from({length:9},()=>({id:randomUUID(),account:randomUUID(),session:randomUUID()}));
  const leaves=await Promise.all(accounts.flatMap(a=>[makeDevice(a.id,a.account),makeDevice(a.id,a.account)]));
  const [a]=leaves as [Leaf,...Leaf[]];
  const wide=Fastify(),base=Fastify(), conv=randomUUID(),tooLarge=randomUUID();
  t.after(async()=>{ await Promise.all([wide.close(),base.close()]); await db.$disconnect(); });
  for (const [server,enabled] of [[wide,true],[base,false]] as const) {
    registerNativeMlsDmV3Pilot(server,{db,origin,redis:null,wide16Enabled:enabled,session:async req=>{
      const account=accounts.find(a=>a.id===req.headers["x-fixture-account"]);
      return account ? {userId:account.id,sessionId:account.session} : null;
    }});
  }
  await db.user.createMany({data:accounts.map(a=>({id:a.id,name:"Coverage",username:"c"+a.id.slice(0,8),email:a.id+"@example.test",chatWhoCanInvite:"everyone",chatWhoCanMessage:"everyone"}))});
  await db.session.createMany({data:accounts.map(a=>({id:a.session,userId:a.id,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600000)}))});
  await db.nativeMlsIdentity.createMany({data:accounts.map(a=>({ownerId:a.id,accountUuid:a.account}))});
  await db.nativeMlsDevice.createMany({data:leaves.map(d=>({id:d.id,ownerId:d.owner,bindingPublicKey:d.binding,claimedMlsPublicKey:d.mls}))});
  async function createThread(id:string,count:number){
    await db.conversation.create({data:{id,type:"group",name:"Capacity fixture",createdById:a.owner,
      participants:{create:accounts.slice(0,count).map((u,i)=>({userId:u.id,role:i?"member":"owner",status:"active"}))}}});
  }
  await createThread(conv,5); await createThread(tooLarge,9);
  const post=async(d:Leaf,action:string,body:object,expected=200,opts:{server?:typeof wide;thread?:string}={})=>{
    const server=opts.server??wide,thread=opts.thread??conv;
    const payload=JSON.stringify(body),nonce={expectedOwnerId:d.owner,deviceId:d.id,conversationId:thread,action,payloadDigest:hash(payload)};
    const request=(endpoint:string,message:object)=>server.inject({method:"POST",url:"/api/secure-messages/mls/conversation-v3/"+endpoint,headers:{origin,"x-fixture-account":d.owner},payload:message});
    const issued=await request("challenge",nonce);
    if(issued.statusCode!==200){assert.equal(issued.statusCode,expected,action+" issue: "+issued.body);return issued.json();}
    const {challengeId,expiresAt}=issued.json();
    const signature=await d.sign(JSON.stringify(["incommon:native-mls-operation:v3",action,origin,d.owner,challengeId,d.id,thread,expiresAt,nonce.payloadDigest]));
    const out=await request("execute",{...nonce,payload,challengeId,signature});
    assert.equal(out.statusCode,expected,action+" execute: "+out.body);
    assert.equal(out.headers["cache-control"],"private, no-store");
    return out.json();
  };
  const policy=(value:boolean)=>db.$executeRaw`UPDATE native_mls_v3_capacity_policy SET enabled=${value} WHERE id='wide16'`;
  const count=async()=>db.conversationParticipant.count({where:{conversationId:conv,status:"active"}});
  const chat=(enabled:boolean,readHint=enabled)=>chatRouter.createCaller({db,session:{user:{id:a.owner,username:"c"+a.owner.slice(0,8)}},nativeWide16:enabled,nativeWide16ReadHint:readHint} as never);
  const checkChat=(enabled:boolean)=>chat(enabled).getConversation({conversationId:conv});
  await policy(true);
  await post(a,"status",{},404); // A not-yet-converted group never selects the wider tier.
  await policy(false);
  await db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`;
  await db.$executeRaw`UPDATE native_mls_existing_policy SET state='frozen' WHERE id='private-human-v1'`;
  for(const id of [conv,tooLarge]){const rows=await db.$queryRaw<[{result:string}]>`SELECT incommon_convert_native_existing_required(${id}) AS result`;assert.equal(rows[0].result,"converted");}
  await post(a,"status",{},404);
  assert.equal((await checkChat(true)).nativeWide16Available,undefined);
  await policy(true);
  await post(a,"status",{},404,{server:base});
  await post(a,"status",{},404,{thread:tooLarge});
  assert.equal((await checkChat(false)).nativeWide16Available,undefined);
  assert.equal((await checkChat(true)).nativeWide16Available,true);
  assert.equal((await chat(false,true).getConversation({conversationId:conv})).nativeWide16Available,true);
  // Read-only Fetch Metadata hint cannot grant even one pending seat.
  await chat(false,true).addMembers({conversationId:conv,userIds:[accounts[5]!.id]});
  assert.equal(await db.conversationJoinRequest.count({where:{conversationId:conv,status:"pending"}}),0);
  const before=await post(a,"status",{});
  assert.equal(before.eligibleMembers.length,5); assert.equal(before.wide16Available,true); assert.equal(before.capacityTier,undefined);
  const archived=await db.nativeMlsExistingRequired.findUniqueOrThrow({where:{conversationId:conv}});
  const binding={policyId:archived.policyId,archiveClosedAt:archived.archiveClosedAt.toISOString()};
  const invitees=accounts.slice(5).map(a=>a.id);
  await db.$transaction(tx=>queueGroupInvitations(tx,conv,a.owner,invitees,false));
  assert.equal(await db.conversationJoinRequest.count({where:{conversationId:conv,status:"pending"}}),0);
  await db.$transaction(tx=>queueGroupInvitations(tx,conv,a.owner,invitees,true));
  const invitations=await db.conversationJoinRequest.findMany({where:{conversationId:conv,status:"pending"}});
  assert.equal(invitations.length,3,"only three seats are available in the eight-owner roster");
  for(const invitation of invitations)assert.equal((await db.$transaction(tx=>respondToGroupInvitation(tx,invitation.recipientId,invitation.id,"accept",true))).conversationId,conv);
  assert.equal(await count(),8);
  const participants=new Set((await db.conversationParticipant.findMany({where:{conversationId:conv,status:"active"},select:{userId:true}})).map(p=>p.userId));
  const roster=leaves.filter(d=>participants.has(d.owner)), outsider=leaves.find(d=>!participants.has(d.owner))!;
  await post(outsider,"status",{},404);
  await assert.rejects(db.conversationParticipant.create({data:{conversationId:conv,userId:outsider.owner,role:"member",status:"active"}}));
  const req=(selected:Leaf[],prev:Scope|null)=>({selectedDeviceIds:selected.map(d=>d.id).sort(),receipt:randomUUID(),previous:prev,nativeRequiredLegacyPolicy:binding});
  const unsignedTier=req(roster,null);
  await post(a,"request",unsignedTier,409); // old clients can't silently resize a group
  await post(a,"request",{...req([...roster,outsider],null),capacityTier:"wide16"},400);
  const selection={...unsignedTier,capacityTier:"wide16"};
  const pending=await post(a,"request",selection);
  const scope:Scope={generation:pending.generation,groupId:pending.groupId,rosterHash:pending.rosterHash};
  assert.equal(pending.capacityTier,"wide16");assert.equal(pending.roster.length,16);assert.equal(pending.eligibleMembers.length,8);
  assert.equal((await post(a,"request",selection)).groupId,scope.groupId,"exact retry");
  await assert.rejects(db.nativeMlsV3Generation.update({where:{conversationId_generation:{conversationId:conv,generation:1}},data:{capacityTier:"base8"}}));
  async function activateAndDeliver(roster:Leaf[],scope:Scope) {
    for (const d of roster)await post(d,"consent",scope);
    const last=roster.at(-1)!;
    for (const d of roster.filter(d=>d.id!==a.id)){
      const bytes=opaque(),signature=await d.sign(JSON.stringify(["incommon:native-mls-dm-keypackage:v3",origin,d.owner,d.account,d.id,d.binding,d.mls,conv,scope.groupId,scope.generation,scope.rosterHash,bytes]));
      await post(d,"publishPackage",{...scope,bytes,signature});
    }
    assert.equal((await post(a,"claimPackages",scope)).packages.length,roster.length-1);
    await post(a,"commit",{...scope,receipt:randomUUID(),bytes:opaque(),welcome:opaque()});
    const tag=hash(randomBytes(32));
    for(const d of roster.slice(0,-1))await post(d,"confirm",{...scope,epoch:1,groupStateTag:tag});
    await post(a,"send",{...scope,receipt:randomUUID(),bytes:opaque()},409);
    assert.equal((await post(last,"confirm",{...scope,epoch:1,groupStateTag:tag})).state,"active");
    const content=opaque();assert.equal((await post(a,"send",{...scope,receipt:randomUUID(),bytes:content})).seq,2);
    assert.equal((await post(last,"read",{...scope,after:1})).events[0].bytes,content);
    const reply=opaque();assert.equal((await post(last,"send",{...scope,receipt:randomUUID(),bytes:reply})).seq,3);
    assert.equal((await post(a,"read",{...scope,after:2})).events[0].bytes,reply);
  }
  await activateAndDeliver(roster,scope);
  const last=roster.at(-1)!;
  await policy(false);await post(a,"status",{},404);assert.equal(await count(),8);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:conv}})).plaintextWritesClosed,true);
  await policy(true);
  await db.nativeMlsDevice.update({where:{id:last.id},data:{revokedAt:new Date()}});
  assert.equal((await post(a,"status",{})).state,"invalidated");
  await post(last,"status",{},404);
  const remaining=roster.filter(d=>d.id!==last.id);
  const successor=await post(a,"request",{...req(remaining,scope),capacityTier:"wide16"});
  assert.equal(successor.generation,2);assert.notEqual(successor.groupId,scope.groupId);assert.equal(successor.roster.length,15);
  await post(a,"read",{...scope,after:1},409);
  const second:Scope={generation:successor.generation,groupId:successor.groupId,rosterHash:successor.rosterHash};
  await activateAndDeliver(remaining,second);
  await post(last,"status",{},404);
  assert.equal(await db.nativeMlsExistingArchiveAudience.count({where:{conversationId:conv}}),5,"no archive access for newly admitted members");
  // Ordinary admin removals invalidate the selected group. No in-place tier
  // downgrade: smaller survivors explicitly choose a *new* base generation.
  const survivors=new Set([a.owner,...Array.from(participants).filter(id=>id!==a.owner).slice(0,3)]);
  for(const id of participants)if(!survivors.has(id))await chat(true).removeMember({conversationId:conv,userId:id});
  assert.equal(await count(),4);
  const removed=remaining.find(d=>!survivors.has(d.owner))!;
  await post(removed,"status",{},404);
  assert.equal((await post(a,"status",{})).state,"invalidated");
  const small=remaining.filter(d=>survivors.has(d.owner));
  await post(a,"request",{...req(small,second),capacityTier:"wide16"},409);
  await policy(false);
  const third=await post(a,"request",req(small,second));
  assert.equal(third.generation,3); assert.equal(third.capacityTier,undefined); assert.notEqual(third.groupId,second.groupId);
  assert.equal((await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId:conv,generation:3}}})).capacityTier,"base8");
  await activateAndDeliver(small,{generation:third.generation,groupId:third.groupId,rosterHash:third.rosterHash});
  await post(removed,"status",{},404);

});
