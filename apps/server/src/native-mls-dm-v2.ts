import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { isUniqueViolation } from "@blabber/api/lib/prisma-errors";
import { stepUpState } from "@blabber/api/lib/step-up";
import { bindNativeMlsV2Media } from "./native-mls-media-binding";
import { lockNativeMlsPair, verifyNativeMlsBinding, nativeMlsDeviceRecord, requireNativeMls as require,
  NativeMlsFault as Fault, nativeMlsAdmissionTransaction, type NativeMlsTx as Tx, type NativeMlsActor as Actor,
  type NativeMlsOptions as Options, type NativeMlsDeviceRecord as Device } from "./native-mls-dm";

const PREFIX="/api/secure-messages/mls/conversation-v2/";
const label="incommon:native-mls-operation:v2";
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
export type NativeMlsV2GroupScope=z.infer<typeof groupScope>;
const actions=["status","request","consent","publishPackage","claimPackage","commit","read","confirm","send"] as const;
const actorBody={expectedOwnerId:id,deviceId,conversationId:id,action:z.enum(actions),payloadDigest:token(32)};
const requestSchema=z.strictObject(actorBody);
const executeSchema=z.strictObject({...actorBody,challengeId:token(32),signature:token(64),payload:z.string().min(2).max(177_000)});
const bodies={
  status:z.strictObject({}),request:z.strictObject({peerDeviceId:deviceId,receipt,previous:groupScope.nullable()}),
  consent:groupScope,publishPackage:groupScope.extend({bytes:opaque,signature:token(64)}),claimPackage:groupScope,
  commit:groupScope.extend({receipt,bytes:opaque,welcome:opaque}),read:groupScope.extend({after:z.number().int().min(0).max(512)}),
  confirm:groupScope.extend({epoch:z.literal(1)}),send:groupScope.extend({receipt,bytes:opaque,attachmentIds:z.array(token(32)).length(1).optional()}),
};
const tuple=(v:NativeMlsV2GroupScope|null)=>v===null?null:[v.generation,v.groupId,v.rosterHash];
const scopeOf=(row:NativeMlsV2GroupScope|null|undefined):NativeMlsV2GroupScope|null=>row?{generation:row.generation,groupId:row.groupId,rosterHash:row.rosterHash}:null;
const same=(a:NativeMlsV2GroupScope|null,b:NativeMlsV2GroupScope|null)=>JSON.stringify(tuple(a))===JSON.stringify(tuple(b));
function previousOf(row:{previousGeneration:number|null;previousGroupId:string|null;previousRosterHash:string|null}|null):NativeMlsV2GroupScope|null{
  if(!row||row.previousGeneration===null){require(!row||row.previousGroupId===null&&row.previousRosterHash===null);return null;}
  require(row.previousGroupId&&row.previousRosterHash);
  return {generation:row.previousGeneration,groupId:row.previousGroupId,rosterHash:row.previousRosterHash};
}
const rosterDigest=(conversationId:string,generation:number,groupId:string,previous:NativeMlsV2GroupScope|null,coordinatorDeviceId:string,roster:Device[])=>
  hash(JSON.stringify(["incommon:native-mls-dm-roster:v2",conversationId,generation,groupId,tuple(previous),coordinatorDeviceId,
    roster.map(r=>[r.origin,r.expectedOwnerId,r.accountUuid,r.deviceId,r.bindingPublicKey,r.mlsPublicKey])]));
const packageTranscript=(d:Device,conversationId:string,g:NativeMlsV2GroupScope,bytes:string)=>JSON.stringify([
  "incommon:native-mls-dm-keypackage:v2",d.origin,d.expectedOwnerId,d.accountUuid,d.deviceId,d.bindingPublicKey,d.mlsPublicKey,
  conversationId,g.groupId,g.generation,g.rosterHash,bytes]);

/** Internal lock/policy only, not a proof of device possession. Callers must
 * authenticate the live cookie session AND exact signed device operation. */
export async function lockNativeMlsV2Scope(tx:Tx,actor:Actor,callerDevice:string,conversationId:string,origin:string){
  const base=await lockNativeMlsPair(tx,actor,callerDevice,conversationId,origin,2);
  const [{now}]=await tx.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  await tx.$queryRaw`SELECT "conversationId" FROM "native_mls_dm_v2_head" WHERE "conversationId"=${conversationId} FOR UPDATE`;
  const head=await tx.nativeMlsDmV2Head.findUnique({where:{conversationId}});
  let current=null;
  if(head){
    const key={conversationId_generation:{conversationId,generation:head.generation}};
    await tx.$queryRaw`SELECT generation FROM "native_mls_dm_v2_generation" WHERE "conversationId"=${conversationId} AND generation=${head.generation} FOR UPDATE`;
    current=await tx.nativeMlsDmV2Generation.findUnique({where:key});
    require(current,409,"invalidated");
    if(["pending","quarantined"].includes(current.state)&&current.expiresAt<=now){
      current=await tx.nativeMlsDmV2Generation.update({where:key,data:{state:"invalidated"}});
    }
    if(current.state!=="invalidated"){
      const g=current;
      const roster=base.rows.filter(d=>d.id===g.coordinatorDeviceId||d.id===g.peerDeviceId).sort((a,b)=>a.ownerId<b.ownerId?-1:1);
      require(roster.length===2&&base.owners.every(o=>roster.some(d=>d.ownerId===o))&&
        roster.some(d=>d.id===g.coordinatorDeviceId&&d.ownerId===g.coordinatorOwnerId)&&roster.some(d=>d.id===g.peerDeviceId&&d.ownerId===g.peerOwnerId)&&
        rosterDigest(conversationId,g.generation,g.groupId,previousOf(g),g.coordinatorDeviceId,roster.map(d=>nativeMlsDeviceRecord(d,origin)))===g.rosterHash,
        409,"invalidated");
    }
  }else{
    // A generation row without a high-water mark cannot be treated as an empty thread.
    require(!await tx.nativeMlsDmV2Generation.findFirst({where:{conversationId},select:{generation:true}}),409,"invalidated");
  }
  return {...base,legacy:base.current,current,now};
}

type Scope=Awaited<ReturnType<typeof lockNativeMlsV2Scope>>;
const latest=(s:Scope)=>scopeOf(s.current??s.v1Predecessor);
const selected=(s:Scope)=>Boolean(s.current&&[s.current.coordinatorDeviceId,s.current.peerDeviceId].includes(s.caller.id));
async function status(tx:Tx,s:Scope,conversationId:string,origin:string){
  const head=await tx.nativeMlsDmV2Head.findUnique({where:{conversationId}});
  const current=head?await tx.nativeMlsDmV2Generation.findUnique({where:{conversationId_generation:{conversationId,generation:head.generation}}}):null;
  require((head===null)===(current===null),409,"invalidated");
  require(!await tx.nativeMlsDmV2Generation.findFirst({where:{conversationId,generation:{gt:head?.generation??0}},select:{generation:true}}),409,"invalidated");
  const visible=current&&current.state!=="invalidated"&&[current.coordinatorDeviceId,current.peerDeviceId].includes(s.caller.id)?current:null;
  const roster=visible?s.rows.filter(d=>[visible.coordinatorDeviceId,visible.peerDeviceId].includes(d.id))
    .sort((a,b)=>a.ownerId<b.ownerId?-1:1).map(d=>nativeMlsDeviceRecord(d,origin)):[];
  const approvals=visible?await tx.nativeMlsDmV2Approval.findMany({where:{conversationId,generation:visible.generation},
    select:{deviceId:true,action:true,payload:true,transcript:true,signature:true},orderBy:[{deviceId:"asc"},{action:"asc"}]}):[];
  const hasPackage=Boolean(visible&&visible.state==="pending"&&await tx.nativeMlsDmV2Package.findFirst({
    where:{conversationId,generation:visible.generation,deviceId:visible.peerDeviceId,expiresAt:{gt:s.now}},select:{digest:true},
  }));
  return {state:visible?.state??(current?.state==="invalidated"?"invalidated":"unrequested"),conversationId,
    generation:visible?.generation??null,rosterHash:visible?.rosterHash??null,coordinatorDeviceId:visible?.coordinatorDeviceId??null,
    groupId:visible?.groupId??null,epoch:visible?.epoch??null,roster,
    restartFrom:scopeOf(current??s.v1Predecessor),previous:previousOf(current),transitionReceipt:visible?.transitionReceipt??null,
    requestApproval:visible?{deviceId:visible.coordinatorDeviceId,action:"request",payload:visible.requestPayload,transcript:visible.requestTranscript,signature:visible.requestSignature}:null,
    peerDevices:s.rows.filter(d=>d.ownerId===s.peer).slice(0,8).map(d=>nativeMlsDeviceRecord(d,origin)),
    consentedDeviceIds:approvals.filter(a=>a.action==="consent").map(a=>a.deviceId),
    confirmedDeviceIds:approvals.filter(a=>a.action==="confirm").map(a=>a.deviceId),approvals,hasPackage};
}

function requireCurrent(s:Scope,wanted:NativeMlsV2GroupScope){
  const g=s.current;
  require(g&&g.state!=="invalidated"&&selected(s),404,"not_found");
  require(same(scopeOf(g),wanted),409,"invalid_state");
  return g;
}
async function both(tx:Tx,s:Scope,action:"consent"|"confirm"){
  const g=s.current;
  require(g);
  return await tx.nativeMlsDmV2Approval.count({where:{conversationId:g.conversationId,generation:g.generation,
    deviceId:{in:[g.coordinatorDeviceId,g.peerDeviceId]},action}})===2;
}

/** Internal media authorization primitive only. It must run inside the exact
 * device-proof transaction; it is not itself a proof or a mounted API. */
export async function requireCurrentNativeMlsV2Media(tx:Tx,s:Scope,wanted:NativeMlsV2GroupScope&{epoch:1}){
  const g=requireCurrent(s,wanted);
  require(g.state==="active"&&g.epoch===1&&wanted.epoch===1&&await both(tx,s,"consent")&&await both(tx,s,"confirm"),409,"invalid_state");
  return {conversationId:g.conversationId,generation:g.generation,groupId:g.groupId,rosterHash:g.rosterHash,epoch:1 as const,
    ownerId:s.caller.ownerId,deviceId:s.caller.id};
}

async function apply(tx:Tx,s:Scope,input:z.infer<typeof executeSchema>,transcript:string,origin:string,actor:Actor,mediaEnabled:boolean){
  const {conversationId,action,payload,signature}=input;
  let raw:unknown;
  try {raw=JSON.parse(payload);} catch {throw new Fault(400,"invalid_request");}
  // Do not retain duplicate-key, whitespace-poisoned or unbounded proof text.
  const parsed=bodies[action].safeParse(raw);
  require(parsed.success&&JSON.stringify(raw)===payload,400,"invalid_request");
  if(action==="status")return status(tx,s,conversationId,origin);
  if(action==="request"){
    const q=bodies.request.parse(raw), other=s.rows.find(d=>d.ownerId===s.peer&&d.id===q.peerDeviceId);
    require(other,404,"not_found");
    const prior=await tx.nativeMlsDmV2Generation.findUnique({where:{conversationId_transitionReceipt:{conversationId,transitionReceipt:q.receipt}}});
    if(prior){
      require(s.current?.generation===prior.generation&&prior.state!=="invalidated"&&prior.coordinatorDeviceId===s.caller.id&&prior.peerDeviceId===other.id&&
        prior.requestPayloadDigest===input.payloadDigest&&same(previousOf(prior),q.previous));
      return status(tx,s,conversationId,origin);
    }
    require(same(latest(s),q.previous));
    require((await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:s.sessionCreatedAt}})).confirmed,403,"step_up_required");
    const next=(latest(s)?.generation??0)+1;
    require(next<=MAX_GENERATIONS,409,"limit_reached");
    if(!s.current){
      // Bound cumulative candidate ciphertext per account, not just per group.
      for(const owner of s.owners)require((await tx.nativeMlsDmV2Generation.findMany({where:{OR:[{coordinatorOwnerId:owner},{peerOwnerId:owner}]},
        distinct:["conversationId"],select:{conversationId:true},take:8})).length<8,409,"limit_reached");
    }
    const roster=[s.caller,other].sort((a,b)=>a.ownerId<b.ownerId?-1:1).map(d=>nativeMlsDeviceRecord(d,origin));
    require(roster[0]!.mlsPublicKey!==roster[1]!.mlsPublicKey,409,"invalid_state");
    const groupId="icmls_"+randomBytes(16).toString("hex");
    const rosterHash=rosterDigest(conversationId,next,groupId,q.previous,s.caller.id,roster);
    if(s.current&&s.current.state!=="invalidated")await tx.nativeMlsDmV2Generation.update({where:{conversationId_generation:{conversationId,generation:s.current.generation}},data:{state:"invalidated"}});
    if(s.legacy&&s.legacy.state!=="invalidated")await tx.nativeMlsDmGeneration.update({where:{conversationId},data:{state:"invalidated"}});
    // Both old and new transport state are changed in this same transaction.
    await tx.nativeMlsDmV2Generation.create({data:{conversationId,generation:next,groupId,
      previousGeneration:q.previous?.generation??null,previousGroupId:q.previous?.groupId??null,previousRosterHash:q.previous?.rosterHash??null,
      coordinatorOwnerId:s.caller.ownerId,coordinatorDeviceId:s.caller.id,peerOwnerId:other.ownerId,peerDeviceId:other.id,
      rosterHash,transitionReceipt:q.receipt,requestPayload:payload,requestPayloadDigest:input.payloadDigest,requestTranscript:transcript,requestSignature:signature,
      createdAt:s.now,expiresAt:new Date(s.now.getTime()+30*60_000)}});
    if(s.current)await tx.nativeMlsDmV2Head.update({where:{conversationId},data:{generation:next}});
    else await tx.nativeMlsDmV2Head.create({data:{conversationId,generation:next,createdAt:s.now}});
    return status(tx,s,conversationId,origin);
  }
  const wanted=groupScope.parse(Object.fromEntries(Object.entries(raw as object).filter(([key])=>["generation","groupId","rosterHash"].includes(key))));
  const g=requireCurrent(s,wanted), generation=g.generation;
  const groupKey={conversationId_generation:{conversationId,generation}};
  const coordinator=g.coordinatorDeviceId===s.caller.id, consented=await both(tx,s,"consent");
  if(action==="consent"||action==="confirm"){
    require(action==="consent"?(g.state==="pending"||consented):consented&&g.epoch===1&&["quarantined","active"].includes(g.state));
    const key={conversationId_generation_deviceId_action:{conversationId,generation,deviceId:s.caller.id,action}};
    const prior=await tx.nativeMlsDmV2Approval.findUnique({where:key});
    if(!prior)await tx.nativeMlsDmV2Approval.create({data:{conversationId,generation,deviceId:s.caller.id,action,payload,transcript,signature}});
    else require(prior.payload===payload);
    if(action==="confirm"&&g.state==="quarantined"&&await both(tx,s,"confirm"))await tx.nativeMlsDmV2Generation.update({where:groupKey,data:{state:"active"}});
    return status(tx,s,conversationId,origin);
  }
  require(consented);
  if(action==="publishPackage"){
    const q=bodies.publishPackage.parse(raw);
    require(!coordinator);
    require(verifyNativeMlsBinding(s.caller.bindingPublicKey,packageTranscript(nativeMlsDeviceRecord(s.caller,origin),conversationId,g,q.bytes),q.signature),409,"binding_invalid");
    const digest=hash(Buffer.from(q.bytes,"base64url"));
    const prior=await tx.nativeMlsDmV2Package.findUnique({where:groupKey});
    if(prior){
      require(prior.deviceId===s.caller.id&&prior.digest===digest&&prior.bytes===q.bytes&&prior.signature===q.signature);
      const consumed=g.epoch===1&&g.seq>0&&["quarantined","active"].includes(g.state)&&prior.claimedAt!==null&&prior.claimedAt<prior.expiresAt;
      require((g.state==="pending"&&prior.expiresAt>s.now)||consumed);
    }else{
      require(g.state==="pending");
      await tx.nativeMlsDmV2Package.create({data:{digest,conversationId,generation,deviceId:s.caller.id,bytes:q.bytes,signature:q.signature,
        expiresAt:new Date(Math.min(s.now.getTime()+10*60_000,g.expiresAt.getTime()))}});
    }
    return {published:true};
  }
  if(action==="claimPackage"){
    require(coordinator&&g.state==="pending");
    const pack=await tx.nativeMlsDmV2Package.findUnique({where:groupKey});
    require(pack&&pack.deviceId===g.peerDeviceId&&pack.expiresAt>s.now);
    if(!pack.claimedAt)await tx.nativeMlsDmV2Package.update({where:{digest:pack.digest},data:{claimedAt:s.now}});
    return {bytes:pack.bytes,signature:pack.signature};
  }
  if(action==="read"){
    const q=bodies.read.parse(raw);
    require(g.state!=="active"||await both(tx,s,"confirm"));
    const events=await tx.nativeMlsDmV2Envelope.findMany({where:{conversationId,generation,seq:{gt:q.after}},orderBy:{seq:"asc"},take:16,
      select:{seq:true,kind:true,receipt:true,deviceId:true,bytes:true,welcome:true,attachmentIds:true}});
    return {events:events.map(({attachmentIds,...event})=>({...event,welcome:coordinator?null:event.welcome,...(attachmentIds.length?{attachmentIds}:{})}))};
  }
  const q=action==="commit"?bodies.commit.parse(raw):bodies.send.parse(raw);
  const receiptKey={conversationId_deviceId_receipt:{conversationId,deviceId:s.caller.id,receipt:q.receipt}};
  const prior=await tx.nativeMlsDmV2Envelope.findUnique({where:receiptKey});
  const kind=action==="commit"?"commit":"application",welcome=action==="commit"?bodies.commit.parse(raw).welcome:null;
  const attachmentIds=action==="send"?(bodies.send.parse(raw).attachmentIds??[]):[];
  if(attachmentIds.length){require(mediaEnabled,409,"invalid_state");await requireCurrentNativeMlsV2Media(tx,s,{...scopeOf(g)!,epoch:1});}
  if(prior){
    require(prior.generation===generation&&prior.kind===kind&&prior.bytes===q.bytes&&prior.welcome===welcome&&JSON.stringify(prior.attachmentIds)===JSON.stringify(attachmentIds));
    return {seq:prior.seq};
  }
  require(!await tx.nativeMlsDmEnvelope.findUnique({where:receiptKey,select:{seq:true}}));
  if(action==="commit"){
    require(coordinator&&g.state==="pending"&&g.epoch===0&&g.seq===0);
    const pack=await tx.nativeMlsDmV2Package.findUnique({where:groupKey});
    require(pack&&pack.deviceId===g.peerDeviceId&&pack.claimedAt&&pack.expiresAt>s.now);
    await tx.nativeMlsDmV2Generation.update({where:groupKey,data:{state:"quarantined",epoch:1,seq:1}});
  }else{
    require(g.state==="active"&&g.epoch===1&&g.seq<512&&await both(tx,s,"confirm"));
    await tx.nativeMlsDmV2Generation.update({where:groupKey,data:{seq:g.seq+1}});
  }
  const seq=g.seq+1;
  await tx.nativeMlsDmV2Envelope.create({data:{conversationId,generation,seq,deviceId:s.caller.id,receipt:q.receipt,kind,bytes:q.bytes,welcome,attachmentIds,createdAt:s.now}});
  await bindNativeMlsV2Media(tx,{conversationId,generation,groupId:g.groupId,rosterHash:g.rosterHash,ownerId:actor.userId,deviceId:s.caller.id,sessionId:actor.sessionId,receipt:q.receipt,seq,attachmentIds});
  return {seq};
}

/** V2 is explicitly loopback-only even when a test/dev v1 origin permits HTTPS. */
export function nativeMlsDmV2PilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined):boolean {
  if(!origin||env.E2EE_NATIVE_MLS_DM_RESTART_PILOT!=="true"||env.E2EE_NATIVE_MLS_DM_PILOT!=="true"||env.E2EE_NATIVE_MLS_DEVICE_PILOT!=="true"||
    !["test","development"].includes(env.NODE_ENV??"")||["production","preview"].includes(env.VERCEL_ENV??""))return false;
  try {const url=new URL(origin);return url.origin===origin&&["localhost","127.0.0.1"].includes(url.hostname)&&["http:","https:"].includes(url.protocol)&&env.E2EE_NATIVE_MLS_WEB_ORIGIN===origin;}
  catch {return false;}
}

/** Development/test only; production gate lives in the same validated device
 * origin resolver as v1. This route never enables the ordinary plaintext fence. */
export function registerNativeMlsDmV2Pilot(app:FastifyInstance,{db,origin,session,redis,mediaEnabled=false}:Options&{mediaEnabled?:boolean}){
  const limiter=(name:string,limit:number)=>createSharedRateLimiter({name:"native-mls-dm-v2-"+name,limit,windowMs:60_000,redis});
  const ip=limiter("ip",360),owner=limiter("owner",220);
  for(const route of ["challenge","execute"] as const)app.post(PREFIX+route,{bodyLimit:185_000},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    try{
      require(await ip.allow(req.ip),429,"rate_limited");
      require(req.headers.origin===origin&&!req.headers.authorization&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req);require(actor,401,"session_required");require(await owner.allow(actor.userId),429,"rate_limited");
      const parsed=(route==="challenge"?requestSchema:executeSchema).safeParse(req.body);require(parsed.success,400,"invalid_request");
      const input=parsed.data;require(input.expectedOwnerId===actor.userId,403,"forbidden");
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        const s=await lockNativeMlsV2Scope(tx,actor,input.deviceId,input.conversationId,origin);
        await tx.nativeMlsDmV2Challenge.deleteMany({where:{deviceId:input.deviceId,expiresAt:{lte:s.now}}});
        if(route==="challenge"){
          require(await tx.nativeMlsDmV2Challenge.count({where:{deviceId:input.deviceId}})<8,429,"rate_limited");
          const challengeId=randomBytes(32).toString("base64url"),expiresAt=new Date(s.now.getTime()+120000);
          await tx.nativeMlsDmV2Challenge.create({data:{id:challengeId,deviceId:input.deviceId,sessionId:actor.sessionId,conversationId:input.conversationId,
            action:input.action,origin,payloadDigest:input.payloadDigest,expiresAt,createdAt:s.now}});
          return {...input,challengeId,expiresAt:expiresAt.toISOString(),origin};
        }
        const data=executeSchema.parse(req.body);require(hash(data.payload)===data.payloadDigest,409,"binding_invalid");
        const c=await tx.nativeMlsDmV2Challenge.findFirst({where:{id:data.challengeId,deviceId:data.deviceId,sessionId:actor.sessionId,
          conversationId:data.conversationId,action:data.action,payloadDigest:data.payloadDigest,origin,expiresAt:{gt:s.now}}});require(c,409,"binding_invalid");
        const transcript=JSON.stringify([label,data.action,origin,actor.userId,c.id,data.deviceId,data.conversationId,c.expiresAt.toISOString(),c.payloadDigest]);
        require(verifyNativeMlsBinding(s.caller.bindingPublicKey,transcript,data.signature),409,"binding_invalid");
        const consumed=await tx.$executeRaw`DELETE FROM "native_mls_dm_v2_challenge" WHERE id=${c.id} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`;
        require(consumed===1,409,"binding_invalid");
        return apply(tx,s,data,transcript,origin,actor,mediaEnabled);
      });
      return reply.send(result);
    }catch(error){
      const fault=error instanceof Fault?error:isUniqueViolation(error)?new Fault(409,"invalid_state"):new Fault(503,"unavailable");
      if(fault.status===429)reply.header("Retry-After","60");
      return reply.code(fault.status).send({error:fault.code});
    }
  });
}
