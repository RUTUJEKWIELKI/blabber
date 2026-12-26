import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { chatRouter } from "@blabber/api/routers/chat";
import { uploadRouter } from "@blabber/api/routers/upload";
import { registerSecureInbox } from "./secure-inbox";
import type { InboxRelay } from "./secure-inbox-relay";

test("group cutover preserves the original archive ACL when the roster changes", { skip: process.env.RUN_CUTOVER_PG !== "1" }, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.CI, "true"); assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname, "/blabber_test"); assert.equal(url.username, "blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({ DATABASE_URL: url.href });
  const origin = "http://localhost:3001";
  const relay: InboxRelay = {
    publicOrigin: "http://127.0.0.1:18008", newId: () => `@ic_${randomUUID().replaceAll("-", "")}:pilot.invalid`,
    async register() {}, async login() { return randomUUID(); }, async revokeAll() {},
    async createSealedRoom() { return `!${randomUUID().replaceAll("-", "")}:pilot.invalid`; },
  };
  const ids = Array.from({ length: 3 }, () => randomUUID()) as [string, string, string];
  const [a, b, late] = ids;
  const sids = ids.map(()=>randomUUID());
  const servers = ids.map(()=>Fastify());
  const username = (id: string) => `f${id.slice(0,8)}`;
  await db.user.createMany({ data: ids.map(id=>({ id, name:"Archive fixture", username:username(id), email:`${id}@example.invalid`, chatWhoCanInvite:"everyone" })) });
  await db.session.createMany({ data: ids.map((id,i)=>({ id:sids[i]!, userId:id, token:randomUUID(), expiresAt:new Date(Date.now()+3600_000) })) });
  t.after(async()=>{
    try { await Promise.all(servers.map(server=>server.close())); await db.messageMeta.deleteMany({where:{senderId:{in:ids}}}); await db.user.deleteMany({where:{id:{in:ids}}}); }
    finally { await db.$disconnect(); }
  });
  servers.forEach((app,i)=>registerSecureInbox(app,{db,relay,origins:[origin],redis:null,conversationCutover:true,
    session:async()=>({userId:ids[i]!,sessionId:sids[i]!,sessionCreatedAt:new Date()})}));
  const call=(i:number,path:string,payload:object)=>servers[i]!.inject({method:"POST",url:`/api/secure-messages/${path}`,headers:{origin},payload});
  const bindings=await Promise.all(ids.map(async(id,i)=>{
    const response=await call(i,"session",{expectedOwnerId:id,expectedHomeserverOrigin:relay.publicOrigin});
    assert.equal(response.statusCode,200);return response.json() as {deviceBinding:string};
  }));
  const context=(id:string)=>({db,session:{user:{id,username:username(id)}}}) as never;
  const alice=chatRouter.createCaller(context(a)), bob=chatRouter.createCaller(context(b)), newcomer=chatRouter.createCaller(context(late));
  const upload=uploadRouter.createCaller(context(a));
  const group = { conversationId: (await alice.createGroup({name:"Synthetic private group",memberIds:[]})).conversationId };
  const {token}=await alice.createInvite(group);
  await bob.joinByInvite({token});
  await db.conversationParticipant.updateMany({where:group,data:{mutedUntil:new Date("2100-01-01")}});
  const canary="Synthetic old group archive "+randomUUID();
  const message=await alice.sendMessage({...group,content:canary});
  const request=(i:number,action:string,extra:object={})=>call(i,`conversations/${action}`,{...group,expectedOwnerId:ids[i],...extra});
  const begin=await request(0,"request");assert.equal(begin.statusCode,200,begin.json().error);
  const epoch=begin.json().epoch;
  for(const i of [0,1]) assert.equal((await request(i,"consent",{epoch,agree:true})).statusCode,200);
  const active=await request(0,"activate",{epoch,deviceBinding:bindings[0]!.deviceBinding});
  assert.equal(active.statusCode,200,active.json().error);
  assert.equal(active.json().state,"active");
  // The actual upload endpoint must reject before any storage configuration is
  // selected or URL minted. This fixture has no S3 credentials or network.
  for(const scope of [{},group]) await assert.rejects(upload.createPresignedUpload({purpose:"chat", contentType:"image/png",size:64,...scope}),{code:"PRECONDITION_FAILED"});

  // Exercise an actual ordinary invite previously issued by the owner, if
  // still allowed. If policy has since disabled legacy invite links, create
  // a fixture participant directly to ensure the SQL-level archive ACL does
  // not rely on that one UI path for roster changes.
  try { await newcomer.joinByInvite({token}); }
  catch { await db.conversationParticipant.create({data:{...group,userId:late,status:"active",role:"member"}}); }
  const newcomerMember=await db.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{...group,userId:late}}});
  assert.equal(newcomerMember.status,"active");
  const newcomerThread=await newcomer.getConversation(group);
  assert.equal(newcomerThread.plaintextWritesClosed,true);
  assert.equal(newcomerThread.legacyArchiveVisible,false);
  assert.equal(newcomerThread.lastMessage,null);
  assert.deepEqual((await newcomer.messages(group)).items,[]);
  assert.ok(!(await newcomer.searchMessages({query:canary,...group})).items.some(row=>row.id===message.id));
  assert.ok(!(await newcomer.searchMessages({query:canary})).items.some(row=>row.id===message.id));
  assert.equal((await bob.getConversation(group)).legacyArchiveVisible,true);
  assert.equal((await bob.messages(group)).items.find(row=>row.id===message.id)?.content,canary);
  assert.ok((await bob.searchMessages({query:canary,...group})).items.some(row=>row.id===message.id));
  const status=await request(1,"status",{deviceBinding:bindings[1]!.deviceBinding});
  assert.equal(status.statusCode,200);
  assert.equal(status.json().state,"invalidated");
  assert.equal(status.json().roomId,null);
  assert.ok(status.json().epoch>epoch);
  await assert.rejects(newcomer.sendMessage({...group,content:"No downgrade for later member"}));
  await assert.rejects(bob.sendMessage({...group,content:"No downgrade for old member"}));
});
