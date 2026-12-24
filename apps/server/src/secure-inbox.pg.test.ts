import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerSecureInbox } from "./secure-inbox";
import { createInboxRelay, type InboxRelay } from "./secure-inbox-relay";

function fixtureRelay(){
  const identities=new Set<string>(),tokens=new Map<string,string>();
  const relay:InboxRelay={
    publicOrigin:"http://127.0.0.1:18008",
    newId:()=>"@ic_"+randomUUID().replaceAll("-","")+":pilot.invalid",
    async register(id){assert.ok(!identities.has(id));identities.add(id);},
    async login(id){assert.ok(identities.has(id));const token=randomUUID();tokens.set(token,id);return token;},
    async revokeAll(id){for(const [token,owner] of tokens)if(owner===id)tokens.delete(token);},
  };
  return {relay,who:async(token:string)=>({status:tokens.has(token)?200:401})};
}
const native=process.env.RUN_BOUND_INBOX_PG==="1";

function disposableDatabase(){
  assert.equal(process.env.CI,"true"); assert.equal(process.env.NODE_ENV,"test");
  const url=new URL(process.env.DATABASE_URL!);
  // Match the test-only local PostgreSQL transport and CI service hostname.
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname,"/blabber_test"); assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  return createPrismaClient({DATABASE_URL:url.href});
}

test("account-bound inbox: real Synapse plus PostgreSQL enrollment, peer policies and generation retirement".replace("real Synapse",native?"real Synapse":"fixture relay"),{
  skip:!native && process.env.RUN_BOUND_INBOX_PG!=="fixture",
}, async t=>{
  const db=disposableDatabase();
  const simulated=fixtureRelay();
  let relay:InboxRelay=simulated.relay;
  let who:(token:string)=>Promise<{status:number}>=simulated.who;
  if(native){
    assert.equal(new URL(process.env.E2EE_MATRIX_INTERNAL_ORIGIN!).hostname,"127.0.0.1");
    const matrix=process.env.TEST_MATRIX_ORIGIN!;
    assert.equal(new URL(matrix).hostname,"127.0.0.1");
    relay=createInboxRelay(process.env)!;
    who=token=>fetch(matrix+"/_matrix/client/v3/account/whoami",{headers:{authorization:"Bearer "+token}});
  }
  const app=Fastify();const other=Fastify();
  const a=randomUUID(),b=randomUUID();const au="pilot_"+a.slice(0,8),bu="pilot_"+b.slice(0,8);
  const aSession=randomUUID(),bSession=randomUUID();
  await db.user.createMany({data:[{id:a,name:"Pilot account A",username:au,email:a+"@example.test"},{id:b,name:"Pilot account B",username:bu,email:b+"@example.test"}]});
  await db.session.createMany({data:[{id:aSession,userId:a,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)},{id:bSession,userId:b,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}]});
  t.after(async()=>{await app.close();await other.close();await db.user.deleteMany({where:{id:{in:[a,b]}}});await db.$disconnect();});
  const origin="http://localhost:3001";
  const expectedHomeserverOrigin=relay.publicOrigin;
  for(const [server,id,s] of [[app,a,aSession],[other,b,bSession]] as const) registerSecureInbox(server,{
    db,origins:[origin],relay,redis:null,session:async()=>({userId:id,sessionId:s,sessionCreatedAt:new Date()})});
  const api=(server:typeof app,action:string,body:object,from=origin)=>server.inject({method:"POST",url:"/api/secure-messages/"+action,
    headers:{origin:from,"content-type":"application/json"},payload:body});
  assert.equal((await api(app,"session",{expectedHomeserverOrigin,expectedOwnerId:a},"https://foreign.invalid")).statusCode,403);
  assert.equal((await api(app,"session",{expectedHomeserverOrigin,expectedOwnerId:b})).statusCode,403);
  assert.equal((await api(app,"session",{expectedOwnerId:a,expectedHomeserverOrigin:"https://other.invalid"})).statusCode,403);
  const first=await api(app,"session",{expectedHomeserverOrigin,expectedOwnerId:a}); assert.equal(first.statusCode,200);assert.equal(first.headers["cache-control"],"private, no-store");
  const a1=first.json();assert.equal(a1.homeserverOrigin,expectedHomeserverOrigin); assert.equal((await who(a1.accessToken)).status,200);
  const second=await api(other,"session",{expectedHomeserverOrigin,expectedOwnerId:b}); assert.equal(second.statusCode,200);
  const b1=second.json(); assert.notEqual(a1.userId,b1.userId);
  const restored=await api(app,"session",{expectedHomeserverOrigin,expectedOwnerId:a,deviceBinding:a1.deviceBinding});assert.equal(restored.statusCode,200);
  assert.equal(restored.json().deviceId,a1.deviceId);
  assert.equal((await api(other,"session",{expectedHomeserverOrigin,expectedOwnerId:b,deviceBinding:a1.deviceBinding})).statusCode,409);
  assert.equal((await api(app,"check",{deviceBinding:a1.deviceBinding})).statusCode,200);
  assert.equal((await api(app,"peer",{username:bu})).json().userId,b1.userId);
  assert.equal((await api(app,"peer",{userIds:[b1.userId]})).statusCode,200);
  assert.equal((await api(app,"peer",{userIds:[b1.userId],group:true})).statusCode,404);
  await db.follow.createMany({data:[{followerId:a,followingId:b},{followerId:b,followingId:a}]});
  assert.equal((await api(app,"peer",{userIds:[b1.userId],group:true})).statusCode,200);
  await db.blockedUser.create({data:{blockerId:b,blockedId:a}});
  assert.equal((await api(app,"peer",{userIds:[b1.userId]})).statusCode,404);
  await db.blockedUser.delete({where:{blockerId_blockedId:{blockerId:b,blockedId:a}}});
  await db.user.update({where:{id:b},data:{chatWhoCanMessage:"nobody"}});
  assert.equal((await api(app,"peer",{username:bu})).statusCode,404);
  const reset=await api(app,"reset",{expectedHomeserverOrigin,expectedUserId:a1.userId,confirm:"reset_secure_inbox"});
  assert.equal(reset.statusCode,200);const a2=reset.json();
  assert.notEqual(a2.userId,a1.userId);assert.notEqual(a2.deviceId,a1.deviceId);
  assert.equal((await who(a1.accessToken)).status,401);
  assert.equal((await who(a2.accessToken)).status,200);
  assert.equal((await api(app,"check",{deviceBinding:a1.deviceBinding})).statusCode,409);
  assert.equal((await api(app,"reset",{expectedHomeserverOrigin,expectedUserId:a1.userId,confirm:"reset_secure_inbox"})).statusCode,409);
  const dbDevices=await db.secureInboxDevice.findMany({where:{mxid:a2.userId}});assert.equal(dbDevices.length,1);
  assert.notEqual(dbDevices[0]!.bindingHash,a2.deviceBinding);
  await db.session.delete({where:{id:aSession}});
  assert.equal((await api(app,"check",{deviceBinding:a2.deviceBinding})).statusCode,401);
});

test("the broker commits credentials only for a still-active account and a live database session",{
  skip:!native && process.env.RUN_BOUND_INBOX_PG!=="fixture",
},async t=>{
  const db=disposableDatabase();
  t.after(()=>db.$disconnect());
  for(const change of ["logout","suspend","stale step-up"] as const) await t.test(change,async t=>{
    const actor=randomUUID(),sessionId=randomUUID(),origin="http://localhost:3001";
    await db.user.create({data:{id:actor,name:"Broker handoff fixture",email:actor+"@example.test"}});
    await db.session.create({data:{id:sessionId,userId:actor,token:randomUUID(),
      expiresAt:new Date(Date.now()+3600_000), createdAt:new Date(Date.now()-(change==="stale step-up"?3600_000:0))}});
    const app=Fastify(),{relay}=fixtureRelay();
    t.after(async()=>{await app.close();await db.user.delete({where:{id:actor}});});
    const login=relay.login;
    let issued=0;
    relay.login=async(id,device)=>{
      const token=await login(id,device);
      issued++;
      if(change==="logout") await db.session.delete({where:{id:sessionId}});
      if(change==="suspend") await db.user.update({where:{id:actor},data:{suspendedUntil:new Date(Date.now()+3600_000)}});
      return token;
    };
    registerSecureInbox(app,{db,relay,origins:[origin],redis:null,
      session:async()=>({userId:actor,sessionId,sessionCreatedAt:new Date()})});
    const response=await app.inject({method:"POST",url:"/api/secure-messages/session",headers:{origin},
      payload:{expectedOwnerId:actor,expectedHomeserverOrigin:relay.publicOrigin}});
    assert.equal(response.statusCode,change==="logout"?401:403);
    assert.deepEqual(response.json(),{error:change==="logout"?"session_required":change==="suspend"?"forbidden":"step_up_required"});
    assert.equal(issued,change==="stale step-up"?0:1);
    assert.equal(await db.secureInboxIdentity.count({where:{ownerId:actor}}),0);
  });
});

test("concurrent first enrollments share one generation and simultaneous resets rotate it exactly once",{
  skip:!native && process.env.RUN_BOUND_INBOX_PG!=="fixture",
},async t=>{
  const db=disposableDatabase(),{relay,who}=fixtureRelay();
  const id=randomUUID(),sid=randomUUID(),origin="http://localhost:3001",app=Fastify();
  await db.user.create({data:{id,name:"Concurrent broker fixture",email:id+"@example.test"}});
  await db.session.create({data:{id:sid,userId:id,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}});
  t.after(async()=>{await app.close();await db.user.delete({where:{id}});await db.$disconnect();});
  registerSecureInbox(app,{db,relay,origins:[origin],redis:null,
    session:async()=>({userId:id,sessionId:sid,sessionCreatedAt:new Date()})});
  const submit=(path:string,payload:object)=>app.inject({method:"POST",url:"/api/secure-messages/"+path,headers:{origin},payload});
  const enroll=()=>submit("session",{expectedOwnerId:id,expectedHomeserverOrigin:relay.publicOrigin});
  const [a,b]=await Promise.all([enroll(),enroll()]);
  assert.deepEqual([a.statusCode,b.statusCode],[200,200]);
  assert.equal(a.json().userId,b.json().userId);
  assert.notEqual(a.json().deviceId,b.json().deviceId);
  const old=a.json().userId;
  const reset=()=>submit("reset",{expectedUserId:old,expectedHomeserverOrigin:relay.publicOrigin,confirm:"reset_secure_inbox"});
  const resets=await Promise.all([reset(),reset()]);
  assert.deepEqual(resets.map(r=>r.statusCode).sort(),[200,409]);
  assert.deepEqual(resets.find(r=>r.statusCode===409)!.json(),{error:"stale_identity"});
  assert.equal((await who(a.json().accessToken)).status,401);
  assert.equal((await who(b.json().accessToken)).status,401);
  assert.equal((await who(resets.find(r=>r.statusCode===200)!.json().accessToken)).status,200);
  assert.equal(await db.secureInboxIdentity.count({where:{ownerId:id,retiredAt:null}}),1);
  assert.equal(await db.secureInboxIdentity.count({where:{ownerId:id}}),2);
});

test("every pair in a group roster must remain eligible, including two peers other than the caller",{
  skip:!native && process.env.RUN_BOUND_INBOX_PG!=="fixture",
},async t=>{
  const db=disposableDatabase(),{relay}=fixtureRelay(),app=Fastify(),origin="http://localhost:3001";
  const [a,b,c]=[randomUUID(),randomUUID(),randomUUID()] as const;
  const [mxA,mxB,mxC]=[relay.newId(),relay.newId(),relay.newId()] as const;
  const sessionId=randomUUID();
  await db.user.createMany({data:[a,b,c].map(id=>({id,name:"Roster fixture",email:id+"@example.test",chatWhoCanInvite:"everyone"}))});
  t.after(async()=>{await app.close();await db.user.deleteMany({where:{id:{in:[a,b,c]}}});await db.$disconnect();});
  await db.secureInboxIdentity.createMany({data:[{ownerId:a,mxid:mxA},{ownerId:b,mxid:mxB},{ownerId:c,mxid:mxC}]});
  await db.session.create({data:{id:sessionId,userId:a,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}});
  registerSecureInbox(app,{db,relay,origins:[origin],redis:null,session:async()=>({userId:a,sessionId,sessionCreatedAt:new Date()})});
  const peers=()=>app.inject({method:"POST",url:"/api/secure-messages/peer",headers:{origin},payload:{userIds:[mxC,mxB]}});
  const allowed=await peers();assert.equal(allowed.statusCode,200);assert.deepEqual(allowed.json(),{userIds:[mxC,mxB]});
  await db.blockedUser.create({data:{blockerId:c,blockedId:b}});
  const denied=await peers();assert.equal(denied.statusCode,404);assert.deepEqual(denied.json(),{error:"not_found"});
  await db.blockedUser.delete({where:{blockerId_blockedId:{blockerId:c,blockedId:b}}});
  await db.user.update({where:{id:b},data:{chatWhoCanInvite:"mutuals"}});
  await db.follow.createMany({data:[{followerId:a,followingId:b},{followerId:b,followingId:a}]});
  assert.equal((await peers()).statusCode,404);
  await db.follow.createMany({data:[{followerId:c,followingId:b},{followerId:b,followingId:c}]});
  assert.equal((await peers()).statusCode,200);
});

test("an unacknowledged reset keeps the previous database binding and exposes no replacement credential",{
  skip:!native && process.env.RUN_BOUND_INBOX_PG!=="fixture",
},async t=>{
  const db=disposableDatabase(),{relay}=fixtureRelay(),app=Fastify(),origin="http://localhost:3001";
  const id=randomUUID(),sessionId=randomUUID();
  await db.user.create({data:{id,name:"Reset retry fixture",email:id+"@example.test"}});
  t.after(async()=>{await app.close();await db.user.delete({where:{id}});await db.$disconnect();});
  await db.session.create({data:{id:sessionId,userId:id,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}});
  registerSecureInbox(app,{db,relay,origins:[origin],redis:null,session:async()=>({userId:id,sessionId,sessionCreatedAt:new Date()})});
  const api=(path:string,payload:object)=>app.inject({method:"POST",url:"/api/secure-messages/"+path,headers:{origin},payload});
  const first=await api("session",{expectedOwnerId:id,expectedHomeserverOrigin:relay.publicOrigin});
  assert.equal(first.statusCode,200);
  const old=first.json();
  const revoke=relay.revokeAll;
  relay.revokeAll=async()=>{throw new Error("private upstream failure details");};
  const request={confirm:"reset_secure_inbox",expectedUserId:old.userId,expectedHomeserverOrigin:relay.publicOrigin};
  const failed=await api("reset",request);
  assert.equal(failed.statusCode,503);
  assert.deepEqual(failed.json(),{error:"unavailable"});
  assert.equal(await db.secureInboxIdentity.count({where:{ownerId:id}}),1);
  assert.equal((await api("check",{deviceBinding:old.deviceBinding})).statusCode,200);
  relay.revokeAll=revoke;
  assert.equal((await api("reset",request)).statusCode,200);
  assert.equal((await api("check",{deviceBinding:old.deviceBinding})).statusCode,409);
});
