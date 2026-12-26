import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createPrismaClient } from "@blabber/db";
import { readChatPushRecipients } from "../lib/chat-push";
import { initRealtimeRedis } from "../lib/realtime";
import { chatRouter } from "./chat";
import { uploadRouter } from "./upload";

test("private sending policy is durable, not consent or cutover", {
  skip: process.env.RUN_NATIVE_PRIVATE_SENDING_PG !== "1",
}, async t => {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(process.env.CI, "true");
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  assert.equal(target.username, "blabber");
  assert.equal(target.pathname, "/blabber_test");
  initRealtimeRedis({});
  const db = createPrismaClient({ DATABASE_URL: target.toString() });
  const a = randomUUID(), b = randomUUID(), more = [randomUUID(),randomUUID(),randomUUID()];
  const owners = [a,b,...more], suffix = randomUUID(), ids: string[] = [];
  const ctx = (id: string) => ({ db, session: { user: { id, username: "test_user" } } } as never);
  const api = chatRouter.createCaller(ctx(a)), upload = uploadRouter.createCaller(ctx(a));
  const enable = (enabled:boolean) => db.$executeRaw`UPDATE native_mls_private_sending_policy SET enabled=${enabled} WHERE id='private-sending-v1'`;
  const rawSend = (conversationId:string) => db.message.create({data:{conversationId,senderId:a,content:"Synthetic pending message"}});
  const room = async (type:string, isPublic=false, members=[a,b]) => {
    const {id} = await db.conversation.create({data:{type,isPublic,name:"Fixture",createdById:a,
      participants:{create:members.map(userId=>({userId,role:userId===a?"owner":"member",status:"active"}))}}});
    ids.push(id);return id;
  };
  t.after(async()=>{
    try {
      await enable(false);
      await db.project.deleteMany({where:{ownerId:a}});
      await db.messageMeta.deleteMany({where:{senderId:{in:owners}}});
      await db.conversation.deleteMany({where:{id:{in:ids}}});
      await db.user.deleteMany({where:{id:{in:owners}}});
      await db.$executeRaw`UPDATE native_mls_production_group_policy SET "acceptingNew"=false WHERE id='ordinary-group-v1'`;
      await db.$executeRaw`UPDATE native_mls_production_enrollment_policy SET "acceptingNew"=false WHERE id='ordinary-dm-v1'`;
    } finally { await db.$disconnect(); }
  });
  assert.equal((await api.nativeEncryptionPolicyStatus()).privateMessagingRequired,false);
  await assert.rejects(enable(true), /PRIVATE_SENDING_TRANSPORT_NOT_READY/);
  await db.user.createMany({data:owners.map(id=>({id,name:"Synthetic",email:id+"@example.test",username:"u"+id.slice(0,8),chatWhoCanMessage:id===more[0]?"following":"everyone"}))});
  const dm=await room("dm"), group=await room("group"), large=await room("group",false,owners), channel=await room("channel",true), linked=await room("group");
  await db.project.create({data:{ownerId:a,title:"Fixture "+suffix,conversationId:linked}});
  await db.$executeRaw`UPDATE native_mls_production_enrollment_policy SET "acceptingNew"=true WHERE id='ordinary-dm-v1'`;
  await db.$executeRaw`UPDATE native_mls_production_group_policy SET "acceptingNew"=true WHERE id='ordinary-group-v1'`;
  const older=await api.sendMessage({conversationId:dm,content:"Pre-policy history"});
  const ptr=await api.sendMessage({conversationId:dm,replyToId:older.id,content:"Pre-policy reply"});
  assert.ok((await api.messages({conversationId:dm})).items.some(m=>m.id===ptr.id));
  const later=await api.sendMessage({conversationId:group,content:"Synthetic schedule",scheduledAt:new Date(Date.now()+3600000)});
  await assert.rejects(enable(true), /PRIVATE_SENDING_PENDING_SCHEDULE_OR_UPLOAD/);
  await api.deleteMessage({messageId:later.id});
  await db.conversation.update({where:{id:group},data:{legacyChatUploadUntil:new Date(Date.now()+1800)}});
  await assert.rejects(enable(true), /PRIVATE_SENDING_PENDING_SCHEDULE_OR_UPLOAD/);
  await new Promise(r=>setTimeout(r,1900));

  // Fix a repeatable-read snapshot BEFORE the operator enables the policy.
  let seen!:()=>void, go!:()=>void;
  const snapshot=new Promise<void>(r=>{seen=r}), resume=new Promise<void>(r=>{go=r});
  const stale=db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM native_mls_private_sending_policy`;
    seen();await resume;
    await tx.message.create({data:{conversationId:dm,senderId:b,content:"Stale legacy writer"}});
  },{isolationLevel:"RepeatableRead",timeout:12000});
  const rejected=assert.rejects(stale,/serializ|write conflict|transaction conflict|deadlock|PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/i);
  await snapshot;
  try { await enable(true); } finally { go(); }
  await rejected;
  const own=await api.nativeEncryptionPolicyStatus();
  assert.equal(own.setupOwnerId,a);assert.equal(own.registeredPrivateDevice,false);assert.equal(own.privateMessagingRequired,true);
  assert.equal((await chatRouter.createCaller(ctx(b)).nativeEncryptionPolicyStatus()).setupOwnerId,b);
  for (const id of [dm,group,large]) {
    const row=await api.getConversation({conversationId:id});
    assert.equal(row.privateMessagingRequired,true);assert.equal(row.plaintextWritesClosed,false);
    assert.equal(row.transport,"legacy"); // not evidence anyone activated E2EE
    await assert.rejects(api.sendMessage({conversationId:id,content:"No clear text"}),{code:"PRECONDITION_FAILED"});
    await assert.rejects(api.sendMessage({conversationId:id,poll:{question:"No clear poll",options:["a","b"]}}),{code:"PRECONDITION_FAILED"});
    await assert.rejects(rawSend(id),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
    await assert.rejects(upload.createPresignedUpload({conversationId:id,contentType:"image/png",purpose:"chat",size:9}),{code:"PRECONDITION_FAILED"});
  }
  assert.ok((await api.listConversations()).items.find(x=>x.id===large)?.privateMessagingRequired);
  const newDm=await api.createDm({userId:more[0]!});ids.push(newDm.conversationId);
  const receiver=chatRouter.createCaller(ctx(more[0]!));
  assert.equal(newDm.requestPending,true);
  assert.ok((await receiver.listRequests()).items.some(x=>x.id===newDm.conversationId));
  assert.equal((await receiver.createDm({userId:a})).requestPending,true);
  assert.equal((await receiver.getConversation(newDm)).myStatus,"request");
  assert.equal((await receiver.respondRequest({conversationId:newDm.conversationId,accept:true})).accepted,true);
  assert.equal((await receiver.getConversation(newDm)).myStatus,"active");
  assert.equal((await db.message.count({where:{conversationId:newDm.conversationId}})),0);
  assert.equal((await api.getConversation(newDm)).privateMessagingRequired,true);
  await assert.rejects(rawSend(newDm.conversationId),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  const opts={conversationId:dm};assert.ok((await api.messages(opts)).items.some(m=>m.id===older.id));
  await assert.rejects(api.editMessage({messageId:older.id,content:"No clear edit"}),{code:"PRECONDITION_FAILED"});
  await assert.rejects(api.forwardMessage({messageId:older.id,conversationId:channel}),{code:"PRECONDITION_FAILED"});
  await assert.rejects(db.messageReaction.create({data:{messageId:older.id,userId:a,emoji:"X"}}),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  await assert.rejects(db.message.update({where:{id:older.id},data:{scheduledAt:new Date()}}),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  await assert.rejects(db.conversation.update({where:{id:group},data:{isPublic:true}}),/PRIVATE_MESSAGING_CLASS_CHANGE_UNAVAILABLE/);
  await assert.rejects(db.conversation.update({where:{id:group},data:{legacyChatUploadUntil:new Date(Date.now()+120000)}}),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  assert.deepEqual(await readChatPushRecipients(db,older.id,[b],new Date()),[]);
  for (const id of [channel,linked]) {
    assert.equal((await api.getConversation({conversationId:id})).privateMessagingRequired,false);
    assert.ok((await api.sendMessage({conversationId:id,content:"Excluded room remains available"})).id);
  }
  await assert.rejects(db.project.create({data:{ownerId:a,title:"May not relabel old private history",conversationId:dm}}),/PRIVATE_MESSAGING_CLASS_CHANGE_UNAVAILABLE/);
  await assert.rejects(api.updateConversation({conversationId:group,announcement:"Legacy plaintext announcement"}),{code:"PRECONDITION_FAILED"});
  await assert.rejects(db.conversation.update({where:{id:group},data:{announcement:"Raw plaintext announcement"}}),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  for (const data of [{announcement:"New private announcement"},{legacyChatUploadUntil:new Date(Date.now()+300000)}]) {
    await assert.rejects(db.conversation.create({data:{...data,type:"group",isPublic:false,createdById:a}}),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  }
  const moving=await room("group",true);
  await assert.rejects(db.conversation.update({where:{id:moving},data:{isPublic:false,announcement:"New private announcement"}}),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  const projects=await db.project.findMany({where:{conversationId:linked}});assert.equal(projects.length,1);
  const held=await api.sendMessage({conversationId:linked,content:"Existing project schedule",scheduledAt:new Date(Date.now()+3600000)});
  await assert.rejects(db.project.update({where:{id:projects[0]!.id},data:{conversationId:null}}),/PRIVATE_SENDING_PENDING_SCHEDULE_OR_UPLOAD/);
  await api.deleteMessage({messageId:held.id});
  await db.project.update({where:{id:projects[0]!.id},data:{conversationId:null}});
  assert.equal((await api.getConversation({conversationId:linked})).privateMessagingRequired,true);
  await assert.rejects(rawSend(linked),/PRIVATE_MESSAGING_REQUIRES_ENCRYPTION/);
  await api.deleteMessage({messageId:older.id});
  assert.ok((await db.message.findUniqueOrThrow({where:{id:older.id}})).deletedAt);
  const [unmodified]=await db.$queryRaw<{accounts:number; devices:number; closed:number}[]>`
    SELECT (SELECT count(*)::int FROM native_mls_production_account_consent) AS accounts,
    (SELECT count(*)::int FROM native_mls_device) AS devices,(SELECT count(*)::int FROM native_mls_cutover) AS closed`;
  assert.deepEqual(unmodified,{accounts:0,devices:0,closed:0});
  await enable(false);assert.ok((await rawSend(dm)).id);
});
