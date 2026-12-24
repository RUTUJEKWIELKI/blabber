import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import {createPrismaClient} from "@blabber/db";
import {registerSecureInbox} from "./secure-inbox";
import type {InboxRelay} from "./secure-inbox-relay";

test("uncertain ciphertext delivery pauses the old room; restart requires fresh unanimous consent and never reopens plaintext",{
  skip:process.env.RUN_CUTOVER_PG!=="1",
},async t=>{
  assert.equal(process.env.CI,"true");
  assert.equal(process.env.NODE_ENV,"test");
  const url=new URL(process.env.DATABASE_URL!);
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname,"/blabber_test");
  assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db=createPrismaClient({DATABASE_URL:url.href});
  const ids=[randomUUID(),randomUUID()],sessionIds=ids.map(()=>randomUUID());
  const origin="http://localhost:3001",servers=ids.map(()=>Fastify());
  let rooms=0;
  const relay:InboxRelay={
    publicOrigin:"http://127.0.0.1:18008",newId:()=>"@ic_"+randomUUID().replaceAll("-","")+":pilot.invalid",
    async register(){},async login(){return randomUUID();},async revokeAll(){},
    async createSealedRoom(){rooms++;return "!"+randomUUID().replaceAll("-","")+":pilot.invalid";},
  };
  t.after(async()=>{try{await Promise.all(servers.map(s=>s.close()));await db.user.deleteMany({where:{id:{in:ids}}});}finally{await db.$disconnect();}});
  await db.user.createMany({data:ids.map(id=>({id,name:"Restart fixture",email:id+"@example.invalid"}))});
  await db.session.createMany({data:ids.map((userId,i)=>({userId,id:sessionIds[i]!,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}))});
  const conversation=await db.conversation.create({data:{type:"dm",plaintextWritesClosed:true,createdById:ids[0]!,participants:{create:ids.map((userId,i)=>({userId,role:i===0?"owner":"member"}))}}});
  servers.forEach((server,i)=>registerSecureInbox(server,{db,relay,redis:null,conversationCutover:true,origins:[origin],
    session:async()=>({userId:ids[i]!,sessionId:sessionIds[i]!,sessionCreatedAt:new Date()})}));
  const call=(i:number,route:string,payload:object)=>servers[i]!.inject({method:"POST",url:"/api/secure-messages/"+route,headers:{origin},payload});
  const enrolled=await Promise.all(ids.map((id,i)=>call(i,"session",{expectedOwnerId:id,expectedHomeserverOrigin:relay.publicOrigin})));
  assert.deepEqual(enrolled.map(r=>r.statusCode),[200,200]);
  const send=(i:number,action:string,payload:object={})=>call(i,"conversations/"+action,{conversationId:conversation.id,expectedOwnerId:ids[i],deviceBinding:enrolled[i]!.json().deviceBinding,...payload});
  assert.equal((await send(0,"status")).json().state,"unsupported");
  assert.equal((await send(0,"request")).statusCode,409);
  await db.secureConversation.create({data:{conversationId:conversation.id}});
  const preclosed=(await send(1,"status")).json();
  assert.equal(preclosed.state,"unrequested");assert.equal(preclosed.plaintextClosed,true);
  const proposal=await send(0,"request");
  assert.equal(proposal.statusCode,200);
  const declinedEpoch=proposal.json().epoch;
  assert.equal((await send(0,"consent",{epoch:declinedEpoch,agree:true})).statusCode,200);
  const decline=await send(1,"consent",{epoch:declinedEpoch,agree:false});
  assert.equal(decline.statusCode,200);assert.equal(decline.json().state,"invalidated");
  assert.equal((await send(1,"consent",{epoch:declinedEpoch,agree:true})).statusCode,409);
  const request=await send(0,"request");
  assert.equal(request.statusCode,200);const epoch=request.json().epoch;
  assert.equal(epoch,declinedEpoch+1);assert.equal(request.json().consentCount,0);
  for(let i=0;i<2;i++)assert.equal((await send(i,"consent",{epoch,agree:true})).statusCode,200);
  const started=await send(0,"activate",{epoch});
  assert.equal(started.statusCode,200);const room=started.json().roomId;
  assert.ok(room);assert.equal(rooms,1);
  const oldWhere={conversationId_epoch:{conversationId:conversation.id,epoch}};
  const pendingSendId=randomUUID();
  await db.secureConversationGeneration.update({where:oldWhere,data:{pendingSendId,pendingSendAt:new Date(Date.now()-120_000)}});
  const paused=(await send(1,"status")).json();
  assert.equal(paused.state,"paused");assert.equal(paused.roomId,null);assert.equal(paused.generationRef,null);
  assert.equal(paused.plaintextClosed,true);
  assert.equal((await send(1,"restart",{epoch,confirm:"no"})).statusCode,400);
  assert.equal((await send(1,"restart",{epoch:epoch+1,confirm:"restart_secure_conversation"})).statusCode,409);
  assert.equal((await send(1,"request")).json().state,"paused");
  const restarted=await send(1,"restart",{epoch,confirm:"restart_secure_conversation"});
  assert.equal(restarted.statusCode,200);
  const next=restarted.json();
  assert.equal(next.state,"pending");assert.equal(next.epoch,epoch+1);assert.equal(next.consentCount,0);
  assert.equal(next.plaintextClosed,true);assert.equal(next.roomId,null);
  const old=await db.secureConversationGeneration.findUniqueOrThrow({where:oldWhere});
  assert.equal(old.status,"invalidated");assert.equal(old.pendingSendId,pendingSendId);assert.equal(old.roomId,room);
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:conversation.id}})).plaintextWritesClosed,true);
  await assert.rejects(db.message.create({data:{conversationId:conversation.id,senderId:ids[0]!,content:"No legacy fallback"}}));
  assert.equal((await send(0,"consent",{epoch:next.epoch,agree:true})).statusCode,200);
  assert.equal((await send(0,"activate",{epoch:next.epoch})).statusCode,409);
  assert.equal((await send(1,"consent",{epoch:next.epoch,agree:true})).statusCode,200);
  const fresh=await send(0,"activate",{epoch:next.epoch});
  assert.equal(fresh.statusCode,200);assert.notEqual(fresh.json().roomId,room);
  assert.equal(rooms,2);
});
