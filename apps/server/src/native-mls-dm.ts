import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Database } from "@blabber/db";
import { dmNeedsRequest } from "@blabber/api/lib/chat";
import { createSharedRateLimiter, type RedisEvalClient } from "@blabber/api/lib/rate-limit";
import { isUniqueViolation } from "@blabber/api/lib/prisma-errors";

type Tx = Omit<Database, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;
type Actor = { userId: string; sessionId: string };
type Options = { db: Database; origin: string; session(req: FastifyRequest): Promise<Actor | null>; redis?: RedisEvalClient | null };
type Device = { origin: string; expectedOwnerId: string; accountUuid: string; deviceId: string; bindingPublicKey: string; mlsPublicKey: string };
type RowDevice = { id: string; ownerId: string; bindingPublicKey: string; claimedMlsPublicKey: string; identity: { accountUuid: string } };
const PREFIX = "/api/secure-messages/mls/conversation/";
const label = "incommon:native-mls-operation:v1";
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("base64url");
const id = z.string().min(1).max(255);
const deviceId = z.string().regex(/^[0-9a-f]{16}$/);
const token = (length: number) => z.string().length(Math.ceil(length*8/6)).regex(/^[A-Za-z0-9_-]+$/)
  .refine(value => Buffer.from(value,"base64url").toString("base64url")===value && Buffer.from(value,"base64url").length===length);
const opaque = z.string().min(2).max(87382).regex(/^[A-Za-z0-9_-]+$/)
  .refine(value => Buffer.from(value,"base64url").length<=65536 && Buffer.from(value,"base64url").toString("base64url")===value);
const generation = z.literal(1);
const receipt = z.string().uuid();
const actions = ["status","request","consent","publishPackage","claimPackage","commit","read","confirm","send"] as const;
const action = z.enum(actions);
const actorBody = { expectedOwnerId:id, deviceId, conversationId:id, action, payloadDigest:token(32) };
const requestSchema = z.strictObject(actorBody);
const executeSchema = z.strictObject({...actorBody,challengeId:token(32),signature:token(64),payload:z.string().min(2).max(177_000)});
const gen = { generation };
const bodies = {
  status:z.strictObject({}),request:z.strictObject({peerDeviceId:deviceId}),
  consent:z.strictObject({...gen,rosterHash:token(32)}),
  publishPackage:z.strictObject({...gen,bytes:opaque,signature:token(64)}),
  claimPackage:z.strictObject(gen),commit:z.strictObject({...gen,receipt,bytes:opaque,welcome:opaque}),
  read:z.strictObject({...gen,after:z.number().int().min(0).max(2048)}),
  confirm:z.strictObject({...gen,rosterHash:token(32),epoch:z.literal(1)}),
  send:z.strictObject({...gen,receipt,bytes:opaque}),
};

class Fault extends Error { constructor(readonly status:number,readonly code:string){super(code);} }
function deny(status:number,code:string):never {throw new Fault(status,code);}
function require(condition:unknown,status=409,code="invalid_state"):asserts condition {
  if(!condition)deny(status,code);
}
/** Only this known pre-proof owner lock conflict has a safe automatic
 * retry: the transaction rolled back before consuming the challenge, writing
 * the approval/receipt, or doing external I/O. Use the same exact request and
 * re-run complete authoritative admission. No new proof/receipt/user decision,
 * ambiguous error, policy mismatch or external storage retry is authorized.
 * After at most 600ms of backoff, remaining contention fails closed. */
export async function nativeMlsAdmissionTransaction<T>(db:Database,work:(tx:Tx)=>Promise<T>,signal?:AbortSignal):Promise<T>{
  const waits=[40,80,160,320];
  for(let attempt=0;;attempt++){
    require(!signal?.aborted,503,"unavailable");
    try{return await db.$transaction(work,{maxWait:3000,timeout:5000});}
    catch(error){
      if(!(error instanceof Fault)||error.status!==409||error.code!=="retry_required"||attempt>=waits.length||signal?.aborted)throw error;
      await delay(waits[attempt]!,undefined,signal?{signal}:undefined);
    }
  }
}
function proof(publicKey:string,transcript:string,signature:string) {
  try {
    const raw=Buffer.from(publicKey,"base64url");
    if(raw.length!==65||raw[0]!==4)return false;
    const key=createPublicKey({format:"jwk",key:{kty:"EC",crv:"P-256",x:raw.subarray(1,33).toString("base64url"),y:raw.subarray(33).toString("base64url")}});
    return verify("sha256",Buffer.from(transcript,"utf8"),{key,dsaEncoding:"ieee-p1363"},Buffer.from(signature,"base64url"));
  } catch {return false;}
}
const deviceRecord=(d:RowDevice,origin:string):Device=>({origin,expectedOwnerId:d.ownerId,accountUuid:d.identity.accountUuid,
  deviceId:d.id,bindingPublicKey:d.bindingPublicKey,mlsPublicKey:d.claimedMlsPublicKey});
const rosterDigest=(conversationId:string,groupId:string,roster:Device[])=>hash(JSON.stringify([conversationId,1,groupId,
  roster.map(r=>[r.origin,r.expectedOwnerId,r.accountUuid,r.deviceId,r.bindingPublicKey,r.mlsPublicKey])]));
const packageTranscript=(d:Device,conversationId:string,groupId:string,rosterHash:string,bytes:string)=>JSON.stringify([
  "incommon:native-mls-dm-keypackage:v1",d.origin,d.expectedOwnerId,d.accountUuid,d.deviceId,d.bindingPublicKey,d.mlsPublicKey,
  conversationId,groupId,1,rosterHash,bytes]);

/** Lock the same ordinary conversation as its existing membership mutation guards. */
async function scope(tx:Tx, actor:Actor, callerDevice:string,conversationId:string,origin:string,version:1|2=1) {
  // Avoid locking arbitrary conversations for outsiders.
  const allowed=await tx.$queryRaw<{id:string}[]>`SELECT c.id FROM "conversation" c WHERE c.id=${conversationId}
    AND EXISTS (SELECT 1 FROM "conversation_participant" p WHERE p."conversationId"=c.id AND p."userId"=${actor.userId} AND p.status='active')
    FOR UPDATE OF c`;
  require(allowed.length===1,404,"not_found");
  const [{frozen}]=await tx.$queryRaw<[{frozen:boolean}]>`SELECT incommon_native_existing_frozen_locked(${conversationId}) AS frozen`;
  require(!frozen,404,"not_found");
  const conversation=await tx.conversation.findUnique({where:{id:conversationId},select:{
    type:true,isPublic:true,spaceId:true,plaintextWritesClosed:true,participants:{select:{userId:true,status:true,role:true}},
  }});
  require(conversation&&conversation.type==="dm"&&!conversation.isPublic&&!conversation.spaceId&&!conversation.plaintextWritesClosed,404,"not_found");
  const members=conversation.participants.filter(p=>p.status==="active").sort((a,b)=>a.userId<b.userId?-1:1);
  require(members.length===2&&members.some(p=>p.userId===actor.userId)&&
    members.every(p=>["owner","admin","moderator","member"].includes(p.role))&&
    conversation.participants.every(p=>["active","left","removed"].includes(p.status)),404,"not_found");
  const owners=members.map(p=>p.userId);
  // Serialize block/FK creation, account restriction and device registration
  // with admission. Lock both users in stable order, then device then session.
  // Ordinary invitation/privacy updates acquire owner then parent. We already
  // hold the parent, so never wait for those owner locks: fail closed and let
  // the user retry the exact operation after contention, before consuming proof.
  for(const owner of owners)require((await tx.$queryRaw<{id:string}[]>`SELECT id FROM "user" WHERE id=${owner} FOR NO KEY UPDATE SKIP LOCKED`).length===1,409,"retry_required");
  const userRows=await tx.user.findMany({where:{id:{in:owners}},select:{id:true,suspendedUntil:true,isPrivate:true,chatWhoCanMessage:true}});
  const [unavailable,deleting,blocked,follows,pending]=await Promise.all([
    tx.accountState.findFirst({where:{userId:{in:owners},deactivatedAt:{not:null}},select:{userId:true}}),
    tx.accountDeletion.findFirst({where:{userId:{in:owners},cancelledAt:null,completedAt:null},select:{userId:true}}),
    tx.blockedUser.findFirst({where:{blockerId:{in:owners},blockedId:{in:owners}},select:{blockedId:true}}),
    tx.follow.findMany({where:{followerId:{in:owners},followingId:{in:owners}},select:{followerId:true,followingId:true}}),
    tx.conversationJoinRequest.findFirst({where:{conversationId,status:"pending",expiresAt:{gt:new Date()}},select:{id:true}}),
  ]);
  require(userRows.length===2&&!unavailable&&!deleting&&!blocked&&!pending&&
    userRows.every(u=>!u.suspendedUntil||u.suspendedUntil<=new Date()),404,"not_found");
  const following=(a:string,b:string)=>follows.some(f=>f.followerId===a&&f.followingId===b);
  for(const recipient of userRows){
    const from=owners.find(value=>value!==recipient.id)!;
    require(["everyone","following","nobody"].includes(recipient.chatWhoCanMessage)&&!dmNeedsRequest({
      recipientIsPrivate:recipient.isPrivate,recipientFollowsSender:following(recipient.id,from),senderFollowsRecipient:following(from,recipient.id),
      chatWhoCanMessage:recipient.chatWhoCanMessage,
    }),404,"not_found");
  }
  // Existing retirement writes take a device row lock. Lock all active candidate
  // keys in this small pair before lookup so revoke cannot race proof admission.
  for(const owner of owners)await tx.$queryRaw`SELECT id FROM "native_mls_device"
    WHERE "ownerId"=${owner} AND "revokedAt" IS NULL ORDER BY id FOR SHARE`;
  const live=await tx.$queryRaw<{id:string;createdAt:Date}[]>`SELECT id,"createdAt" FROM "session" WHERE id=${actor.sessionId}
    AND "userId"=${actor.userId} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE`;
  require(live.length===1,401,"session_required");
  const rows=await tx.nativeMlsDevice.findMany({where:{ownerId:{in:owners},revokedAt:null},include:{identity:{select:{accountUuid:true}}},orderBy:{id:"asc"}});
  const caller=rows.find(d=>d.id===callerDevice&&d.ownerId===actor.userId);
  require(caller,404,"not_found");
  // Lock the generation with respect to the one-way revocation/invalidation triggers.
  await tx.$queryRaw`SELECT "conversationId" FROM "native_mls_dm_generation" WHERE "conversationId"=${conversationId} FOR UPDATE`;
  const current=await tx.nativeMlsDmGeneration.findUnique({where:{conversationId}});
  // Both prior candidate routes share this lock. V3 allocated head is irreversible.
  require(!await tx.nativeMlsV3Head.findUnique({where:{conversationId}}),404,"not_found");
  const head=await tx.nativeMlsDmV2Head.findUnique({where:{conversationId}});
  const v1Predecessor=await tx.nativeMlsDmV1Predecessor.findUnique({where:{conversationId}});
  require(!current||v1Predecessor?.groupId===current.groupId&&v1Predecessor.rosterHash===current.rosterHash,409,"invalidated");
  require(version===2||current||!v1Predecessor,404,"not_found");
  // The conversation parent lock serializes v1 operations against v2 allocation.
  require(version===2||!head,404,"not_found");
  require(!head||!current||current.state==="invalidated",409,"invalidated");
  if(current&&current.state!=="invalidated"){
    const roster=rows.filter(d=>d.id===current.coordinatorDeviceId||d.id===current.peerDeviceId).sort((a,b)=>a.ownerId<b.ownerId?-1:1);
    require(roster.length===2&&owners.every(o=>roster.some(d=>d.ownerId===o)),409,"invalidated");
    require(rosterDigest(conversationId,current.groupId,roster.map(d=>deviceRecord(d,origin)))===current.rosterHash,409,"invalidated");
  }
  return {caller,rows,owners,current,v1Predecessor,sessionCreatedAt:live[0]!.createdAt,peer:owners.find(o=>o!==actor.userId)!};
}

type Scope=Awaited<ReturnType<typeof scope>>;
async function status(tx:Tx,s:Scope,conversationId:string,origin:string){
  const current=await tx.nativeMlsDmGeneration.findUnique({where:{conversationId}});
  if(current&&current.state!=="invalidated")require([current.coordinatorDeviceId,current.peerDeviceId].includes(s.caller.id),404,"not_found");
  const roster=current&&current.state!=="invalidated"?s.rows.filter(d=>[current.coordinatorDeviceId,current.peerDeviceId].includes(d.id))
    .sort((a,b)=>a.ownerId<b.ownerId?-1:1).map(d=>deviceRecord(d,origin)):[];
  const approvals=current&&current.state!=="invalidated"?await tx.nativeMlsDmApproval.findMany({
    where:{conversationId},select:{deviceId:true,action:true,payload:true,transcript:true,signature:true},
  }):[];
  const hasPackage=Boolean(current&&current.state==="pending"&&await tx.nativeMlsDmPackage.findFirst({
    where:{conversationId,generation:1,deviceId:current.peerDeviceId,expiresAt:{gt:new Date()}},select:{digest:true},
  }));
  const visible=current?.state==="invalidated"?null:current;
  return {state:current?.state??"unrequested",conversationId,generation:visible?.generation??null,rosterHash:visible?.rosterHash??null,
    coordinatorDeviceId:visible?.coordinatorDeviceId??null,groupId:visible?.groupId??null,epoch:visible?.epoch??null,roster,
    peerDevices:current?[]:s.rows.filter(d=>d.ownerId===s.peer).slice(0,8).map(d=>deviceRecord(d,origin)),
    consentedDeviceIds:approvals.filter(a=>a.action==="consent").map(a=>a.deviceId),
    confirmedDeviceIds:approvals.filter(a=>a.action==="confirm").map(a=>a.deviceId),approvals,hasPackage};
}

async function apply(tx:Tx,s:Scope,input:z.infer<typeof executeSchema>,transcript:string,origin:string,now:Date){
  const {conversationId,action,payload,signature}=input;
  let raw:unknown;
  try { raw=JSON.parse(payload); } catch { return deny(400,"invalid_request"); }
  const parsed=bodies[action].safeParse(raw);
  require(parsed.success,400,"invalid_request");
  if(action==="status")return status(tx,s,conversationId,origin);
  if(action==="request"){
    const q=bodies.request.parse(raw), other=s.rows.find(d=>d.id===q.peerDeviceId&&d.ownerId===s.peer);
    require(other,404,"not_found");
    if(s.current){
      require(s.current.coordinatorDeviceId===s.caller.id&&s.current.peerDeviceId===other.id&&s.current.state!=="invalidated");
      return status(tx,s,conversationId,origin);
    }
    const ids=s.rows.map(d=>d.id);
    // Closed experiment: one small fixed pair per conversation, no arbitrary group fanout.
    require(await tx.nativeMlsDmGeneration.count({where:{OR:[{coordinatorDeviceId:{in:ids}},{peerDeviceId:{in:ids}}]}})<8,409,"limit_reached");
    const roster=[s.caller,other].sort((a,b)=>a.ownerId<b.ownerId?-1:1).map(d=>deviceRecord(d,origin));
    const groupId="icmls_"+randomBytes(16).toString("hex");
    await tx.nativeMlsDmGeneration.create({data:{conversationId,groupId,coordinatorDeviceId:s.caller.id,peerDeviceId:other.id,
      rosterHash:rosterDigest(conversationId,groupId,roster),createdAt:now}});
    return status(tx,s,conversationId,origin);
  }
  const g=s.current;
  require(g&&[g.coordinatorDeviceId,g.peerDeviceId].includes(s.caller.id)&&g.state!=="invalidated",404,"not_found");
  const coordinator=g.coordinatorDeviceId===s.caller.id;
  const consented=await tx.nativeMlsDmApproval.count({where:{conversationId,deviceId:{in:[g.coordinatorDeviceId,g.peerDeviceId]},action:"consent"}})===2;
  if(action==="consent"||action==="confirm"){
    const q=action==="consent"?bodies.consent.parse(raw):bodies.confirm.parse(raw);
    require(q.rosterHash===g.rosterHash);
    require(action==="consent"?(g.state==="pending"||consented):consented&&g.epoch===1&&["quarantined","active"].includes(g.state));
    // Exact semantic retries return status; retain the first independently verifiable proof.
    const exists=await tx.nativeMlsDmApproval.findUnique({where:{conversationId_deviceId_action:{conversationId,deviceId:s.caller.id,action}}});
    if(!exists)await tx.nativeMlsDmApproval.create({data:{conversationId,deviceId:s.caller.id,action,payload,transcript,signature}});
    if(action==="confirm"&&g.state==="quarantined"&&await tx.nativeMlsDmApproval.count({
      where:{conversationId,deviceId:{in:[g.coordinatorDeviceId,g.peerDeviceId]},action:"confirm"}})===2)
      await tx.nativeMlsDmGeneration.update({where:{conversationId},data:{state:"active"}});
    return status(tx,s,conversationId,origin);
  }
  require(consented);
  if(action==="publishPackage"){
    const q=bodies.publishPackage.parse(raw);
    require(!coordinator);
    require(proof(s.caller.bindingPublicKey,packageTranscript(deviceRecord(s.caller,origin),conversationId,g.groupId,g.rosterHash,q.bytes),q.signature),409,"binding_invalid");
    const digest=hash(Buffer.from(q.bytes,"base64url"));
    const existing=await tx.nativeMlsDmPackage.findUnique({where:{conversationId_generation:{conversationId,generation:1}}});
    if(existing){
      require(existing.deviceId===s.caller.id&&existing.digest===digest&&existing.bytes===q.bytes&&existing.signature===q.signature);
      // A peer may have lost the original publication ACK while the
      // coordinator already committed the claimed package. A fresh exact
      // operation proof may acknowledge that immutable historical record;
      // this does not extend expiry, deliver a package, or permit a new claim.
      const consumed=g.epoch===1&&g.seq>0&&["quarantined","active"].includes(g.state)&&
        existing.claimedAt!==null&&existing.claimedAt<existing.expiresAt;
      require((g.state==="pending"&&existing.expiresAt>now)||consumed);
    }else{
      require(g.state==="pending");
      await tx.nativeMlsDmPackage.create({data:{digest,conversationId,generation:1,deviceId:s.caller.id,bytes:q.bytes,signature:q.signature,
        expiresAt:new Date(now.getTime()+10*60_000)}});
    }
    return {published:true};
  }
  if(action==="claimPackage"){
    require(coordinator&&g.state==="pending");
    const pack=await tx.nativeMlsDmPackage.findUnique({where:{conversationId_generation:{conversationId,generation:1}}});
    require(pack&&pack.deviceId===g.peerDeviceId&&pack.expiresAt>now);
    // Same exact generation/coordinator retry, never release this package for another group.
    if(!pack.claimedAt)await tx.nativeMlsDmPackage.update({where:{digest:pack.digest},data:{claimedAt:now}});
    return {bytes:pack.bytes,signature:pack.signature};
  }
  if(action==="read"){
    const q=bodies.read.parse(raw);
    const events=await tx.nativeMlsDmEnvelope.findMany({where:{conversationId,seq:{gt:q.after}},orderBy:{seq:"asc"},take:16,
      select:{seq:true,kind:true,receipt:true,deviceId:true,bytes:true,welcome:true}});
    return {events:events.map(event=>({...event,welcome:coordinator?null:event.welcome}))};
  }
  const q=action==="commit"?bodies.commit.parse(raw):bodies.send.parse(raw);
  const prior=await tx.nativeMlsDmEnvelope.findUnique({where:{conversationId_deviceId_receipt:{conversationId,deviceId:s.caller.id,receipt:q.receipt}}});
  const kind=action==="commit"?"commit":"application", welcome=action==="commit"?bodies.commit.parse(raw).welcome:null;
  if(prior){
    require(prior.kind===kind&&prior.bytes===q.bytes&&prior.welcome===welcome);
    return {seq:prior.seq};
  }
  if(action==="commit"){
    require(coordinator&&g.state==="pending"&&g.epoch===0&&g.seq===0);
    const pack=await tx.nativeMlsDmPackage.findUnique({where:{conversationId_generation:{conversationId,generation:1}}});
    require(pack&&pack.deviceId===g.peerDeviceId&&pack.claimedAt&&pack.expiresAt>now);
    // No application event allowed until both independently pinned clients
    // have actually verified the resulting roster using their MLS engines.
    await tx.nativeMlsDmGeneration.update({where:{conversationId},data:{state:"quarantined",epoch:1,seq:1}});
  }else{
    require(g.state==="active"&&g.epoch===1&&g.seq<512);
    await tx.nativeMlsDmGeneration.update({where:{conversationId},data:{seq:g.seq+1}});
  }
  const seq=g.seq+1;
  await tx.nativeMlsDmEnvelope.create({data:{conversationId,seq,deviceId:s.caller.id,receipt:q.receipt,kind,bytes:q.bytes,welcome,createdAt:now}});
  return {seq};
}

/** Test/development candidate only. Caller MUST use the same validated deployment gate as device enrollment. */
export function registerNativeMlsDmPilot(app:FastifyInstance,{db,origin,session,redis}:Options){
  const limiter=(name:string,limit:number)=>createSharedRateLimiter({name:"native-mls-dm-"+name,limit,windowMs:60_000,redis});
  const ip=limiter("ip",300),owner=limiter("owner",180);
  for(const route of ["challenge","execute"] as const)app.post(PREFIX+route,{bodyLimit:185_000},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    try{
      require(await ip.allow(req.ip),429,"rate_limited");
      require(req.headers.origin===origin&&!req.headers.authorization&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req); require(actor,401,"session_required"); require(await owner.allow(actor.userId),429,"rate_limited");
      const parsed=(route==="challenge"?requestSchema:executeSchema).safeParse(req.body);
      require(parsed.success,400,"invalid_request");
      const input=parsed.data;
      require(input.expectedOwnerId===actor.userId,403,"forbidden");
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        const s=await scope(tx,actor,input.deviceId,input.conversationId,origin);
        const [{now}]=await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
        await tx.nativeMlsOperationChallenge.deleteMany({where:{deviceId:input.deviceId,expiresAt:{lte:now}}});
        if(route==="challenge"){
          require(await tx.nativeMlsOperationChallenge.count({where:{deviceId:input.deviceId}})<8,429,"rate_limited");
          const challengeId=randomBytes(32).toString("base64url"),expiresAt=new Date(now.getTime()+120000);
          await tx.nativeMlsOperationChallenge.create({data:{id:challengeId,deviceId:input.deviceId,sessionId:actor.sessionId,
            conversationId:input.conversationId,action:input.action,origin,payloadDigest:input.payloadDigest,expiresAt,createdAt:now}});
          return {...input,challengeId,expiresAt:expiresAt.toISOString(),origin};
        }
        const data=executeSchema.parse(req.body);
        require(hash(data.payload)===data.payloadDigest,409,"binding_invalid");
        const c=await tx.nativeMlsOperationChallenge.findFirst({where:{id:data.challengeId,deviceId:data.deviceId,
          sessionId:actor.sessionId,conversationId:data.conversationId,action:data.action,payloadDigest:data.payloadDigest,origin,expiresAt:{gt:now}}});
        require(c,409,"binding_invalid");
        const transcript=JSON.stringify([label,data.action,origin,actor.userId,c.id,data.deviceId,data.conversationId,c.expiresAt.toISOString(),c.payloadDigest]);
        require(proof(s.caller.bindingPublicKey,transcript,data.signature),409,"binding_invalid");
        const consumed=await tx.$executeRaw`DELETE FROM "native_mls_operation_challenge" WHERE id=${c.id} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`;
        require(consumed===1,409,"binding_invalid");
        return apply(tx,s,data,transcript,origin,now);
      });
      return reply.send(result);
    }catch(error){
      const fault=error instanceof Fault?error:isUniqueViolation(error)?new Fault(409,"invalid_state"):new Fault(503,"unavailable");
      if(fault.status===429)reply.header("Retry-After","60");
      return reply.code(fault.status).send({error:fault.code});
    }
  });
}

// Shared control plane. The v2 route has separate proofs/storage and a permanent v1 fence.
export { scope as lockNativeMlsPair, proof as verifyNativeMlsBinding, deviceRecord as nativeMlsDeviceRecord,
  require as requireNativeMls, Fault as NativeMlsFault };
export type { Tx as NativeMlsTx, Actor as NativeMlsActor, Options as NativeMlsOptions, Device as NativeMlsDeviceRecord };
