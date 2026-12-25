import { createHash } from "node:crypto";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { dmNeedsRequest } from "@blabber/api/lib/chat";
import { stepUpState } from "@blabber/api/lib/step-up";
import type { Database } from "@blabber/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { InboxFault, rejectInbox, type InboxRelay } from "./secure-inbox-relay";

type Tx = Omit<Database,"$connect"|"$disconnect"|"$on"|"$transaction"|"$use"|"$extends">;
type Actor = {userId:string;sessionId:string;sessionCreatedAt:Date|string|null};
type Options = {db:Database;origins:readonly string[];relay:InboxRelay;
  session:(req:FastifyRequest)=>Promise<Actor|null>;redis?:null};
const base = {
  conversationId:z.string().min(1).max(255),
  expectedOwnerId:z.string().min(1).max(255),
  deviceBinding:z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
};
const epoch=z.number().int().positive().max(2147483646);
const bodies={
  status:z.strictObject(base),
  request:z.strictObject(base),
  consent:z.strictObject({...base,epoch,agree:z.boolean()}),
  activate:z.strictObject({...base,epoch,deviceBinding:base.deviceBinding.unwrap()}),
  restart:z.strictObject({...base,epoch,deviceBinding:base.deviceBinding.unwrap(),confirm:z.literal("restart_secure_conversation")}),
};
const generationRef=(conversationId:string,n:number)=>createHash("sha256").update(JSON.stringify([conversationId,n])).digest("base64url");
const equal=(a:readonly string[],b:readonly string[])=>a.length===b.length && a.every((v,i)=>v===b[i]);
const paused=(g:{status:string;pendingSendAt:Date|null;pendingSendId:string|null})=>
  g.status==="active"&&g.pendingSendId!==null&&g.pendingSendAt!==null&&Date.now()-g.pendingSendAt.getTime()>60_000;

/**
 * All management/send callers take the same parent-row lock first. Participant
 * mutations and identity retirement also invalidate the generation at the database.
 * The current recipient roster is never supplied by a client.
 */
export async function eligibleRoster(tx:Tx,conversationId:string,callerUserId:string) {
  const locked=await tx.$queryRaw<{id:string}[]>`SELECT c.id FROM "conversation" c WHERE c.id=${conversationId}
    AND EXISTS (SELECT 1 FROM "conversation_participant" p WHERE p."conversationId"=c.id AND p."userId"=${callerUserId} AND p.status='active') FOR UPDATE OF c`;
  if(!locked.length) return rejectInbox(404,"not_found");
  const [{frozen}]=await tx.$queryRaw<[{frozen:boolean}]>`SELECT incommon_native_existing_frozen_locked(${conversationId}) AS frozen`;
  if(frozen) return rejectInbox(409,"unsupported_conversation");
  // Native closure is immutable; never start a competing Matrix relay for it.
  // The participant predicate above avoids leaking marker existence to outsiders.
  if(await tx.nativeMlsCutover.findUnique({where:{conversationId},select:{conversationId:true}})||
    await tx.nativeMlsRequired.findUnique({where:{conversationId},select:{conversationId:true}})) return rejectInbox(409,"unsupported_conversation");
  const conversation=await tx.conversation.findUnique({where:{id:conversationId},select:{
    id:true,type:true,plaintextWritesClosed:true,isPublic:true,spaceId:true,legacyChatUploadUntil:true,
    participants:{select:{userId:true,status:true,role:true,user:{select:{
      id:true,suspendedUntil:true,isPrivate:true,chatWhoCanMessage:true,chatWhoCanInvite:true,
    }}}},
  }});
  if(!conversation) return rejectInbox(404,"not_found");
  const members=conversation.participants.filter(p=>p.status==="active").sort((a,b)=>a.userId<b.userId?-1:a.userId>b.userId?1:0);
  if(!members.some(m=>m.userId===callerUserId)) return rejectInbox(404,"not_found");
  if(conversation.isPublic || conversation.spaceId || !["dm","group"].includes(conversation.type) ||
    members.length<2 || members.length>8 || (conversation.type==="dm"&&members.length!==2) ||
    conversation.participants.some(p=>!["active","left","removed"].includes(p.status)) ||
    members.some(m=>!["owner","admin","moderator","member"].includes(m.role))) return rejectInbox(409,"unsupported_conversation");
  const memberIds=members.map(m=>m.userId);
  const [unavailable,deleting,blocked,follows,identities,invitation]=await Promise.all([
    tx.accountState.findFirst({where:{userId:{in:memberIds},deactivatedAt:{not:null}},select:{userId:true}}),
    tx.accountDeletion.findFirst({where:{userId:{in:memberIds},cancelledAt:null,completedAt:null},select:{userId:true}}),
    tx.blockedUser.findFirst({where:{blockerId:{in:memberIds},blockedId:{in:memberIds}},select:{blockedId:true}}),
    tx.follow.findMany({where:{followerId:{in:memberIds},followingId:{in:memberIds}},select:{followerId:true,followingId:true}}),
    tx.secureInboxIdentity.findMany({where:{ownerId:{in:memberIds},retiredAt:null},select:{mxid:true,ownerId:true,devices:{select:{deviceId:true},take:1}}}),
    tx.conversationJoinRequest.findFirst({where:{conversationId,status:"pending",expiresAt:{gt:new Date()}},select:{id:true}}),
  ]);
  if(unavailable||deleting||blocked||invitation||identities.length!==memberIds.length ||
    members.some(m=>m.user.suspendedUntil && m.user.suspendedUntil>new Date())) return rejectInbox(409,"unsupported_conversation");
  const mxids=memberIds.map(id=>identities.find(i=>i.ownerId===id && i.devices.length>0)?.mxid);
  if(mxids.some(id=>!id) || new Set(mxids).size!==memberIds.length) return rejectInbox(409,"unsupported_conversation");
  const following=(a:string,b:string)=>follows.some(f=>f.followerId===a&&f.followingId===b);
  for(const {user:from} of members) for(const {user:to} of members) {
    if(from.id===to.id) continue;
    const outgoing=following(from.id,to.id),incoming=following(to.id,from.id);
    if(!["everyone","following","nobody"].includes(to.chatWhoCanMessage) || dmNeedsRequest({
      recipientIsPrivate:to.isPrivate,recipientFollowsSender:incoming,senderFollowsRecipient:outgoing,chatWhoCanMessage:to.chatWhoCanMessage,
    })) return rejectInbox(409,"unsupported_conversation");
    if(conversation.type==="group"&&to.chatWhoCanInvite!=="everyone"&&!(to.chatWhoCanInvite==="mutuals"&&incoming&&outgoing))
      return rejectInbox(409,"unsupported_conversation");
  }
  return {conversation:{id:conversation.id,type:conversation.type,plaintextWritesClosed:conversation.plaintextWritesClosed,
    legacyChatUploadUntil:conversation.legacyChatUploadUntil},memberIds,mxids:mxids as string[]};
}

async function assertActiveCaller(tx:Tx,userId:string) {
  const [user,state,deletion]=await Promise.all([
    tx.user.findUnique({where:{id:userId},select:{suspendedUntil:true}}),
    tx.accountState.findUnique({where:{userId},select:{deactivatedAt:true}}),
    tx.accountDeletion.findFirst({where:{userId,cancelledAt:null,completedAt:null},select:{userId:true}}),
  ]);
  if(!user||state?.deactivatedAt||deletion||(user.suspendedUntil&&user.suspendedUntil>new Date())) rejectInbox(403,"forbidden");
}

async function liveSession(tx:Tx,actor:Actor,lock=false) {
  if(lock) {
    const rows=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "session" WHERE id=${actor.sessionId}
      AND "userId"=${actor.userId} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE`;
    if(!rows.length) return rejectInbox(401,"session_required");
  }
  const found=await tx.session.findFirst({where:{id:actor.sessionId,userId:actor.userId,expiresAt:{gt:new Date()}},select:{createdAt:true}});
  if(!found) return rejectInbox(401,"session_required");
  return found;
}

async function hasPendingSchedule(tx:Tx,conversationId:string) {
  const rows=await tx.$queryRaw<{id:string}[]>`SELECT m.id FROM "message" m
    LEFT JOIN "message_meta" meta ON meta."messageId"=m.id
    WHERE m."conversationId"=${conversationId} AND m."deletedAt" IS NULL AND m."scheduledAt" IS NOT NULL
    AND (m."scheduledAt">(clock_timestamp() AT TIME ZONE 'UTC') OR meta."publishedAt" IS NULL) LIMIT 1`;
  return rows.length>0;
}

async function boundDevice(tx:Tx,binding:string|undefined,mxid:string) {
  if(!binding) return false;
  const device=await tx.secureInboxDevice.findUnique({where:{bindingHash:createHash("sha256").update(binding).digest("hex")},select:{mxid:true}});
  if(device?.mxid!==mxid) return rejectInbox(409,"binding_invalid");
  return true;
}

type State="unrequested"|"pending"|"active"|"paused"|"invalidated"|"unsupported";
function snapshot(conversationId:string,epoch:number|null,plaintextClosed:boolean,state:State,memberCount=0,consentCount=0,consented=false,
  mapping?:{roomId:string;generationRef:string;mxids:string[]}) {
  return {conversationId,epoch,state,plaintextClosed,memberCount,consentCount,consented,
    roomId:mapping?.roomId??null,generationRef:mapping?.generationRef??null,...(mapping?{mxids:mapping.mxids}:{})};
}

export function registerSecureConversations(app:FastifyInstance,{db,origins,relay,session,redis}:Options) {
  if(!relay.createSealedRoom) throw new Error("SECURE_CONVERSATION_RELAY_REQUIRED");
  const createRoom=relay.createSealedRoom.bind(relay);
  const limit=(name:string,quota:number,windowMs=60_000)=>createSharedRateLimiter({name:"secure-conversations-"+name,limit:quota,windowMs,redis});
  const readIP=limit("read-ip",1000),writeIP=limit("write-ip",120),readUser=limit("read",240),writeUser=limit("write",30),activateUser=limit("activate",3,300_000);
  let activating=0;
  for(const action of ["status","request","consent","activate","restart"] as const) {
    app.post("/api/secure-messages/conversations/"+action,{bodyLimit:1024},async(req,reply)=>{
      reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
      let slot=false;
      try {
        if(!await (action==="status"?readIP:writeIP).allow(req.ip)) rejectInbox(429,"rate_limited");
        if(!req.headers.origin||!origins.includes(req.headers.origin)||req.headers.authorization||
          !req.headers["content-type"]?.startsWith("application/json")) rejectInbox(403,"forbidden");
        const actor=await session(req);
        if(!actor) return rejectInbox(401,"session_required");
        if(!await (action==="status"?readUser:action==="activate"||action==="restart"?activateUser:writeUser).allow(actor.userId)) rejectInbox(429,"rate_limited");
        const parsed=bodies[action].safeParse(req.body);
        if(!parsed.success) return rejectInbox(400,"invalid_request");
        const input=parsed.data;
        if(input.expectedOwnerId!==actor.userId) return rejectInbox(403,"forbidden");
        if(action==="activate") {
          if(activating>=4) return rejectInbox(503,"unavailable");
          activating++;slot=true;
        }
        const result=await db.$transaction(async tx=>{
          const {conversationId}=input;
          const confirmed=await liveSession(tx,actor);
          await assertActiveCaller(tx,actor.userId);
          let roster:Awaited<ReturnType<typeof eligibleRoster>>;
          try{roster=await eligibleRoster(tx,conversationId,actor.userId);}
          catch(e){
            if(action==="status"&&e instanceof InboxFault&&e.code==="unsupported_conversation") {
              const c=await tx.conversation.findUnique({where:{id:conversationId},select:{plaintextWritesClosed:true}});
              const config=await tx.secureConversation.findUnique({where:{conversationId},select:{epoch:true}});
              return snapshot(conversationId,config?.epoch??null,c?.plaintextWritesClosed??false,"unsupported");
            }
            throw e;
          }
          const {conversation,memberIds,mxids}=roster;
          if(action==="request"||action==="consent"||action==="restart") {
            await liveSession(tx,actor,true);
            await assertActiveCaller(tx,actor.userId);
          }
          let config=await tx.secureConversation.findUnique({where:{conversationId}});
          // A preclosed new thread must have an explicit cutover record and
          // absolutely no legacy history. Never adopt an unrelated old fence.
          if(conversation.plaintextWritesClosed&&!config?.archiveClosedAt) {
            const [message,meta,comment]=await Promise.all([
              tx.message.findFirst({where:{conversationId},select:{id:true}}),
              tx.messageMeta.findFirst({where:{conversationId},select:{messageId:true}}),
              tx.channelComment.findFirst({where:{conversationId},select:{id:true}}),
            ]);
            if(!config||message||meta||comment) {
              if(action==="status") return snapshot(conversationId,config?.epoch??null,true,"unsupported",memberIds.length);
              return rejectInbox(409,"unsupported_conversation");
            }
          }
          const callerMxid=mxids[memberIds.indexOf(actor.userId)]!;
          const bound=await boundDevice(tx,input.deviceBinding,callerMxid);
          const readGeneration=async()=> config?tx.secureConversationGeneration.findUnique({
            where:{conversationId_epoch:{conversationId,epoch:config.epoch}},
            include:{consents:true},
          }):null;
          let generation=await readGeneration();
          const exact=()=>!!generation&&equal(generation.memberIds,memberIds)&&equal(generation.mxids,mxids);
          const approvals=()=> generation?.consents.filter(c=>memberIds.includes(c.userId)&&mxids[memberIds.indexOf(c.userId)]===c.mxid)??[];
          const describe=()=>{
            if(!config) return snapshot(conversationId,null,conversation.plaintextWritesClosed,"unrequested",memberIds.length);
            if(!generation&&config.epoch===1&&!config.archiveClosedAt)
              return snapshot(conversationId,config.epoch,conversation.plaintextWritesClosed,"unrequested",memberIds.length);
            if(!generation||generation.status==="invalidated"||!exact())
              return snapshot(conversationId,config.epoch,conversation.plaintextWritesClosed,"invalidated",memberIds.length);
            const approved=approvals();
            if(generation.status==="active" && (!generation.roomId||!conversation.plaintextWritesClosed||approved.length!==memberIds.length))
              return snapshot(conversationId,config.epoch,conversation.plaintextWritesClosed,"invalidated",memberIds.length);
            const state:State=paused(generation)?"paused":generation.status==="active"?"active":"pending";
            return snapshot(conversationId,config.epoch,conversation.plaintextWritesClosed,state,memberIds.length,approved.length,
              approved.some(c=>c.userId===actor.userId),bound&&state==="active"&&generation.roomId?{
                roomId:generation.roomId,generationRef:generationRef(conversationId,config.epoch),mxids:[...mxids].sort(),
              }:undefined);
          };
          if(action==="status") return describe();
          if(action==="restart") {
            if(!("epoch" in input)||!config||!generation||config.epoch!==input.epoch||!exact()||!paused(generation))
              return rejectInbox(409,"stale_generation");
            if(!bound) return rejectInbox(409,"binding_invalid");
            if(!(await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:confirmed.createdAt}})).confirmed)
              return rejectInbox(403,"step_up_required");
            // The old send may have reached the previous room. Do not retry it,
            // clear its uncertainty marker, or imply that earlier ciphertext was erased.
            await tx.secureConversationGeneration.update({where:{conversationId_epoch:{conversationId,epoch:config.epoch}},
              data:{status:"invalidated",invalidatedAt:new Date()}});
            config=await tx.secureConversation.update({where:{conversationId},data:{epoch:{increment:1}}});
            await tx.secureConversationGeneration.create({data:{conversationId,epoch:config.epoch,memberIds,mxids,status:"pending"}});
            generation=await readGeneration();
            return describe();
          }
          if(action==="request") {
            if(await hasPendingSchedule(tx,conversationId)) return rejectInbox(409,"scheduled_pending");
            if(generation?.status==="active") return describe();
            if(!config) config=await tx.secureConversation.create({data:{conversationId}});
            if(generation&&generation.status!=="pending") return rejectInbox(409,"stale_generation");
            if(generation&&!exact()) return rejectInbox(409,"stale_generation");
            if(!generation) {
              await tx.secureConversationGeneration.create({data:{conversationId,epoch:config.epoch,memberIds,mxids,status:"pending"}});
              generation=await readGeneration();
            }
            return describe();
          }
          if(!("epoch" in input)||!config||!generation||generation.status!=="pending"||config.epoch!==input.epoch||!exact())
            return rejectInbox(409,"stale_generation");
          if(action==="consent") {
            if(!("agree" in input)) return rejectInbox(400,"invalid_request");
            if(!input.agree) {
              // A decline closes this proposal, not the irreversible plaintext fence.
              await tx.secureConversationGeneration.update({where:{conversationId_epoch:{conversationId,epoch:config.epoch}},
                data:{status:"invalidated",invalidatedAt:new Date()}});
              config=await tx.secureConversation.update({where:{conversationId},data:{epoch:{increment:1}}});
              generation=null;
            } else {
              await tx.secureConversationConsent.upsert({where:{conversationId_epoch_userId:{conversationId,epoch:config.epoch,userId:actor.userId}},
                create:{conversationId,epoch:config.epoch,userId:actor.userId,mxid:callerMxid},update:{}});
              generation=await readGeneration();
            }
            return describe();
          }
          if(!bound) return rejectInbox(409,"binding_invalid");
          if(approvals().length!==memberIds.length) return rejectInbox(409,"consent_required");
          if(await hasPendingSchedule(tx,conversationId)) return rejectInbox(409,"scheduled_pending");
          if(conversation.legacyChatUploadUntil&&conversation.legacyChatUploadUntil>new Date()) return rejectInbox(409,"upload_pending");
          if(!(await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:confirmed.createdAt}})).confirmed)
            return rejectInbox(403,"step_up_required");
          const roomId=await createRoom(callerMxid,mxids,generationRef(conversationId,config.epoch));
          // Rollback never exposes a remote room: the write bridge requires a committed mapping.
          // Recheck authoritative session, policies, current identities and the schedule after remote I/O.
          await liveSession(tx,actor,true);
          const rechecked=await eligibleRoster(tx,conversationId,actor.userId);
          if(!equal(memberIds,rechecked.memberIds)||!equal(mxids,rechecked.mxids))return rejectInbox(409,"stale_generation");
          if(await hasPendingSchedule(tx,conversationId))return rejectInbox(409,"scheduled_pending");
          if(rechecked.conversation.legacyChatUploadUntil&&rechecked.conversation.legacyChatUploadUntil>new Date())
            return rejectInbox(409,"upload_pending");
          await tx.secureConversationGeneration.update({where:{conversationId_epoch:{conversationId,epoch:config.epoch}},
            data:{status:"active",roomId,activatedAt:new Date()}});
          if(!config.archiveClosedAt) config=await tx.secureConversation.update({where:{conversationId},data:{
            archiveMemberIds:memberIds,archiveClosedAt:new Date(),
          }});
          if(!conversation.plaintextWritesClosed) await tx.conversation.update({where:{id:conversationId},data:{plaintextWritesClosed:true}});
          conversation.plaintextWritesClosed=true;
          generation=await readGeneration();
          return describe();
        },{maxWait:3000,timeout:30_000});
        return reply.send(result);
      } catch(e) {
        const code=e instanceof InboxFault?e.status:503;
        if(code===429)reply.header("Retry-After","60");
        return reply.code(code).send({error:e instanceof InboxFault?e.code:"unavailable"});
      } finally{if(slot)activating--;}
    });
  }
}
