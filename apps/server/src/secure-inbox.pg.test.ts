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

test("account-bound inbox: real Synapse plus PostgreSQL enrollment, peer policies and generation retirement".replace("real Synapse",native?"real Synapse":"fixture relay"),{
  skip:!native && process.env.RUN_BOUND_INBOX_PG!=="fixture",
}, async t=>{
  assert.equal(process.env.CI,"true"); assert.equal(process.env.NODE_ENV,"test");
  const url=new URL(process.env.DATABASE_URL!);
  // Match the test-only local PostgreSQL transport and CI service hostname.
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname,"/blabber_test"); assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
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
  const db=createPrismaClient({DATABASE_URL:url.href});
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
