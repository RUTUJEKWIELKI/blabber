import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { isUniqueViolation } from "@blabber/api/lib/prisma-errors";
import { dmNeedsRequest } from "@blabber/api/lib/chat";
import { stepUpState } from "@blabber/api/lib/step-up";
import { nativeMlsDmV2PilotEnabled } from "./native-mls-dm-v2";
import { bindNativeMlsV3Media } from "./native-mls-media-binding";
import { verifyNativeMlsBinding, nativeMlsDeviceRecord, requireNativeMls as require,
  NativeMlsFault as Fault, type NativeMlsTx as Tx, type NativeMlsActor as Actor,
  type NativeMlsOptions as Options, type NativeMlsDeviceRecord as Device } from "./native-mls-dm";

const PREFIX="/api/secure-messages/mls/conversation-v3/";
const label="incommon:native-mls-operation:v3";
const MAX_GENERATIONS=8;
const hash=(value:string|Buffer)=>createHash("sha256").update(value).digest("base64url");
const id=z.string().min(1).max(255);
const deviceId=z.string().regex(/^[0-9a-f]{16}$/);
const token=(length:number)=>z.string().length(Math.ceil(length*8/6)).regex(/^[A-Za-z0-9_-]+$/)
  .refine(value=>Buffer.from(value,"base64url").toString("base64url")===value&&Buffer.from(value,"base64url").length===length);
const opaque=z.string().min(2).max(87382).regex(/^[A-Za-z0-9_-]+$/)
  .refine(value=>Buffer.from(value,"base64url").length<=65536&&Buffer.from(value,"base64url").toString("base64url")===value);
const receipt=z.string().uuid().refine(value=>value===value.toLowerCase());
const groupScope=z.strictObject({generation:z.number().int().min(1).max(MAX_GENERATIONS),groupId:z.string().regex(/^icmls_[0-9a-f]{32}$/),rosterHash:token(32)});
export type NativeMlsV3GroupScope=z.infer<typeof groupScope>;
const selectedIds=z.array(deviceId).min(2).max(8).refine(values=>values.every((value,i)=>!i||values[i-1]!<value));
const actions=["status","request","consent","publishPackage","claimPackages","commit","read","confirm","send"] as const;
const actorBody={expectedOwnerId:id,deviceId,conversationId:id,action:z.enum(actions),payloadDigest:token(32)};
const requestSchema=z.strictObject(actorBody);
const executeSchema=z.strictObject({...actorBody,challengeId:token(32),signature:token(64),payload:z.string().min(2).max(177_000)});
const bodies={
  status:z.strictObject({}),request:z.strictObject({selectedDeviceIds:selectedIds,receipt,previous:groupScope.nullable()}),
  consent:groupScope,publishPackage:groupScope.extend({bytes:opaque,signature:token(64)}),claimPackages:groupScope,
  commit:groupScope.extend({receipt,bytes:opaque,welcome:opaque}),read:groupScope.extend({after:z.number().int().min(0).max(512)}),
  confirm:groupScope.extend({epoch:z.literal(1),groupStateTag:token(32)}),send:groupScope.extend({receipt,bytes:opaque,attachmentIds:z.array(token(32)).max(1).optional()}),
};
const tuple=(v:NativeMlsV3GroupScope|null)=>v===null?null:[v.generation,v.groupId,v.rosterHash];
const scopeOf=(row:NativeMlsV3GroupScope|null|undefined):NativeMlsV3GroupScope|null=>row?{generation:row.generation,groupId:row.groupId,rosterHash:row.rosterHash}:null;
const same=(a:NativeMlsV3GroupScope|null,b:NativeMlsV3GroupScope|null)=>JSON.stringify(tuple(a))===JSON.stringify(tuple(b));
function previousOf(row:{previousGeneration:number|null;previousGroupId:string|null;previousRosterHash:string|null}|null):NativeMlsV3GroupScope|null{
  if(!row||row.previousGeneration===null){require(!row||row.previousGroupId===null&&row.previousRosterHash===null);return null;}
  require(row.previousGroupId&&row.previousRosterHash);
  return {generation:row.previousGeneration,groupId:row.previousGroupId,rosterHash:row.previousRosterHash};
}
const cmp=(a:string,b:string)=>a===b?0:a<b?-1:1;
const rosterOrder=(a:{ownerId:string;id:string},b:{ownerId:string;id:string})=>cmp(a.ownerId,b.ownerId)||cmp(a.id,b.id);
const memberOrder=(a:{ownerId:string;deviceId:string},b:{ownerId:string;deviceId:string})=>cmp(a.ownerId,b.ownerId)||cmp(a.deviceId,b.deviceId);
const record=(m:{ownerId:string;accountUuid:string;deviceId:string;bindingPublicKey:string;mlsPublicKey:string},origin:string):Device=>({
  origin,expectedOwnerId:m.ownerId,accountUuid:m.accountUuid,deviceId:m.deviceId,bindingPublicKey:m.bindingPublicKey,mlsPublicKey:m.mlsPublicKey,
});
const rosterDigest=(conversationId:string,generation:number,groupId:string,previous:NativeMlsV3GroupScope|null,coordinatorDeviceId:string,roster:Device[])=>
  hash(JSON.stringify(["incommon:native-mls-dm-roster:v3",conversationId,generation,groupId,tuple(previous),coordinatorDeviceId,
    roster.map(r=>[r.origin,r.expectedOwnerId,r.accountUuid,r.deviceId,r.bindingPublicKey,r.mlsPublicKey])]));
const packageTranscript=(d:Device,conversationId:string,g:NativeMlsV3GroupScope,bytes:string)=>JSON.stringify([
  "incommon:native-mls-dm-keypackage:v3",d.origin,d.expectedOwnerId,d.accountUuid,d.deviceId,d.bindingPublicKey,d.mlsPublicKey,
  conversationId,g.groupId,g.generation,g.rosterHash,bytes]);

/** Internal live eligibility and lock only; a trusted session and signed exact
 * device operation must also authorize the caller. Never mount as an endpoint. */
export async function lockNativeMlsV3Scope(tx:Tx,actor:Actor,callerDevice:string,conversationId:string,origin:string){
  // Avoid locking arbitrary private conversations for outsiders. The parent row
  // is the same lock used by normal membership and the previous native routes.
  const allowed=await tx.$queryRaw<{id:string}[]>`SELECT c.id FROM "conversation" c WHERE c.id=${conversationId}
    AND EXISTS (SELECT 1 FROM "conversation_participant" p WHERE p."conversationId"=c.id AND p."userId"=${actor.userId} AND p.status='active') FOR UPDATE OF c`;
  require(allowed.length===1,404,"not_found");
  const conversation=await tx.conversation.findUnique({where:{id:conversationId},select:{type:true,isPublic:true,spaceId:true,plaintextWritesClosed:true,
    participants:{select:{userId:true,status:true,role:true}}}});
  require(conversation&&["dm","group"].includes(conversation.type)&&!conversation.isPublic&&!conversation.spaceId&&!conversation.plaintextWritesClosed,404,"not_found");
  require(!await tx.project.findFirst({where:{conversationId},select:{id:true}}),404,"not_found");
  const members=conversation.participants.filter(p=>p.status==="active").sort((a,b)=>cmp(a.userId,b.userId));
  require(members.length>=2&&members.length<=4&&(conversation.type!=="dm"||members.length===2)&&members.some(p=>p.userId===actor.userId)&&
    members.every(p=>["owner","admin","moderator","member"].includes(p.role))&&conversation.participants.every(p=>["active","left","removed"].includes(p.status)),404,"not_found");
  const owners=members.map(p=>p.userId);
  for(const owner of owners)require((await tx.$queryRaw<{id:string}[]>`SELECT id FROM "user" WHERE id=${owner} FOR UPDATE`).length===1,404,"not_found");
  const users=await tx.user.findMany({where:{id:{in:owners}},select:{id:true,suspendedUntil:true,isPrivate:true,chatWhoCanMessage:true}});
  const [{now:eligibilityNow}]=await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  const [unavailable,deleting,blocked,pending]=await Promise.all([
    tx.accountState.findFirst({where:{userId:{in:owners},deactivatedAt:{not:null}},select:{userId:true}}),
    tx.accountDeletion.findFirst({where:{userId:{in:owners},cancelledAt:null,completedAt:null},select:{userId:true}}),
    tx.blockedUser.findFirst({where:{blockerId:{in:owners},blockedId:{in:owners}},select:{blockedId:true}}),
    tx.conversationJoinRequest.findFirst({where:{conversationId,status:"pending",expiresAt:{gt:eligibilityNow}},select:{id:true}}),
  ]);
  require(users.length===owners.length&&!unavailable&&!deleting&&!blocked&&!pending&&users.every(u=>!u.suspendedUntil||u.suspendedUntil<=eligibilityNow),404,"not_found");
  // Direct-message privacy applies to DMs. A private group is an accepted
  // membership relationship, but any block among its current owners denies
  // the secure group, and every selected leaf must independently consent.
  if(conversation.type==="dm"){
    const follows=await tx.follow.findMany({where:{followerId:{in:owners},followingId:{in:owners}},select:{followerId:true,followingId:true}});
    const following=(a:string,b:string)=>follows.some(f=>f.followerId===a&&f.followingId===b);
    for(const recipient of users){const from=owners.find(value=>value!==recipient.id)!;
      require(["everyone","following","nobody"].includes(recipient.chatWhoCanMessage)&&!dmNeedsRequest({recipientIsPrivate:recipient.isPrivate,
        recipientFollowsSender:following(recipient.id,from),senderFollowsRecipient:following(from,recipient.id),chatWhoCanMessage:recipient.chatWhoCanMessage}),404,"not_found");}
  }
  // In deterministic owner/device order serialize against enrollment/revocation.
  for(const owner of owners)await tx.$queryRaw`SELECT id FROM "native_mls_device" WHERE "ownerId"=${owner} AND "revokedAt" IS NULL ORDER BY id FOR SHARE`;
  const live=await tx.$queryRaw<{id:string;createdAt:Date}[]>`SELECT id,"createdAt" FROM "session" WHERE id=${actor.sessionId}
    AND "userId"=${actor.userId} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE`;
  require(live.length===1,401,"session_required");
  const rows=await tx.nativeMlsDevice.findMany({where:{ownerId:{in:owners},revokedAt:null},include:{identity:{select:{accountUuid:true}}},orderBy:{id:"asc"}});
  const caller=rows.find(d=>d.id===callerDevice&&d.ownerId===actor.userId);require(caller,404,"not_found");
  // Lock predecessor versions in the same order as their own admission paths.
  await tx.$queryRaw`SELECT "conversationId" FROM "native_mls_dm_generation" WHERE "conversationId"=${conversationId} FOR UPDATE`;
  const v1=await tx.nativeMlsDmGeneration.findUnique({where:{conversationId}});
  const v1Predecessor=await tx.nativeMlsDmV1Predecessor.findUnique({where:{conversationId}});
  require(!v1||v1Predecessor?.groupId===v1.groupId&&v1Predecessor.rosterHash===v1.rosterHash,409,"invalidated");
  await tx.$queryRaw`SELECT "conversationId" FROM "native_mls_dm_v2_head" WHERE "conversationId"=${conversationId} FOR UPDATE`;
  const v2Head=await tx.nativeMlsDmV2Head.findUnique({where:{conversationId}});
  if(v2Head)await tx.$queryRaw`SELECT generation FROM "native_mls_dm_v2_generation" WHERE "conversationId"=${conversationId} AND generation=${v2Head.generation} FOR UPDATE`;
  const v2=v2Head?await tx.nativeMlsDmV2Generation.findUnique({where:{conversationId_generation:{conversationId,generation:v2Head.generation}}}):null;
  require((v2Head===null)===(v2===null)&&(!v2||!v1||v1.state==="invalidated"),409,"invalidated");
  require(!await tx.nativeMlsDmV2Generation.findFirst({where:{conversationId,generation:{gt:v2Head?.generation??0}},select:{generation:true}}),409,"invalidated");
  await tx.$queryRaw`SELECT "conversationId" FROM "native_mls_v3_head" WHERE "conversationId"=${conversationId} FOR UPDATE`;
  const head=await tx.nativeMlsV3Head.findUnique({where:{conversationId}});
  let current=null;
  // Use fresh authoritative time after all potentially contended locks for
  // package and transition expiry, not the earlier eligibility snapshot.
  let now=eligibilityNow;
  if(head){
    const key={conversationId_generation:{conversationId,generation:head.generation}};
    await tx.$queryRaw`SELECT generation FROM "native_mls_v3_generation" WHERE "conversationId"=${conversationId} AND generation=${head.generation} FOR UPDATE`;
    current=await tx.nativeMlsV3Generation.findUnique({where:key,include:{members:true}});
    require(current&&(!v2||v2.state==="invalidated")&&(!v1||v1.state==="invalidated"),409,"invalidated");
    now=(await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`)[0].now;
    if(["pending","quarantined"].includes(current.state)&&current.expiresAt<=now){
      current=await tx.nativeMlsV3Generation.update({where:key,data:{state:"invalidated"},include:{members:true}});
    }
    if(current.state!=="invalidated"){
      const g=current, roster=g.members.slice().sort(memberOrder);
      require(roster.length===g.leafCount&&owners.length===g.ownerCount&&owners.every(o=>roster.filter(m=>m.ownerId===o).length>=1&&roster.filter(m=>m.ownerId===o).length<=2)&&
        roster.every(m=>rows.some(d=>d.id===m.deviceId&&d.ownerId===m.ownerId&&d.identity.accountUuid===m.accountUuid&&d.bindingPublicKey===m.bindingPublicKey&&d.claimedMlsPublicKey===m.mlsPublicKey))&&
        roster.some(m=>m.ownerId===g.coordinatorOwnerId&&m.deviceId===g.coordinatorDeviceId)&&new Set(roster.map(m=>m.mlsPublicKey)).size===roster.length&&
        rosterDigest(conversationId,g.generation,g.groupId,previousOf(g),g.coordinatorDeviceId,roster.map(m=>record(m,origin)))===g.rosterHash,409,"invalidated");
    }
  }else{
    require(!await tx.nativeMlsV3Generation.findFirst({where:{conversationId},select:{generation:true}}),409,"invalidated");
    now=(await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`)[0].now;
  }
  return {caller,rows,owners,conversationId,v1,v1Predecessor,v2,current,now,sessionCreatedAt:live[0]!.createdAt};
}

type Scope=Awaited<ReturnType<typeof lockNativeMlsV3Scope>>;
const latest=(s:Scope)=>scopeOf(s.current??s.v2??s.v1Predecessor);
const selected=(s:Scope)=>Boolean(s.current?.members.some(m=>m.deviceId===s.caller.id&&m.ownerId===s.caller.ownerId));
async function status(tx:Tx,s:Scope,conversationId:string,origin:string){
  const head=await tx.nativeMlsV3Head.findUnique({where:{conversationId}});
  const current=head?await tx.nativeMlsV3Generation.findUnique({where:{conversationId_generation:{conversationId,generation:head.generation}},include:{members:true}}):null;
  require((head===null)===(current===null),409,"invalidated");
  require(!await tx.nativeMlsV3Generation.findFirst({where:{conversationId,generation:{gt:head?.generation??0}},select:{generation:true}}),409,"invalidated");
  const visible=current&&current.state!=="invalidated"&&current.members.some(m=>m.deviceId===s.caller.id&&m.ownerId===s.caller.ownerId)?current:null;
  const roster=visible?visible.members.slice().sort(memberOrder).map(m=>record(m,origin)):[];
  const approvals=visible?await tx.nativeMlsV3Approval.findMany({where:{conversationId,generation:visible.generation},
    select:{deviceId:true,action:true,payload:true,transcript:true,signature:true},orderBy:[{deviceId:"asc"},{action:"asc"}]}):[];
  const packages=visible?await tx.nativeMlsV3Package.findMany({where:{conversationId,generation:visible.generation},
    select:{deviceId:true,claimedAt:true,expiresAt:true},orderBy:{deviceId:"asc"}}):[];
  const expected=roster.filter(m=>m.deviceId!==visible?.coordinatorDeviceId).map(m=>m.deviceId);
  const publishedDeviceIds=expected.filter(d=>packages.some(p=>p.deviceId===d));
  const claimedDeviceIds=expected.filter(d=>packages.some(p=>p.deviceId===d&&p.claimedAt));
  const hasPackage=Boolean(visible&&visible.state==="pending"&&expected.every(d=>packages.some(p=>p.deviceId===d&&p.expiresAt>s.now)));
  return {state:visible?.state??(current?.state==="invalidated"?"invalidated":"unrequested"),conversationId,
    generation:visible?.generation??null,rosterHash:visible?.rosterHash??null,coordinatorDeviceId:visible?.coordinatorDeviceId??null,
    groupId:visible?.groupId??null,epoch:visible?.epoch??null,roster,restartFrom:scopeOf(current??s.v2??s.v1Predecessor),
    previous:previousOf(current??s.v2),transitionReceipt:visible?.transitionReceipt??null,
    requestApproval:visible?{deviceId:visible.coordinatorDeviceId,action:"request",payload:visible.requestPayload,transcript:visible.requestTranscript,signature:visible.requestSignature}:null,
    eligibleMembers:s.owners.map(ownerId=>({ownerId,devices:s.rows.filter(d=>d.ownerId===ownerId).slice(0,8).map(d=>nativeMlsDeviceRecord(d,origin))})),
    peerDevices:s.rows.filter(d=>d.ownerId!==s.caller.ownerId).sort(rosterOrder).map(d=>nativeMlsDeviceRecord(d,origin)),
    consentedDeviceIds:approvals.filter(a=>a.action==="consent").map(a=>a.deviceId),
    confirmedDeviceIds:approvals.filter(a=>a.action==="confirm").map(a=>a.deviceId),approvals,hasPackage,publishedDeviceIds,claimedDeviceIds};
}
function requireCurrent(s:Scope,wanted:NativeMlsV3GroupScope){
  const g=s.current;require(g&&g.state!=="invalidated"&&selected(s),404,"not_found");
  require(same(scopeOf(g),wanted),409,"invalid_state");return g;
}
async function all(tx:Tx,s:Scope,action:"consent"|"confirm"){
  const g=s.current;require(g);
  const proofs=await tx.nativeMlsV3Approval.findMany({where:{conversationId:g.conversationId,generation:g.generation,deviceId:{in:g.members.map(m=>m.deviceId)},action},select:{payload:true}});
  if(proofs.length!==g.leafCount)return false;
  if(action==="consent")return true;
  // The tag is a public equality check over the independently derived MLS
  // exporter state, signed by each selected leaf. The relay never sees the
  // exporter secret or certifies its value. Reject a divergent group state.
  const tags=proofs.map(p=>bodies.confirm.parse(JSON.parse(p.payload)));
  return tags.every(t=>same(scopeOf(g),t)&&t.groupStateTag===tags[0]!.groupStateTag);
}
/** Internal media authority. Requires independently proven current
 * cookie/device operation; group credential/cryptographic trust is client-side. */
export async function requireCurrentNativeMlsV3Media(tx:Tx,s:Scope,wanted:NativeMlsV3GroupScope&{epoch:1}){
  const g=requireCurrent(s,wanted);
  require(g.state==="active"&&g.epoch===1&&wanted.epoch===1&&await all(tx,s,"consent")&&await all(tx,s,"confirm"),409,"invalid_state");
  return {conversationId:g.conversationId,generation:g.generation,groupId:g.groupId,rosterHash:g.rosterHash,epoch:1 as const,
    ownerId:s.caller.ownerId,deviceId:s.caller.id};
}
async function apply(tx:Tx,s:Scope,input:z.infer<typeof executeSchema>,transcript:string,origin:string,actor:Actor,mediaEnabled:boolean){
  const {conversationId,action,payload,signature}=input;
  let raw:unknown;try{raw=JSON.parse(payload);}catch{throw new Fault(400,"invalid_request");}
  const parsed=bodies[action].safeParse(raw);require(parsed.success&&JSON.stringify(raw)===payload,400,"invalid_request");
  if(action==="status")return status(tx,s,conversationId,origin);
  if(action==="request"){
    const q=bodies.request.parse(raw), roster=s.rows.filter(d=>q.selectedDeviceIds.includes(d.id)).sort(rosterOrder);
    require(roster.length===q.selectedDeviceIds.length,404,"not_found");
    require(q.selectedDeviceIds.includes(s.caller.id)&&s.owners.every(o=>roster.filter(d=>d.ownerId===o).length>=1&&roster.filter(d=>d.ownerId===o).length<=2)&&
      new Set(roster.map(d=>d.claimedMlsPublicKey)).size===roster.length);
    const prior=await tx.nativeMlsV3Generation.findUnique({where:{conversationId_transitionReceipt:{conversationId,transitionReceipt:q.receipt}}});
    if(prior){
      require(s.current?.generation===prior.generation&&prior.state!=="invalidated"&&prior.coordinatorDeviceId===s.caller.id&&prior.requestPayloadDigest===input.payloadDigest&&same(previousOf(prior),q.previous));
      return status(tx,s,conversationId,origin);
    }
    require(same(latest(s),q.previous));
    require(!await tx.nativeMlsDmV2Generation.findUnique({where:{conversationId_transitionReceipt:{conversationId,transitionReceipt:q.receipt}},select:{generation:true}}));
    require((await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:s.sessionCreatedAt}})).confirmed,403,"step_up_required");
    const next=(latest(s)?.generation??0)+1;require(next<=MAX_GENERATIONS,409,"limit_reached");
    if(!s.current)for(const ownerId of s.owners)require((await tx.nativeMlsV3Member.findMany({where:{ownerId},distinct:["conversationId"],select:{conversationId:true},take:8})).length<8,409,"limit_reached");
    const groupId="icmls_"+randomBytes(16).toString("hex"),rosterHash=rosterDigest(conversationId,next,groupId,q.previous,s.caller.id,roster.map(d=>nativeMlsDeviceRecord(d,origin)));
    if(s.current&&s.current.state!=="invalidated")await tx.nativeMlsV3Generation.update({where:{conversationId_generation:{conversationId,generation:s.current.generation}},data:{state:"invalidated"}});
    if(s.v2&&s.v2.state!=="invalidated")await tx.nativeMlsDmV2Generation.update({where:{conversationId_generation:{conversationId,generation:s.v2.generation}},data:{state:"invalidated"}});
    if(s.v1&&s.v1.state!=="invalidated")await tx.nativeMlsDmGeneration.update({where:{conversationId},data:{state:"invalidated"}});
    await tx.nativeMlsV3Generation.create({data:{conversationId,generation:next,groupId,
      previousGeneration:q.previous?.generation??null,previousGroupId:q.previous?.groupId??null,previousRosterHash:q.previous?.rosterHash??null,
      coordinatorOwnerId:s.caller.ownerId,coordinatorDeviceId:s.caller.id,ownerCount:s.owners.length,leafCount:roster.length,rosterHash,
      transitionReceipt:q.receipt,requestPayload:payload,requestPayloadDigest:input.payloadDigest,requestTranscript:transcript,requestSignature:signature,
      createdAt:s.now,expiresAt:new Date(s.now.getTime()+30*60_000)}});
    await tx.nativeMlsV3Member.createMany({data:roster.map(d=>({conversationId,generation:next,deviceId:d.id,ownerId:d.ownerId,
      accountUuid:d.identity.accountUuid,bindingPublicKey:d.bindingPublicKey,mlsPublicKey:d.claimedMlsPublicKey}))});
    if(s.current)await tx.nativeMlsV3Head.update({where:{conversationId},data:{generation:next}});
    else await tx.nativeMlsV3Head.create({data:{conversationId,generation:next,createdAt:s.now}});
    return status(tx,s,conversationId,origin);
  }
  const wanted=groupScope.parse(Object.fromEntries(Object.entries(raw as object).filter(([key])=>["generation","groupId","rosterHash"].includes(key))));
  const g=requireCurrent(s,wanted),generation=g.generation;
  const groupKey={conversationId_generation:{conversationId,generation}},memberKey={conversationId_generation_deviceId:{conversationId,generation,deviceId:s.caller.id}};
  const coordinator=g.coordinatorDeviceId===s.caller.id,consented=await all(tx,s,"consent");
  if(action==="consent"||action==="confirm"){
    require(action==="consent"?(g.state==="pending"||consented):consented&&g.epoch===1&&["quarantined","active"].includes(g.state));
    if(action==="confirm"){
      const q=bodies.confirm.parse(raw);
      const confirmed=await tx.nativeMlsV3Approval.findMany({where:{conversationId,generation,action:"confirm"},select:{payload:true}});
      require(confirmed.every(p=>{const proof=bodies.confirm.parse(JSON.parse(p.payload));return same(scopeOf(g),proof)&&proof.groupStateTag===q.groupStateTag;}));
    }
    const key={conversationId_generation_deviceId_action:{conversationId,generation,deviceId:s.caller.id,action}};
    const prior=await tx.nativeMlsV3Approval.findUnique({where:key});
    if(!prior)await tx.nativeMlsV3Approval.create({data:{conversationId,generation,deviceId:s.caller.id,action,payload,transcript,signature}});else require(prior.payload===payload);
    if(action==="confirm"&&g.state==="quarantined"&&await all(tx,s,"confirm"))await tx.nativeMlsV3Generation.update({where:groupKey,data:{state:"active"}});
    return status(tx,s,conversationId,origin);
  }
  require(consented);
  if(action==="publishPackage"){
    const q=bodies.publishPackage.parse(raw);require(!coordinator);
    require(verifyNativeMlsBinding(s.caller.bindingPublicKey,packageTranscript(nativeMlsDeviceRecord(s.caller,origin),conversationId,g,q.bytes),q.signature),409,"binding_invalid");
    const digest=hash(Buffer.from(q.bytes,"base64url")),prior=await tx.nativeMlsV3Package.findUnique({where:memberKey});
    if(prior){
      require(prior.deviceId===s.caller.id&&prior.digest===digest&&prior.bytes===q.bytes&&prior.signature===q.signature);
      const consumed=g.epoch===1&&g.seq>0&&["quarantined","active"].includes(g.state)&&prior.claimedAt!==null&&prior.claimedAt<prior.expiresAt;
      require((g.state==="pending"&&prior.expiresAt>s.now)||consumed);
    }else{
      require(g.state==="pending");
      await tx.nativeMlsV3Package.create({data:{digest,conversationId,generation,deviceId:s.caller.id,bytes:q.bytes,signature:q.signature,
        expiresAt:new Date(Math.min(s.now.getTime()+10*60_000,g.expiresAt.getTime()))}});
    }
    return {published:true};
  }
  const expected=g.members.slice().sort(memberOrder).filter(m=>m.deviceId!==g.coordinatorDeviceId).map(m=>m.deviceId);
  if(action==="claimPackages"){
    require(coordinator&&g.state==="pending");
    const packages=await tx.nativeMlsV3Package.findMany({where:{conversationId,generation}});
    require(packages.length===expected.length&&expected.every(d=>packages.some(p=>p.deviceId===d&&p.expiresAt>s.now)));
    const claimed=packages.filter(p=>p.claimedAt!==null).length;
    require(claimed===0||claimed===expected.length);
    if(!claimed){const result=await tx.nativeMlsV3Package.updateMany({where:{conversationId,generation,claimedAt:null},data:{claimedAt:s.now}});require(result.count===expected.length);}
    return {packages:expected.map(d=>{const p=packages.find(value=>value.deviceId===d)!;return {deviceId:d,bytes:p.bytes,signature:p.signature};})};
  }
  if(action==="read"){
    const q=bodies.read.parse(raw);require(g.state!=="active"||await all(tx,s,"confirm"));
    const events=await tx.nativeMlsV3Envelope.findMany({where:{conversationId,generation,seq:{gt:q.after}},orderBy:{seq:"asc"},take:16,
      select:{seq:true,kind:true,receipt:true,deviceId:true,bytes:true,welcome:true,attachmentIds:true}});
    // The library creates one MLS Welcome with recipient-specific encrypted
    // secrets. Only the exact approved noncoordinator leaves can retrieve it.
    return {events:events.map(({attachmentIds,...event})=>({...event,welcome:coordinator?null:event.welcome,...(attachmentIds.length?{attachmentIds}:{})}))};
  }
  const q=action==="commit"?bodies.commit.parse(raw):bodies.send.parse(raw);
  const receiptKey={conversationId_deviceId_receipt:{conversationId,deviceId:s.caller.id,receipt:q.receipt}};
  const prior=await tx.nativeMlsV3Envelope.findUnique({where:receiptKey});
  const kind=action==="commit"?"commit":"application",welcome=action==="commit"?bodies.commit.parse(raw).welcome:null;
  const attachmentIds=action==="send"?(bodies.send.parse(raw).attachmentIds??[]):[];
  if(attachmentIds.length){require(mediaEnabled,409,"invalid_state");await requireCurrentNativeMlsV3Media(tx,s,{...scopeOf(g)!,epoch:1});}
  if(prior){require(prior.generation===generation&&prior.kind===kind&&prior.bytes===q.bytes&&prior.welcome===welcome&&JSON.stringify(prior.attachmentIds)===JSON.stringify(attachmentIds));return {seq:prior.seq};}
  require(!await tx.nativeMlsDmEnvelope.findUnique({where:receiptKey,select:{seq:true}})&&!await tx.nativeMlsDmV2Envelope.findUnique({where:receiptKey,select:{seq:true}}));
  if(action==="commit"){
    require(coordinator&&g.state==="pending"&&g.epoch===0&&g.seq===0);
    const packages=await tx.nativeMlsV3Package.findMany({where:{conversationId,generation}});
    require(packages.length===expected.length&&expected.every(d=>packages.some(p=>p.deviceId===d&&p.claimedAt&&p.expiresAt>s.now)));
    await tx.nativeMlsV3Generation.update({where:groupKey,data:{state:"quarantined",epoch:1,seq:1}});
  }else{
    require(g.state==="active"&&g.epoch===1&&g.seq<512&&await all(tx,s,"confirm"));
    await tx.nativeMlsV3Generation.update({where:groupKey,data:{seq:g.seq+1}});
  }
  const seq=g.seq+1;
  await tx.nativeMlsV3Envelope.create({data:{conversationId,generation,seq,deviceId:s.caller.id,receipt:q.receipt,kind,bytes:q.bytes,welcome,attachmentIds,createdAt:s.now}});
  // The exact scoped opaque attachment is committed atomically with the
  // encrypted application envelope. No standalone/public bind route exists.
  await bindNativeMlsV3Media(tx,{conversationId,generation,groupId:g.groupId,rosterHash:g.rosterHash,ownerId:actor.userId,deviceId:s.caller.id,sessionId:actor.sessionId,receipt:q.receipt,seq,attachmentIds});
  return {seq};
}

export function nativeMlsDmV3PilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined):boolean{
  return env.E2EE_NATIVE_MLS_GROUP_PILOT==="true"&&nativeMlsDmV2PilotEnabled(env,origin);
}
/** A separate loopback test/development route. No production or ordinary chat cutover. */
export function registerNativeMlsDmV3Pilot(app:FastifyInstance,{db,origin,session,redis,mediaEnabled=false}:Options&{mediaEnabled?:boolean}){
  const limiter=(name:string,limit:number)=>createSharedRateLimiter({name:"native-mls-dm-v3-"+name,limit,windowMs:60_000,redis});
  const ip=limiter("ip",720),owner=limiter("owner",220);
  for(const route of ["challenge","execute"] as const)app.post(PREFIX+route,{bodyLimit:185_000},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    try{
      require(await ip.allow(req.ip),429,"rate_limited");
      require(req.headers.origin===origin&&!req.headers.authorization&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req);require(actor,401,"session_required");require(await owner.allow(actor.userId),429,"rate_limited");
      const parsed=(route==="challenge"?requestSchema:executeSchema).safeParse(req.body);require(parsed.success,400,"invalid_request");
      const input=parsed.data;require(input.expectedOwnerId===actor.userId,403,"forbidden");
      const result=await db.$transaction(async tx=>{
        const s=await lockNativeMlsV3Scope(tx,actor,input.deviceId,input.conversationId,origin);
        await tx.nativeMlsV3Challenge.deleteMany({where:{deviceId:input.deviceId,expiresAt:{lte:s.now}}});
        if(route==="challenge"){
          require(await tx.nativeMlsV3Challenge.count({where:{deviceId:input.deviceId}})<8,429,"rate_limited");
          const challengeId=randomBytes(32).toString("base64url"),expiresAt=new Date(s.now.getTime()+120000);
          await tx.nativeMlsV3Challenge.create({data:{id:challengeId,deviceId:input.deviceId,sessionId:actor.sessionId,conversationId:input.conversationId,
            action:input.action,origin,payloadDigest:input.payloadDigest,expiresAt,createdAt:s.now}});
          return {...input,challengeId,expiresAt:expiresAt.toISOString(),origin};
        }
        const data=executeSchema.parse(req.body);require(hash(data.payload)===data.payloadDigest,409,"binding_invalid");
        const c=await tx.nativeMlsV3Challenge.findFirst({where:{id:data.challengeId,deviceId:data.deviceId,sessionId:actor.sessionId,
          conversationId:data.conversationId,action:data.action,payloadDigest:data.payloadDigest,origin,expiresAt:{gt:s.now}}});require(c,409,"binding_invalid");
        const transcript=JSON.stringify([label,data.action,origin,actor.userId,c.id,data.deviceId,data.conversationId,c.expiresAt.toISOString(),c.payloadDigest]);
        require(verifyNativeMlsBinding(s.caller.bindingPublicKey,transcript,data.signature),409,"binding_invalid");
        const consumed=await tx.$executeRaw`DELETE FROM "native_mls_v3_challenge" WHERE id=${c.id} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`;
        require(consumed===1,409,"binding_invalid");return apply(tx,s,data,transcript,origin,actor,mediaEnabled);
      },{maxWait:3000,timeout:5000});
      return reply.send(result);
    }catch(error){
      const fault=error instanceof Fault?error:isUniqueViolation(error)?new Fault(409,"invalid_state"):new Fault(503,"unavailable");
      if(fault.status===429)reply.header("Retry-After","60");return reply.code(fault.status).send({error:fault.code});
    }
  });
}
