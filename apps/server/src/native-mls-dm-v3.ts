import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { ASYNC_DM, activationWindow, generationWindow, packageDeadline } from "./native-mls-admission-windows";
import type { FastifyInstance } from "fastify";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { publish as publishRealtime } from "@blabber/api/lib/realtime";
import { isUniqueViolation } from "@blabber/api/lib/prisma-errors";
import { dmNeedsRequest } from "@blabber/api/lib/chat";
import { stepUpState } from "@blabber/api/lib/step-up";
import { nativeMlsDmV2PilotEnabled } from "./native-mls-dm-v2";
import { verifiedPreviewOrigin, type NativeMlsPreviewAdmission } from "./native-mls-preview";
import { nativeMlsProductionRequestHost, nativeMlsProductionRoomAllowed } from "./native-mls-production";
import { nativeMlsProductionGroupCapability } from "./native-mls-production-group-lifecycle";
import { nativeMlsProductionDmCapability } from "./native-mls-production-lifecycle";
import { currentFileGrantTag } from "./native-mls-production-files";
import { bindNativeMlsV3Media } from "./native-mls-media-binding";
import { requireNativeAccountRecoveryForWrite } from "./native-account-recovery-gate";
import { verifyNativeMlsBinding, nativeMlsDeviceRecord, requireNativeMls as require,
  NativeMlsFault as Fault, nativeMlsAdmissionTransaction, type NativeMlsTx as Tx, type NativeMlsActor as Actor,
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
// Absolute parser ceiling, not an admission grant. The locked scope and selected tier enforce the actual bound.
const selectedIds=z.array(deviceId).min(2).max(16).refine(values=>values.every((value,i)=>!i||values[i-1]!<value));
const existingPolicyBinding=z.strictObject({policyId:z.literal("private-human-v1"),archiveClosedAt:z.string().datetime().refine(value=>{
  const date=new Date(value);return Number.isFinite(date.getTime())&&date.toISOString()===value;
})});
const actions=["status","request","consent","publishPackage","claimPackages","commit","read","confirm","send","approveCutover"] as const;
const actorBody={expectedOwnerId:id,deviceId,conversationId:id,action:z.enum(actions),payloadDigest:token(32)};
const requestSchema=z.strictObject(actorBody);
const executeSchema=z.strictObject({...actorBody,challengeId:token(32),signature:token(64),payload:z.string().min(2).max(177_000)});
const bodies={
  status:z.strictObject({}),request:z.strictObject({selectedDeviceIds:selectedIds,receipt,previous:groupScope.nullable(),nativeRequiredLegacyPolicy:existingPolicyBinding.optional(),capacityTier:z.literal("wide16").optional(),asyncSetup:z.literal(ASYNC_DM).optional()}),
  consent:groupScope,publishPackage:groupScope.extend({bytes:opaque,signature:token(64),packageExpiresAt:z.string().length(24).datetime({precision:3}).optional()}),claimPackages:groupScope,
  commit:groupScope.extend({receipt,bytes:opaque,welcome:opaque}),read:groupScope.extend({after:z.number().int().min(0).max(512)}),
  confirm:groupScope.extend({epoch:z.literal(1),groupStateTag:token(32)}),send:groupScope.extend({receipt,bytes:opaque,attachmentIds:z.array(token(32)).max(1).optional()}),
  approveCutover:groupScope.extend({epoch:z.literal(1),groupStateTag:token(32),receipt,expectedPlaintextWritesClosed:z.literal(false),intent:z.literal("close-legacy-plaintext"),approvalWindow:z.literal("24h").optional()}),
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
export async function lockNativeMlsV3Scope(tx:Tx,actor:Actor,callerDevice:string,conversationId:string,origin:string,wide16Enabled=false,productionDmLifecycle=false,asyncSetupAvailable=false){
  // Avoid locking arbitrary private conversations for outsiders. The parent row
  // is the same lock used by normal membership and the previous native routes.
  const allowed=await tx.$queryRaw<{id:string}[]>`SELECT c.id FROM "conversation" c WHERE c.id=${conversationId}
    AND EXISTS (SELECT 1 FROM "conversation_participant" p WHERE p."conversationId"=c.id AND p."userId"=${actor.userId} AND p.status='active') FOR UPDATE OF c`;
  require(allowed.length===1,404,"not_found");
  const conversation=await tx.conversation.findUnique({where:{id:conversationId},select:{type:true,isPublic:true,spaceId:true,plaintextWritesClosed:true,
    participants:{select:{userId:true,status:true,role:true}}}});
  require(conversation&&["dm","group"].includes(conversation.type)&&!conversation.isPublic&&!conversation.spaceId,404,"not_found");
  const [{frozen}]=await tx.$queryRaw<[{frozen:boolean}]>`SELECT incommon_native_existing_frozen_locked(${conversationId}) AS frozen`;
  const cutover=await tx.nativeMlsCutover.findUnique({where:{conversationId}});
  const requiredMarker=await tx.nativeMlsRequired.findUnique({where:{conversationId},select:{conversationId:true}});
  const existingMarker=await tx.nativeMlsExistingRequired.findUnique({where:{conversationId}});
  const nativeRequired=Boolean(requiredMarker),nativeRequiredLegacy=Boolean(existingMarker);
  // Global freeze prevents both ordinary and pre-policy native delivery before
  // a complete physical marker. No peer/device details exposed in the gap.
  require(!frozen||nativeRequiredLegacy,409,"native_policy_pending");
  require([cutover,requiredMarker,existingMarker].filter(Boolean).length<=1&&conversation.plaintextWritesClosed===Boolean(cutover||nativeRequired||nativeRequiredLegacy),404,"not_found");
  if(cutover||nativeRequired||nativeRequiredLegacy)require(!await tx.secureConversation.findUnique({where:{conversationId},select:{conversationId:true}}),404,"not_found");
  require(!await tx.project.findFirst({where:{conversationId},select:{id:true}}),404,"not_found");
  const wide16Available=Boolean(wide16Enabled&&nativeRequiredLegacy&&conversation.type==="group"&&
    (await tx.$queryRaw<[{capacity:number}]>`SELECT incommon_native_v3_owner_limit(${conversationId}) AS capacity`)[0].capacity===8);
  const members=conversation.participants.filter(p=>p.status==="active").sort((a,b)=>cmp(a.userId,b.userId));
  require(members.length>=2&&members.length<=(wide16Available?8:4)&&(conversation.type!=="dm"||members.length===2)&&members.some(p=>p.userId===actor.userId)&&
    members.every(p=>["owner","admin","moderator","member"].includes(p.role))&&conversation.participants.every(p=>["active","left","removed"].includes(p.status)),404,"not_found");
  const owners=members.map(p=>p.userId);
  // Ordinary invitation/privacy updates acquire owner then parent. We already
  // hold the parent, so never wait for those owner locks: fail closed and let
  // the user retry the exact operation after contention, before consuming proof.
  // NO KEY UPDATE still excludes account/lifecycle mutations, while allowing
  // unrelated foreign-key KEY SHARE locks.
  for(const owner of owners)require((await tx.$queryRaw<{id:string}[]>`SELECT id FROM "user" WHERE id=${owner} FOR NO KEY UPDATE SKIP LOCKED`).length===1,409,"retry_required");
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
  // For a birth-closed DM, "following"/"nobody" is a request policy:
  // an accepted active ordinary membership plus separately verified,
  // independently signed per-device consent establishes the native roster.
  // It never bypasses pending/declined membership, blocks, lifecycle checks
  // or later membership/privacy invalidation. Retain the stricter bilateral
  // check on historical candidates and cutovers.
  if(conversation.type==="dm"&&!nativeRequired&&!nativeRequiredLegacy){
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
  if(nativeRequired)require(!v1&&!v1Predecessor&&!v2Head&&!v2,409,"invalidated");
  await tx.$queryRaw`SELECT "conversationId" FROM "native_mls_v3_head" WHERE "conversationId"=${conversationId} FOR UPDATE`;
  const head=await tx.nativeMlsV3Head.findUnique({where:{conversationId}});
  if(cutover){
    require(head&&head.generation>=cutover.generation,409,"invalidated");
    const first=await tx.nativeMlsV3Generation.findUnique({where:{conversationId_generation:{conversationId,generation:cutover.generation}},select:{groupId:true,rosterHash:true}});
    require(first?.groupId===cutover.groupId&&first.rosterHash===cutover.rosterHash,409,"invalidated");
  }
  let current=null, asyncSetup=false;
  // Use fresh authoritative time after all potentially contended locks for
  // package and transition expiry, not the earlier eligibility snapshot.
  let now=eligibilityNow;
  if(head){
    const key={conversationId_generation:{conversationId,generation:head.generation}};
    await tx.$queryRaw`SELECT generation FROM "native_mls_v3_generation" WHERE "conversationId"=${conversationId} AND generation=${head.generation} FOR UPDATE`;
    current=await tx.nativeMlsV3Generation.findUnique({where:key,include:{members:true}});
    require(current&&(!v2||v2.state==="invalidated")&&(!v1||v1.state==="invalidated"),409,"invalidated");
    now=(await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`)[0].now;
    // A longer setup is an immutable, signed choice made on the guarded
    // ordinary-DM route. Other transports cannot inherit its longer clocks.
    let boundRequest;
    try{boundRequest=bodies.request.parse(JSON.parse(current.requestPayload));}catch{throw new Fault(409,"invalidated");}
    asyncSetup=boundRequest.asyncSetup===ASYNC_DM;
    if(asyncSetup){
      require(productionDmLifecycle&&conversation.type==="dm"&&current.capacityTier==="base8"&&
        current.ownerCount===2&&current.requestPayloadDigest===hash(current.requestPayload)&&
        current.transitionReceipt===boundRequest.receipt&&
        verifyRetainedProof(current,origin,"request",{deviceId:current.coordinatorDeviceId,payload:current.requestPayload,transcript:current.requestTranscript,signature:current.requestSignature}),
        409,"invalidated");
    }
    if(["pending","quarantined"].includes(current.state)&&current.expiresAt<=now){
      current=await tx.nativeMlsV3Generation.update({where:key,data:{state:"invalidated"},include:{members:true}});
    }
    if(current.state!=="invalidated"){
      const g=current, roster=g.members.slice().sort(memberOrder);
      // Refuse mismatched tier or payload on the immutable live generation. Never enlarge a base generation.
      require(g.capacityTier===(owners.length>4?"wide16":"base8")&&(g.capacityTier!=="wide16"||wide16Available),409,"invalidated");
      const boundTier=boundRequest.capacityTier;
      require(boundTier===(g.capacityTier==="wide16"?"wide16":undefined),409,"invalidated");
      require(roster.length===g.leafCount&&owners.length===g.ownerCount&&owners.every(o=>roster.filter(m=>m.ownerId===o).length>=1&&roster.filter(m=>m.ownerId===o).length<=2)&&
        roster.every(m=>rows.some(d=>d.id===m.deviceId&&d.ownerId===m.ownerId&&d.identity.accountUuid===m.accountUuid&&d.bindingPublicKey===m.bindingPublicKey&&d.claimedMlsPublicKey===m.mlsPublicKey))&&
        roster.some(m=>m.ownerId===g.coordinatorOwnerId&&m.deviceId===g.coordinatorDeviceId)&&new Set(roster.map(m=>m.mlsPublicKey)).size===roster.length&&
        rosterDigest(conversationId,g.generation,g.groupId,previousOf(g),g.coordinatorDeviceId,roster.map(m=>record(m,origin)))===g.rosterHash,409,"invalidated");
    }
  }else{
    require(!await tx.nativeMlsV3Generation.findFirst({where:{conversationId},select:{generation:true}}),409,"invalidated");
    now=(await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`)[0].now;
  }
  if(existingMarker){
    const baseline=previousOf({previousGeneration:existingMarker.predecessorGeneration,previousGroupId:existingMarker.predecessorGroupId,previousRosterHash:existingMarker.predecessorRosterHash});
    const actual=scopeOf(current??v2??v1Predecessor),baselineGeneration=baseline?.generation??0;
    require((actual?.generation??0)>=baselineGeneration,409,"invalidated");
    if((actual?.generation??0)===baselineGeneration){
      require(same(actual,baseline)&&(!current||current.state==="invalidated")&&(!v2||v2.state==="invalidated")&&(!v1||v1.state==="invalidated"),409,"invalidated");
    }else{
      const first=await tx.nativeMlsV3Generation.findUnique({where:{conversationId_generation:{conversationId,generation:baselineGeneration+1}},select:{requestPayload:true,previousGeneration:true,previousGroupId:true,previousRosterHash:true}});
      require(first&&same(previousOf(first),baseline),409,"invalidated");
      let binding:unknown;
      try{binding=bodies.request.parse(JSON.parse(first.requestPayload)).nativeRequiredLegacyPolicy;}catch{/* fail closed below */}
      require(existingMarker.policyId==="private-human-v1"&&JSON.stringify(binding)===JSON.stringify({policyId:existingMarker.policyId,archiveClosedAt:existingMarker.archiveClosedAt.toISOString()}),409,"invalidated");
    }
  }
  return {caller,rows,owners,wide16Available,productionDmLifecycle,asyncSetupAvailable,asyncSetup,conversationId,origin,v1,v1Predecessor,v2,current,cutover,nativeRequired,nativeRequiredLegacy,existingMarker,plaintextWritesClosed:conversation.plaintextWritesClosed,now,sessionCreatedAt:live[0]!.createdAt};
}

type Scope=Awaited<ReturnType<typeof lockNativeMlsV3Scope>>;
const latest=(s:Scope)=>scopeOf(s.current??s.v2??s.v1Predecessor);
const selected=(s:Scope)=>Boolean(s.current?.members.some(m=>m.deviceId===s.caller.id&&m.ownerId===s.caller.ownerId));
type Group=NonNullable<Scope["current"]>;
type ActivationPayload=z.infer<typeof bodies.approveCutover>;
type RetainedProof={deviceId:string;payload:string;transcript:string;signature:string};
// Verify retained evidence again against the immutable selected leaf, exact
// origin, signed application domain/action, conversation, payload digest and
// canonical one-shot challenge transcript. A stored row is not a trust oracle.
function verifyRetainedProof(g:Group,origin:string,action:"request"|"consent"|"confirm"|"approveCutover",proof:RetainedProof):Date|null{
  try{
    const member=g.members.find(m=>m.deviceId===proof.deviceId);
    if(!member||!token(64).safeParse(proof.signature).success)return null;
    const transcript=z.tuple([z.literal(label),z.literal(action),z.string().max(512),id,token(32),deviceId,id,z.string(),token(32)]).parse(JSON.parse(proof.transcript));
    const expiry=new Date(transcript[7]);
    if(JSON.stringify(transcript)!==proof.transcript||JSON.stringify(JSON.parse(proof.payload))!==proof.payload||
      transcript[2]!==origin||transcript[3]!==member.ownerId||transcript[5]!==member.deviceId||transcript[6]!==g.conversationId||
      expiry.toISOString()!==transcript[7]||transcript[8]!==hash(proof.payload)||!verifyNativeMlsBinding(member.bindingPublicKey,proof.transcript,proof.signature))return null;
    return expiry;
  }catch{return null;}
}
async function confirmedTag(tx:Tx,g:Group,origin:string):Promise<string|null>{
  const proofs=await tx.nativeMlsV3Approval.findMany({where:{conversationId:g.conversationId,generation:g.generation,deviceId:{in:g.members.map(m=>m.deviceId)},action:"confirm"}});
  if(proofs.length!==g.leafCount)return null;
  try{
    const tags=proofs.map(p=>bodies.confirm.parse(JSON.parse(p.payload)));
    return tags.every((t,i)=>same(scopeOf(g),t)&&t.groupStateTag===tags[0]!.groupStateTag&&Boolean(verifyRetainedProof(g,origin,"confirm",proofs[i]!)))?tags[0]!.groupStateTag:null;
  }catch{return null;}
}
async function cutoverBlocked(tx:Tx,conversationId:string):Promise<"pending_legacy_writes"|"competing_transport"|null>{
  if(await tx.secureConversation.findUnique({where:{conversationId},select:{conversationId:true}}))return "competing_transport";
  const [{pending}]=await tx.$queryRaw<[{pending:boolean}]>`SELECT incommon_cutover_has_pending_messages(${conversationId}) OR EXISTS
    (SELECT 1 FROM "conversation" WHERE id=${conversationId} AND "legacyChatUploadUntil">(clock_timestamp() AT TIME ZONE 'UTC')) AS pending`;
  return pending?"pending_legacy_writes":null;
}
async function validActivationApprovals(tx:Tx,g:Group,tag:string,origin:string,now:Date,finalized=false){
  const proofs=await tx.nativeMlsCutoverApproval.findMany({where:{conversationId:g.conversationId,generation:g.generation},orderBy:{deviceId:"asc"}});
  const asyncSetup=bodies.request.parse(JSON.parse(g.requestPayload)).asyncSetup===ASYNC_DM;
  const sessions=finalized?[]:await tx.session.findMany({where:{id:{in:[...new Set(proofs.map(p=>p.sessionId))]},expiresAt:{gt:now}},select:{id:true,userId:true}});
  return proofs.filter(p=>{
    try{
      const parsed=bodies.approveCutover.safeParse(JSON.parse(p.payload));
      const challengeExpiry=verifyRetainedProof(g,origin,"approveCutover",p);
      // A retained challenge's two-minute window and five-second DB tx bound
      // also prevent an ancient valid signature being assigned a new approval time.
      return parsed.success&&(!parsed.data.approvalWindow||asyncSetup)&&
        p.expiresAt>p.approvedAt&&p.expiresAt.getTime()<=p.approvedAt.getTime()+activationWindow(parsed.data.approvalWindow==="24h")&&
        challengeExpiry&&p.approvedAt.getTime()>=challengeExpiry.getTime()-120_000&&p.approvedAt.getTime()<=challengeExpiry.getTime()+5_000&&
        same(scopeOf(g),parsed.data)&&parsed.data.receipt===p.receipt&&parsed.data.groupStateTag===tag&&p.groupStateTag===tag&&
        g.members.some(m=>m.deviceId===p.deviceId&&m.ownerId===p.ownerId)&&p.invalidatedAt===null&&
        (finalized||p.expiresAt>now&&sessions.some(v=>v.id===p.sessionId&&v.userId===p.ownerId));
    }catch{return false;}
  });
}
async function status(tx:Tx,s:Scope,conversationId:string,origin:string,cutoverEnabled:boolean){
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
  const marker=await tx.nativeMlsCutover.findUnique({where:{conversationId}});
  const ordinary=await tx.conversation.findUniqueOrThrow({where:{id:conversationId},select:{plaintextWritesClosed:true}});
  require([marker,s.nativeRequired,s.nativeRequiredLegacy].filter(Boolean).length<=1&&ordinary.plaintextWritesClosed===Boolean(marker||s.nativeRequired||s.nativeRequiredLegacy),409,"invalidated");
  const tag=visible?.state==="active"?await confirmedTag(tx,visible,origin):null;
  const firstClosed=Boolean(marker&&visible&&same(scopeOf(marker),scopeOf(visible)));
  const blocked=visible?.state==="active"&&tag&&!marker&&!s.nativeRequired&&!s.nativeRequiredLegacy&&cutoverEnabled?await cutoverBlocked(tx,conversationId):null;
  const liveNow=(await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`)[0].now;
  const activation=visible&&tag&&!s.nativeRequired&&!s.nativeRequiredLegacy&&(!marker||firstClosed)?await validActivationApprovals(tx,visible,tag,origin,liveNow,firstClosed):[];
  if(firstClosed)require(marker&&activation.length===marker.activationDeviceIds.length&&activation.every((a,i)=>a.deviceId===marker.activationDeviceIds[i]&&a.receipt===marker.activationReceiptIds[i]),409,"invalidated");
  return {state:visible?.state??(current?.state==="invalidated"?"invalidated":"unrequested"),conversationId,
    ...(s.asyncSetupAvailable?{asyncSetupAvailable:true}:{}),
    ...(visible&&bodies.request.parse(JSON.parse(visible.requestPayload)).asyncSetup===ASYNC_DM?{asyncSetup:ASYNC_DM}:{}),
    ...(s.wide16Available?{wide16Available:true}:{}),...(visible?.capacityTier==="wide16"?{capacityTier:"wide16"}:{}),
    generation:visible?.generation??null,rosterHash:visible?.rosterHash??null,coordinatorDeviceId:visible?.coordinatorDeviceId??null,
    groupId:visible?.groupId??null,epoch:visible?.epoch??null,roster,restartFrom:scopeOf(current??s.v2??s.v1Predecessor),
    previous:previousOf(current??s.v2),transitionReceipt:visible?.transitionReceipt??null,
    requestApproval:visible?{deviceId:visible.coordinatorDeviceId,action:"request",payload:visible.requestPayload,transcript:visible.requestTranscript,signature:visible.requestSignature}:null,
    caller:nativeMlsDeviceRecord(s.caller,origin),
    eligibleMembers:s.owners.map(ownerId=>({ownerId,devices:s.rows.filter(d=>d.ownerId===ownerId).slice(0,8).map(d=>nativeMlsDeviceRecord(d,origin))})),
    peerDevices:s.rows.filter(d=>d.ownerId!==s.caller.ownerId).sort(rosterOrder).map(d=>nativeMlsDeviceRecord(d,origin)),
    consentedDeviceIds:approvals.filter(a=>a.action==="consent").map(a=>a.deviceId),
    confirmedDeviceIds:approvals.filter(a=>a.action==="confirm").map(a=>a.deviceId),approvals,hasPackage,publishedDeviceIds,claimedDeviceIds,
    plaintextWritesClosed:ordinary.plaintextWritesClosed,nativeRequired:s.nativeRequired,nativeRequiredLegacy:s.nativeRequiredLegacy,
    nativeRequiredLegacyArchive:s.existingMarker?{policyId:s.existingMarker.policyId,archiveClosedAt:s.existingMarker.archiveClosedAt.toISOString(),requiredAt:s.existingMarker.requiredAt.toISOString(),
      legacyUploadDrainUntil:s.existingMarker.legacyUploadDrainUntil?.toISOString()??null,
      predecessor:previousOf({previousGeneration:s.existingMarker.predecessorGeneration,previousGroupId:s.existingMarker.predecessorGroupId,previousRosterHash:s.existingMarker.predecessorRosterHash})}:null,
    legacyUploadDrainPending:Boolean(s.existingMarker?.legacyUploadDrainUntil&&s.existingMarker.legacyUploadDrainUntil>liveNow),
    nativeCutover:marker?{generation:marker.generation,groupId:marker.groupId,rosterHash:marker.rosterHash,archiveClosedAt:marker.archiveClosedAt.toISOString()}:null,
    cutoverAvailable:Boolean(cutoverEnabled&&visible?.state==="active"&&tag&&!marker&&!s.nativeRequired&&!s.nativeRequiredLegacy&&!blocked),cutoverBlocked:blocked,
    activationApprovedDeviceIds:activation.map(a=>a.deviceId),activationApprovals:activation.map(a=>({deviceId:a.deviceId,action:"approveCutover" as const,payload:a.payload,transcript:a.transcript,signature:a.signature}))};
}
function requireCurrent(s:Scope,wanted:NativeMlsV3GroupScope){
  const g=s.current;require(g&&g.state!=="invalidated"&&selected(s),404,"not_found");
  require(same(scopeOf(g),wanted),409,"invalid_state");return g;
}
async function all(tx:Tx,s:Scope,action:"consent"|"confirm"){
  const g=s.current;require(g);
  if(action==="confirm")return Boolean(await confirmedTag(tx,g,s.origin));
  const proofs=await tx.nativeMlsV3Approval.findMany({where:{conversationId:g.conversationId,generation:g.generation,deviceId:{in:g.members.map(m=>m.deviceId)},action}});
  if(proofs.length!==g.leafCount)return false;
  try{return proofs.every(p=>same(scopeOf(g),bodies.consent.parse(JSON.parse(p.payload)))&&Boolean(verifyRetainedProof(g,s.origin,"consent",p)));}catch{return false;}
}
/** Internal media authority. Requires independently proven current
 * cookie/device operation; group credential/cryptographic trust is client-side. */
export async function requireCurrentNativeMlsV3Media(tx:Tx,s:Scope,wanted:NativeMlsV3GroupScope&{epoch:1}){
  const g=requireCurrent(s,wanted);
  require(!s.existingMarker?.legacyUploadDrainUntil||s.existingMarker.legacyUploadDrainUntil<=s.now,409,"invalid_state");
  require(g.state==="active"&&g.epoch===1&&wanted.epoch===1&&await all(tx,s,"consent")&&await all(tx,s,"confirm"),409,"invalid_state");
  return {conversationId:g.conversationId,generation:g.generation,groupId:g.groupId,rosterHash:g.rosterHash,epoch:1 as const,
    ownerId:s.caller.ownerId,deviceId:s.caller.id};
}
async function approveCutover(tx:Tx,s:Scope,g:Group,q:ActivationPayload,input:z.infer<typeof executeSchema>,transcript:string,actor:Actor,origin:string,cutoverEnabled:boolean,changed:{value:boolean}){
  require(!s.nativeRequired&&!s.nativeRequiredLegacy&&(!q.approvalWindow||s.asyncSetup),409,"invalid_state");
  require(g.state==="active"&&g.epoch===1&&await all(tx,s,"consent"));
  const tag=await confirmedTag(tx,g,origin);require(tag&&tag===q.groupStateTag,409,"invalid_state");
  const key={conversationId_generation_deviceId:{conversationId:g.conversationId,generation:g.generation,deviceId:s.caller.id}};
  const prior=await tx.nativeMlsCutoverApproval.findUnique({where:key});
  if(s.cutover){
    // Lost final ACK is a read of the exact immutable first activation, not
    // another vote, reopening or authorization for a successor group.
    require(same(scopeOf(s.cutover),scopeOf(g))&&prior?.receipt===q.receipt&&prior.payload===input.payload,409,"invalid_state");
    return status(tx,s,g.conversationId,origin,cutoverEnabled);
  }
  require(cutoverEnabled,403,"cutover_disabled");
  require(!s.plaintextWritesClosed,409,"invalid_state");
  const blocked=await cutoverBlocked(tx,g.conversationId);require(!blocked,409,blocked??"invalid_state");
  const [{now}]=await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  const priorSession=prior?await tx.session.findUnique({where:{id:prior.sessionId},select:{userId:true,expiresAt:true}}):null;
  const priorValid=Boolean(prior&&prior.invalidatedAt===null&&prior.expiresAt>now&&priorSession?.userId===prior.ownerId&&priorSession.expiresAt>now&&prior.sessionId===actor.sessionId);
  if(prior?.receipt===q.receipt){
    require(priorValid,409,"cutover_approval_expired");
    require(prior.payload===input.payload,409,"invalid_state");
  }else{
    // A previous pending receipt can never be renewed. Explicit reapproval
    // after expiration/session change uses a fresh receipt under fresh step-up.
    require(!priorValid,409,"invalid_state");
    const used=await tx.nativeMlsCutoverReceipt.findUnique({where:{conversationId_generation_receipt:{conversationId:g.conversationId,generation:g.generation,receipt:q.receipt}}});
    require(!used,409,used?.deviceId===s.caller.id?"cutover_approval_expired":"invalid_state");
    require((await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:s.sessionCreatedAt}})).confirmed,403,"step_up_required");
    const session=await tx.session.findUnique({where:{id:actor.sessionId},select:{userId:true,expiresAt:true}});
    const [{now:approvedAt}]=await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
    require(session?.userId===actor.userId&&session.expiresAt>approvedAt,401,"session_required");
    const expiresAt=new Date(Math.min(session.expiresAt.getTime(),approvedAt.getTime()+activationWindow(q.approvalWindow==="24h")));
    await tx.nativeMlsCutoverReceipt.create({data:{conversationId:g.conversationId,generation:g.generation,deviceId:s.caller.id,receipt:q.receipt,createdAt:approvedAt}});
    const proof={ownerId:s.caller.ownerId,sessionId:actor.sessionId,receipt:q.receipt,groupStateTag:tag,payload:input.payload,transcript,signature:input.signature,approvedAt,expiresAt,invalidatedAt:null};
    if(prior)await tx.nativeMlsCutoverApproval.update({where:key,data:proof});
    else await tx.nativeMlsCutoverApproval.create({data:{conversationId:g.conversationId,generation:g.generation,deviceId:s.caller.id,...proof}});
    changed.value=true;
  }
  // Re-lock every selected approval session, not just this caller. A logout,
  // deletion, expiry or replacement before admission invalidates unanimity.
  const pending=await tx.nativeMlsCutoverApproval.findMany({where:{conversationId:g.conversationId,generation:g.generation,invalidatedAt:null},select:{sessionId:true}});
  for(const sessionId of [...new Set(pending.map(p=>p.sessionId))].sort())await tx.$queryRaw`SELECT id FROM "session" WHERE id=${sessionId} FOR SHARE`;
  const [{now:closedAt}]=await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  const approvals=await validActivationApprovals(tx,g,tag,origin,closedAt);
  if(approvals.length===g.leafCount){
    const finalBlocked=await cutoverBlocked(tx,g.conversationId);require(!finalBlocked,409,finalBlocked??"invalid_state");
    // The marker and ordinary write fence are one DB transaction under the
    // ordinary parent lock, with independent trigger validation and a deferred
    // assertion preventing a dangling marker or a competing Matrix config.
    await tx.nativeMlsCutover.create({data:{conversationId:g.conversationId,generation:g.generation,groupId:g.groupId,rosterHash:g.rosterHash,groupStateTag:tag,
      archiveMemberIds:[...s.owners].sort(),archiveClosedAt:closedAt,activationDeviceIds:approvals.map(p=>p.deviceId),activationReceiptIds:approvals.map(p=>p.receipt)}});
    await tx.conversation.update({where:{id:g.conversationId},data:{plaintextWritesClosed:true}});
    changed.value=true;
  }
  return status(tx,s,g.conversationId,origin,cutoverEnabled);
}
async function apply(tx:Tx,s:Scope,input:z.infer<typeof executeSchema>,transcript:string,origin:string,actor:Actor,mediaEnabled:boolean,cutoverEnabled:boolean,changed:{value:boolean},productionMediaEnabled=false){
  const {conversationId,action,payload,signature}=input;
  let raw:unknown;try{raw=JSON.parse(payload);}catch{throw new Fault(400,"invalid_request");}
  const parsed=bodies[action].safeParse(raw);require(parsed.success&&JSON.stringify(raw)===payload,400,"invalid_request");
  // Observe a changed session only after verifying the device's exact signed
  // proof. An unsigned challenge request cannot revoke another leaf's intent.
  if(!s.cutover&&!s.nativeRequired&&!s.nativeRequiredLegacy&&s.current){
    const invalidated=await tx.nativeMlsCutoverApproval.updateMany({where:{conversationId,generation:s.current.generation,deviceId:s.caller.id,sessionId:{not:actor.sessionId},invalidatedAt:null},data:{invalidatedAt:s.now}});
    if(invalidated.count>0)changed.value=true;
  }
  if(action==="status"){
    const value=await status(tx,s,conversationId,origin,cutoverEnabled);
    if(productionMediaEnabled&&value.state==="active"&&s.cutover&&s.plaintextWritesClosed&&!s.nativeRequired&&!s.nativeRequiredLegacy&&
      value.epoch===1&&value.nativeCutover&&s.current&&await all(tx,s,"consent")&&await all(tx,s,"confirm")&&await currentFileGrantTag(tx,s.owners))
      return {...value,mediaV1Available:true as const};
    return value;
  }
  if(action==="request"){
    const q=bodies.request.parse(raw), roster=s.rows.filter(d=>q.selectedDeviceIds.includes(d.id)).sort(rosterOrder);
    require(s.existingMarker?q.nativeRequiredLegacyPolicy?.policyId===s.existingMarker.policyId&&q.nativeRequiredLegacyPolicy.archiveClosedAt===s.existingMarker.archiveClosedAt.toISOString():q.nativeRequiredLegacyPolicy===undefined,409,"invalid_state");
    require(!q.asyncSetup||s.productionDmLifecycle&&s.asyncSetupAvailable&&s.owners.length===2&&!s.nativeRequired&&!s.nativeRequiredLegacy,409,"invalid_state");
    const wide=s.owners.length>4||q.selectedDeviceIds.length>8;
    require(q.capacityTier===(wide?"wide16":undefined)&&(!wide||s.wide16Available),409,"invalid_state");
    require(roster.length===q.selectedDeviceIds.length,404,"not_found");
    require(q.selectedDeviceIds.includes(s.caller.id)&&s.owners.every(o=>roster.filter(d=>d.ownerId===o).length>=1&&roster.filter(d=>d.ownerId===o).length<=2)&&
      new Set(roster.map(d=>d.claimedMlsPublicKey)).size===roster.length);
    const prior=await tx.nativeMlsV3Generation.findUnique({where:{conversationId_transitionReceipt:{conversationId,transitionReceipt:q.receipt}}});
    if(prior){
      require(s.current?.generation===prior.generation&&prior.state!=="invalidated"&&prior.coordinatorDeviceId===s.caller.id&&prior.requestPayloadDigest===input.payloadDigest&&same(previousOf(prior),q.previous));
      return status(tx,s,conversationId,origin,cutoverEnabled);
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
    // Give the independent DB trigger the actual, session-locked caller.
    // The local setting expires with this transaction; it grants no privilege.
    if(q.asyncSetup)await tx.$queryRaw`SELECT set_config('incommon.ordinary_dm_async_session_id',${actor.sessionId},true)`;
    await tx.nativeMlsV3Generation.create({data:{conversationId,generation:next,groupId,
      previousGeneration:q.previous?.generation??null,previousGroupId:q.previous?.groupId??null,previousRosterHash:q.previous?.rosterHash??null,
      coordinatorOwnerId:s.caller.ownerId,coordinatorDeviceId:s.caller.id,capacityTier:wide?"wide16":"base8",ownerCount:s.owners.length,leafCount:roster.length,rosterHash,
      transitionReceipt:q.receipt,requestPayload:payload,requestPayloadDigest:input.payloadDigest,requestTranscript:transcript,requestSignature:signature,
      createdAt:s.now,expiresAt:new Date(s.now.getTime()+generationWindow(q.asyncSetup===ASYNC_DM))}});
    await tx.nativeMlsV3Member.createMany({data:roster.map(d=>({conversationId,generation:next,deviceId:d.id,ownerId:d.ownerId,
      accountUuid:d.identity.accountUuid,bindingPublicKey:d.bindingPublicKey,mlsPublicKey:d.claimedMlsPublicKey}))});
    if(s.current)await tx.nativeMlsV3Head.update({where:{conversationId},data:{generation:next}});
    else await tx.nativeMlsV3Head.create({data:{conversationId,generation:next,createdAt:s.now}});
    changed.value=true;
    return status(tx,s,conversationId,origin,cutoverEnabled);
  }
  const wanted=groupScope.parse(Object.fromEntries(Object.entries(raw as object).filter(([key])=>["generation","groupId","rosterHash"].includes(key))));
  const g=requireCurrent(s,wanted),generation=g.generation;
  const groupKey={conversationId_generation:{conversationId,generation}},memberKey={conversationId_generation_deviceId:{conversationId,generation,deviceId:s.caller.id}};
  const coordinator=g.coordinatorDeviceId===s.caller.id,consented=await all(tx,s,"consent");
  if(action==="approveCutover")return approveCutover(tx,s,g,bodies.approveCutover.parse(raw),input,transcript,actor,origin,cutoverEnabled,changed);
  if(action==="consent"||action==="confirm"){
    require(action==="consent"?(g.state==="pending"||consented):consented&&g.epoch===1&&["quarantined","active"].includes(g.state));
    if(action==="confirm"){
      const q=bodies.confirm.parse(raw);
      const confirmed=await tx.nativeMlsV3Approval.findMany({where:{conversationId,generation,action:"confirm"},select:{payload:true}});
      require(confirmed.every(p=>{const proof=bodies.confirm.parse(JSON.parse(p.payload));return same(scopeOf(g),proof)&&proof.groupStateTag===q.groupStateTag;}));
    }
    const key={conversationId_generation_deviceId_action:{conversationId,generation,deviceId:s.caller.id,action}};
    const prior=await tx.nativeMlsV3Approval.findUnique({where:key});
    if(!prior){await tx.nativeMlsV3Approval.create({data:{conversationId,generation,deviceId:s.caller.id,action,payload,transcript,signature}});changed.value=true;}
    else require(prior.payload===payload);
    if(action==="confirm"&&g.state==="quarantined"&&await all(tx,s,"confirm")){await tx.nativeMlsV3Generation.update({where:groupKey,data:{state:"active"}});changed.value=true;}
    return status(tx,s,conversationId,origin,cutoverEnabled);
  }
  if(action==="publishPackage"){
    if(!consented){
      // An absent coordinator does not prevent an already-consenting leaf
      // from depositing its own public, one-use package for this exact
      // fingerprint roster. Claim, commit, envelope read and delivery still
      // require independent unanimous consent below.
      require(s.asyncSetup&&g.state==="pending",409,"invalid_state");
      const own=await tx.nativeMlsV3Approval.findUnique({where:{conversationId_generation_deviceId_action:{conversationId,generation,deviceId:s.caller.id,action:"consent"}}});
      require(own&&same(scopeOf(g),bodies.consent.parse(JSON.parse(own.payload)))&&verifyRetainedProof(g,origin,"consent",own),409,"invalid_state");
    }
    const q=bodies.publishPackage.parse(raw);require(!coordinator&&s.asyncSetup===Boolean(q.packageExpiresAt));
    require(verifyNativeMlsBinding(s.caller.bindingPublicKey,packageTranscript(nativeMlsDeviceRecord(s.caller,origin),conversationId,g,q.bytes),q.signature),409,"binding_invalid");
    const digest=hash(Buffer.from(q.bytes,"base64url")),prior=await tx.nativeMlsV3Package.findUnique({where:memberKey});
    if(prior){
      require(prior.deviceId===s.caller.id&&prior.digest===digest&&prior.bytes===q.bytes&&prior.signature===q.signature);
      if(q.packageExpiresAt)require(prior.expiresAt.getTime()===Math.min(Date.parse(q.packageExpiresAt),g.expiresAt.getTime()));
      const consumed=g.epoch===1&&g.seq>0&&["quarantined","active"].includes(g.state)&&prior.claimedAt!==null&&prior.claimedAt<prior.expiresAt;
      require((g.state==="pending"&&prior.expiresAt>s.now)||consumed);
    }else{
      require(g.state==="pending");
      const expiresAt=packageDeadline(s.now,g.expiresAt,q.packageExpiresAt);
      require(expiresAt,409,"invalid_state");
      await tx.nativeMlsV3Package.create({data:{digest,conversationId,generation,deviceId:s.caller.id,bytes:q.bytes,signature:q.signature,expiresAt}});
      changed.value=true;
    }
    return {published:true};
  }
  require(consented);
  const expected=g.members.slice().sort(memberOrder).filter(m=>m.deviceId!==g.coordinatorDeviceId).map(m=>m.deviceId);
  if(action==="claimPackages"){
    require(coordinator&&g.state==="pending");
    const packages=await tx.nativeMlsV3Package.findMany({where:{conversationId,generation}});
    require(packages.length===expected.length&&expected.every(d=>packages.some(p=>p.deviceId===d&&p.expiresAt>s.now)));
    const claimed=packages.filter(p=>p.claimedAt!==null).length;
    require(claimed===0||claimed===expected.length);
    if(!claimed){const result=await tx.nativeMlsV3Package.updateMany({where:{conversationId,generation,claimedAt:null},data:{claimedAt:s.now}});require(result.count===expected.length);changed.value=true;}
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
  if(attachmentIds.length){
    require(mediaEnabled||productionMediaEnabled,409,"invalid_state");
    await requireCurrentNativeMlsV3Media(tx,s,{...scopeOf(g)!,epoch:1});
    if(productionMediaEnabled){
      const grant=await currentFileGrantTag(tx,s.owners);
      require(s.cutover&&s.plaintextWritesClosed&&grant,409,"media_consent_required");
      require(await tx.nativeMlsProductionFileSlotV1.count({where:{id:attachmentIds[0]!,fileGrantTag:grant}})===1,409,"invalid_state");
    }
  }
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
  changed.value=true;
  return {seq};
}

export function nativeMlsDmV3PilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined,preview?:NativeMlsPreviewAdmission):boolean{
  if(env.E2EE_NATIVE_MLS_GROUP_PILOT!=="true")return false;
  // Preview gets V3 text only. Keep the actual V1/V2 and media gates
  // loopback-only rather than widening an older protocol's admission.
  if(env.VERCEL_ENV==="preview")return Boolean(origin&&verifiedPreviewOrigin(env,preview)===origin&&
    env.E2EE_NATIVE_MLS_DM_RESTART_PILOT==="true"&&env.E2EE_NATIVE_MLS_DM_PILOT==="true"&&env.E2EE_NATIVE_MLS_DEVICE_PILOT==="true");
  return nativeMlsDmV2PilotEnabled(env,origin);
}
/** Birth policy is durable, independently enabled by an explicit local
 * database operation. A flag never mutates it. No historical cutover is
 * enabled by the required-only mode, and ambiguous Matrix creation fails closed. */
export function nativeMlsWide16PilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined):boolean{
  return env.E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT==="true"&&nativeMlsExistingPolicyPilotEnabled(env,origin);
}
/** Fetch Metadata can improve a read-only hint, never a write authorization.
 * Browsers normally omit Origin on same-origin GET. The caller additionally
 * checks real session, accepted membership and DB policy before showing it. */
export function nativeMlsWide16RequestCapabilities(env: NodeJS.ProcessEnv, origin: string | undefined,
  req: { authenticated: boolean; method: string; origin: unknown; fetchSite: unknown }) {
  const enabled = req.authenticated && origin !== undefined && nativeMlsWide16PilotEnabled(env, origin);
  const write = enabled && req.origin === origin;
  const read = write || (enabled && req.method === "GET" && req.origin === undefined && req.fetchSite === "same-origin");
  return { read, write };
}
export function nativeMlsExistingPolicyPilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined):boolean{
  return env.E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT==="true"&&nativeMlsRequiredPilotEnabled(env,origin);
}
export function nativeMlsRequiredPilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined,preview?:NativeMlsPreviewAdmission):boolean{
  return env.E2EE_NATIVE_MLS_REQUIRED_PILOT==="true"&&env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED!=="true"&&nativeMlsDmV3PilotEnabled(env,origin,preview);
}
export function nativeMlsCutoverPilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined):boolean{
  return env.E2EE_NATIVE_MLS_CUTOVER_PILOT==="true"&&nativeMlsDmV3PilotEnabled(env,origin);
}
/** The existing disposable browser harness may exercise real production DM
 * admission with synthetic accounts. Never changes a hosted Origin or Host
 * check. Other loopback tests retain their pre-existing policies. */
export function isolatedAsyncDmBrowserFixture(env:NodeJS.ProcessEnv,origin:string,argv:readonly string[]):boolean{
  if(env.NODE_ENV!=="test"||env.CI!=="true"||env.VERCEL||env.VERCEL_ENV||
    env.NATIVE_MLS_LOCAL_SMOKE!=="1"||env.NATIVE_MLS_LOCAL_CUTOVER_SMOKE!=="1"||env.NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY!=="1"||
    env.SERVER_LISTEN_SCOPE!=="local"||origin!=="http://localhost:3001"||
    !argv.some(arg=>arg.endsWith("/db/test/local-postgres.mjs")))return false;
  try{const pg=new URL(env.DATABASE_URL??"");return pg.protocol==="postgresql:"&&pg.username==="blabber"&&
    pg.hostname==="127.0.0.1"&&pg.port==="38319"&&pg.pathname==="/blabber_test";}catch{return false;}
}
/** Local candidate or separately verified hosted text preview. New ordinary-chat closure requires an additional
 * explicit gate and per-leaf irreversible activation decision. */
export function registerNativeMlsDmV3Pilot(app:FastifyInstance,{db,origin,session,redis,mediaEnabled=false,cutoverEnabled=false,wide16Enabled=false,productionTextOnly=false,productionDmLifecycle=false,productionGroupLifecycle=false,productionMediaEnabled=false}:Options&{mediaEnabled?:boolean;cutoverEnabled?:boolean;wide16Enabled?:boolean;productionTextOnly?:boolean;productionDmLifecycle?:boolean;productionGroupLifecycle?:boolean;productionMediaEnabled?:boolean}){
  if(productionMediaEnabled&&(!productionDmLifecycle||productionTextOnly||mediaEnabled||wide16Enabled))throw new Error("INVALID_PRODUCTION_MEDIA_CONFIG");
  if(productionTextOnly&&(mediaEnabled||cutoverEnabled||wide16Enabled))throw new Error("NATIVE_MLS_PRODUCTION_TEXT_ONLY");
  if(productionDmLifecycle&&(productionTextOnly||mediaEnabled||wide16Enabled||!cutoverEnabled))throw new Error("NATIVE_MLS_PRODUCTION_DM_ONLY");
  if(productionGroupLifecycle&&!productionDmLifecycle)throw new Error("NATIVE_MLS_PRODUCTION_GROUP_REQUIRES_LIFECYCLE");
  const production=productionTextOnly||productionDmLifecycle;
  const ordinaryDmAdmission=productionDmLifecycle||(!production&&cutoverEnabled&&!wide16Enabled&&!mediaEnabled&&isolatedAsyncDmBrowserFixture(process.env,origin,process.execArgv));
  const limiter=(name:string,limit:number)=>createSharedRateLimiter({name:"native-mls-dm-v3-"+(production?"production-":"")+name,limit,windowMs:60_000,redis,requireRedis:production});
  const ip=limiter("ip",720),owner=limiter("owner",220);
  for(const route of ["challenge","execute"] as const)app.post(PREFIX+route,{bodyLimit:185_000},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    try{
      require(await ip.allow(req.ip),429,"rate_limited");
      require(req.headers.origin===origin&&(!production||nativeMlsProductionRequestHost(req.headers.host))&&!req.headers.authorization&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req);require(actor,401,"session_required");require(await owner.allow(actor.userId),429,"rate_limited");
      const parsed=(route==="challenge"?requestSchema:executeSchema).safeParse(req.body);require(parsed.success,400,"invalid_request");
      const input=parsed.data;require(input.expectedOwnerId===actor.userId,403,"forbidden");
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        let effectiveCutover=cutoverEnabled,canUseProductionMedia=false;
        let normalConverted=false,asyncSetupAvailable=false,groupAdmission=false;
        if(productionTextOnly){
          require(await nativeMlsProductionRoomAllowed(tx,actor.userId,input.conversationId),404,"not_found");
          require(input.action!=="approveCutover",403,"cutover_disabled");
        }
        if(ordinaryDmAdmission){
          const dm=await nativeMlsProductionDmCapability(tx,actor,input.conversationId);
          groupAdmission=!dm.eligible&&productionGroupLifecycle;
          const current=groupAdmission?await nativeMlsProductionGroupCapability(tx,actor,input.conversationId):dm;
          require(current.eligible,404,"not_found");
          const reading=input.action==="status"||input.action==="read";
          // A stopped cohort never initiates new encryption or closure. An
          // already converted room can still read, send and replace devices.
          effectiveCutover=current.can_cutover||current.converted;
          require(input.action==="approveCutover"?effectiveCutover:reading?(current.can_read||current.can_start):current.can_start,409,"enrollment_unavailable");
          normalConverted=current.converted;canUseProductionMedia=current.eligible&&current.converted&&current.can_start;asyncSetupAvailable=!groupAdmission&&current.can_start;
          // No application-message ciphertext before physical closure; no
          // scattered parallel histories under the ordinary thread label.
          require(input.action!=="send"||normalConverted,409,"cutover_required");
        }
        const s=await lockNativeMlsV3Scope(tx,actor,input.deviceId,input.conversationId,origin,wide16Enabled,ordinaryDmAdmission&&!groupAdmission,asyncSetupAvailable);
        if(ordinaryDmAdmission)require(normalConverted===Boolean(s.cutover)&&normalConverted===s.plaintextWritesClosed&&(groupAdmission?s.owners.length>=2&&s.owners.length<=4:s.owners.length===2),404,"not_found");
        // Re-evaluate the durable policy on both nonce issuance and use.
        // A pre-policy proof must not authorize any post-policy mutation.
        if(productionDmLifecycle&&input.action!=="status"&&input.action!=="read")
          await requireNativeAccountRecoveryForWrite(tx,actor.userId);
        await tx.nativeMlsV3Challenge.deleteMany({where:{deviceId:input.deviceId,expiresAt:{lte:s.now}}});
        if(route==="challenge"){
          require(await tx.nativeMlsV3Challenge.count({where:{deviceId:input.deviceId}})<8,429,"rate_limited");
          const challengeId=randomBytes(32).toString("base64url"),expiresAt=new Date(s.now.getTime()+120000);
          await tx.nativeMlsV3Challenge.create({data:{id:challengeId,deviceId:input.deviceId,sessionId:actor.sessionId,conversationId:input.conversationId,
            action:input.action,origin,payloadDigest:input.payloadDigest,expiresAt,createdAt:s.now}});
          return {value:{...input,challengeId,expiresAt:expiresAt.toISOString(),origin},hintOwners:[] as string[]};
        }
        const data=executeSchema.parse(req.body);require(hash(data.payload)===data.payloadDigest,409,"binding_invalid");
        const c=await tx.nativeMlsV3Challenge.findFirst({where:{id:data.challengeId,deviceId:data.deviceId,sessionId:actor.sessionId,
          conversationId:data.conversationId,action:data.action,payloadDigest:data.payloadDigest,origin,expiresAt:{gt:s.now}}});require(c,409,"binding_invalid");
        const transcript=JSON.stringify([label,data.action,origin,actor.userId,c.id,data.deviceId,data.conversationId,c.expiresAt.toISOString(),c.payloadDigest]);
        require(verifyNativeMlsBinding(s.caller.bindingPublicKey,transcript,data.signature),409,"binding_invalid");
        const consumed=await tx.$executeRaw`DELETE FROM "native_mls_v3_challenge" WHERE id=${c.id} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`;
        require(consumed===1,409,"binding_invalid");
        const changed={value:false};
        const value=await apply(tx,s,data,transcript,origin,actor,mediaEnabled,effectiveCutover,changed,productionMediaEnabled&&normalConverted&&canUseProductionMedia);
        return {value,hintOwners:changed.value?s.owners:[]};
      });
      // Publish only after commit, to the admitted current account roster.
      // No conversation ID, device, actor, ciphertext or sequence in the hint:
      // SSE leases can survive revocation. Clients reauthorize a scoped read.
      if(result.hintOwners.length)try{publishRealtime(result.hintOwners,{type:"native-mls-hint"});}catch{/* Polling is the bounded fallback. */}
      return reply.send(result.value);
    }catch(error){
      const fault=error instanceof Fault?error:isUniqueViolation(error)?new Fault(409,"invalid_state"):new Fault(503,"unavailable");
      if(fault.status===429)reply.header("Retry-After","60");return reply.code(fault.status).send({error:fault.code});
    }
  });
}
