import { nativeMlsProductionRequestHost } from "./native-mls-production";
import { requireNativeAccountRecoveryForWrite } from "./native-account-recovery-gate";
import { nativeMlsProductionDmCapability } from "./native-mls-production-lifecycle";
import { nativeMlsProductionGroupCapability } from "./native-mls-production-group-lifecycle";
import { currentFileGrantTag, prepareProductionFileBudget, sweepExpiredProductionFileSlots, registerNativeMlsFilePreference } from "./native-mls-production-files";
import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { isUniqueViolation } from "@blabber/api/lib/prisma-errors";
import { readS3Config } from "@blabber/api/lib/s3";
import { createNativeMediaS3Store, NATIVE_MEDIA_CACHE_CONTROL, NATIVE_MEDIA_CONTENT_TYPE, NATIVE_MEDIA_RESERVATION_MS,
  type NativeMediaScope, type NativeMediaStore, type NativeMediaObject } from "@blabber/api/lib/native-mls-attachment-storage";
import { lockNativeMlsV2Scope, nativeMlsDmV2PilotEnabled, requireCurrentNativeMlsV2Media } from "./native-mls-dm-v2";
import { lockNativeMlsV3Scope, nativeMlsDmV3PilotEnabled, requireCurrentNativeMlsV3Media } from "./native-mls-dm-v3";
import { NativeMlsFault as Fault, requireNativeMls as require, verifyNativeMlsBinding, nativeMlsAdmissionTransaction, type NativeMlsTx as Tx, type NativeMlsOptions as Options, type NativeMlsActor as Actor } from "./native-mls-dm";

/** A bounded native-media relay over the same API/private bucket. Production uses V3 only, durable private DB slots, a separately granted
 * account file permission and a physically closed ordinary room. No public URL, legacy upload,
 * inline content, weaker account-only permission, or silent plaintext fallback. */
export const NATIVE_MLS_MEDIA_PILOT_MAX_BYTES=3*1024*1024;
type Protocol=2|3;
const PROOF_HEADER="x-incommon-native-media-proof";
const action=z.enum(["mediaReserve","mediaUpload","mediaRead"]);
type Action=z.infer<typeof action>;
const identifier=z.string().min(1).max(255);
const token=(n:number)=>z.string().length(Math.ceil(n*8/6)).regex(/^[A-Za-z0-9_-]+$/)
  .refine(v=>Buffer.from(v,"base64url").length===n&&Buffer.from(v,"base64url").toString("base64url")===v);
const receipt=z.string().uuid().refine(v=>v===v.toLowerCase());
const scope=z.strictObject({generation:z.number().int().min(1).max(8),groupId:z.string().regex(/^icmls_[0-9a-f]{32}$/),rosterHash:token(32),epoch:z.literal(1)});
const size=z.number().int().min(1).max(NATIVE_MLS_MEDIA_PILOT_MAX_BYTES);
const bodies={mediaReserve:scope.extend({receipt,size,cipherDigest:token(32)}),mediaUpload:scope.extend({id:token(32),size,cipherDigest:token(32)}),
  mediaRead:scope.extend({id:token(32),receipt,seq:z.number().int().min(2).max(512)})};
const selectors={expectedOwnerId:identifier,deviceId:z.string().regex(/^[0-9a-f]{16}$/),conversationId:identifier,
  action,payloadDigest:token(32),payload:z.string().min(2).max(2048)};
const issueSchema=z.strictObject(selectors);
const executeSchema=issueSchema.extend({challengeId:token(32),signature:token(64)});
type Issue=z.infer<typeof issueSchema>;
type Execute=z.infer<typeof executeSchema>;
const digest=(bytes:string|Uint8Array)=>createHash("sha256").update(bytes).digest("base64url");
function asScope(protocol:Protocol,conversationId:string,value:z.infer<typeof scope>):NativeMediaScope{return {protocol,conversationId,generation:value.generation,groupId:value.groupId,rosterHash:value.rosterHash,epoch:value.epoch};}
function object(row:{protocol:number;conversationId:string;generation:number;groupId:string;rosterHash:string;epoch:number;id:string;size:number}):NativeMediaObject {
  require(row.protocol===2||row.protocol===3);return {id:row.id,size:row.size,scope:{protocol:row.protocol,conversationId:row.conversationId,generation:row.generation,groupId:row.groupId,rosterHash:row.rosterHash,epoch:row.epoch}};
}
function parsePayload(input:Issue) {
  let value:unknown;try{value=JSON.parse(input.payload);}catch{throw new Fault(400,"invalid_request");}
  require(JSON.stringify(value)===input.payload&&digest(input.payload)===input.payloadDigest,400,"invalid_request");
  const parsed=bodies[input.action].safeParse(value);require(parsed.success,400,"invalid_request");return value;
}
function secureHeaders(reply:FastifyReply){return reply.headers({"Cache-Control":NATIVE_MEDIA_CACHE_CONTROL,"Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});}
function faultReply(reply:FastifyReply,error:unknown){
  const fault=error instanceof Fault?error:isUniqueViolation(error)?new Fault(409,"invalid_state"):new Fault(503,"unavailable");
  if(fault.status===429)reply.header("Retry-After","60");
  return secureHeaders(reply).code(fault.status).send({error:fault.code});
}

export function nativeMlsMediaV2PilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined){
  return env.E2EE_NATIVE_MLS_MEDIA_PILOT==="true"&&nativeMlsDmV2PilotEnabled(env,origin);
}
export function nativeMlsMediaV2Store(env:NodeJS.ProcessEnv,origin:string|undefined):NativeMediaStore|undefined {
  if(!nativeMlsMediaV2PilotEnabled(env,origin))return;
  try {return createNativeMediaS3Store(readS3Config(env));}catch{/* Explicit private bucket is required; text remains available. */}
}

async function lockMedia(tx:Tx,actor:Actor,input:Issue,origin:string,protocol:Protocol,wide16Enabled:boolean,production=false,productionGroups=false){
  require(input.expectedOwnerId===actor.userId,403,"forbidden");
  const value=parsePayload(input),wanted=scope.strip().parse(value);
  // Exact protocol admission: never try a V2 binding when V3 fails.
  if(protocol===2){
    const locked=await lockNativeMlsV2Scope(tx,actor,input.deviceId,input.conversationId,origin);
    await requireCurrentNativeMlsV2Media(tx,locked,wanted);
    return {locked,wanted,actual:asScope(protocol,input.conversationId,wanted),value,fileGrantTag:null};
  }
  let dm=false;
  if(production){
    const dmCapability=await nativeMlsProductionDmCapability(tx,actor,input.conversationId);
    dm=dmCapability.eligible;
    const cap=!dm&&productionGroups?await nativeMlsProductionGroupCapability(tx,actor,input.conversationId):dmCapability;
    require(cap.eligible&&cap.converted&&cap.can_start,404,"not_found");
  }
  const locked=await lockNativeMlsV3Scope(tx,actor,input.deviceId,input.conversationId,origin,wide16Enabled,dm,dm);
  if(production)require(locked.cutover&&locked.plaintextWritesClosed&&!locked.nativeRequired&&!locked.nativeRequiredLegacy,404,"not_found");
  // The same scope is reacquired for challenge, signed proof consumption,
  // and upload finalization after storage I/O. Reads stay available.
  if(production&&input.action!=="mediaRead")await requireNativeAccountRecoveryForWrite(tx,actor.userId);
  const fileGrantTag=production?await currentFileGrantTag(tx,locked.owners):null;
  require(!production||fileGrantTag,409,"media_consent_required");
  await requireCurrentNativeMlsV3Media(tx,locked,wanted);
  return {locked,wanted,actual:asScope(protocol,input.conversationId,wanted),value,fileGrantTag};
}
async function consumeProof(tx:Tx,actor:Actor,input:Execute,origin:string,protocol:Protocol,wide16Enabled:boolean,production=false,productionGroups=false){
  const admitted=await lockMedia(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups),{locked}=admitted;
  const c=await tx.nativeMlsMediaChallenge.findFirst({where:{id:input.challengeId,protocol,ownerId:actor.userId,deviceId:input.deviceId,sessionId:actor.sessionId,
    conversationId:input.conversationId,action:input.action,origin,payloadDigest:input.payloadDigest,expiresAt:{gt:locked.now}}});
  require(c&&(c.fileGrantTag??null)===admitted.fileGrantTag,409,"binding_invalid");
  // Distinct action names and nonce table prevent a media proof from being
  // retried at the native text API or substituted for a different action.
  const transcript=JSON.stringify([`incommon:native-mls-operation:v${protocol}`,input.action,origin,actor.userId,c.id,input.deviceId,input.conversationId,c.expiresAt.toISOString(),c.payloadDigest]);
  require(verifyNativeMlsBinding(locked.caller.bindingPublicKey,transcript,input.signature),409,"binding_invalid");
  require(await tx.$executeRaw`DELETE FROM "native_mls_media_challenge" WHERE id=${c.id} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`===1,409,"binding_invalid");
  return admitted;
}
const rowScope=(s:NativeMediaScope)=>({protocol:s.protocol??2,conversationId:s.conversationId,generation:s.generation,groupId:s.groupId,rosterHash:s.rosterHash,epoch:s.epoch});
const rowOwner=(actor:Actor,deviceId:string)=>({ownerId:actor.userId,deviceId,sessionId:actor.sessionId});
const sameArray=(a:readonly string[],b:readonly string[])=>a.length===b.length&&a.every((v,i)=>v===b[i]);

/** Bounded reaper; every selected key is an already-irreversibly retired DB
 * record, never a request-supplied path. Failed/uncertain operations are kept
 * for retries. No database lock is held during S3 I/O. */
export async function sweepNativeMlsMedia(db:Options["db"],storage:NativeMediaStore){
  await db.$executeRaw`UPDATE "native_mls_media_object" SET state='retired',"retiredAt"=(clock_timestamp() AT TIME ZONE 'UTC'),"purgeAfter"=(clock_timestamp() AT TIME ZONE 'UTC')+interval '10 minutes'
    WHERE state IN ('reserved','uploading','complete') AND "expiresAt"<=(clock_timestamp() AT TIME ZONE 'UTC')
    AND id IN (SELECT id FROM "native_mls_media_object" WHERE state IN ('reserved','uploading','complete') AND "expiresAt"<=(clock_timestamp() AT TIME ZONE 'UTC') LIMIT 64)`;
  await db.$executeRaw`DELETE FROM "native_mls_media_challenge" WHERE id IN (SELECT id FROM "native_mls_media_challenge" WHERE "expiresAt"<=(clock_timestamp() AT TIME ZONE 'UTC') LIMIT 128)`;
  const [{now}]=await db.$queryRaw<[{now:Date}]>`SELECT (clock_timestamp() AT TIME ZONE 'UTC') AS now`;
  const rows=await db.nativeMlsMediaObject.findMany({where:{state:"retired",deletedAt:null,purgeAfter:{lte:now}},orderBy:{purgeAfter:"asc"},take:8});
  const outcomes=await Promise.allSettled(rows.map(async row=>{
    await storage.deleteRetired(object(row));
    // Deletion is idempotent even if two local workers retry an expired key.
    await db.$executeRaw`UPDATE "native_mls_media_object" SET "deletedAt"=(clock_timestamp() AT TIME ZONE 'UTC') WHERE id=${row.id} AND state='retired' AND "deletedAt" IS NULL`;
  }));
  return {picked:rows.length,failed:outcomes.filter(x=>x.status==="rejected").length};
}

type MediaOptions=Options&{storage:NativeMediaStore;reap?:boolean;wide16Enabled?:boolean;productionGroupLifecycle?:boolean};
function registerNativeMlsMedia(app:FastifyInstance,{db,origin,session,redis,storage,reap=false,wide16Enabled=false,productionGroupLifecycle:productionGroups=false}:MediaOptions,protocol:Protocol,production=false){
  if(production&&(origin!=="https://www.incommon.rocks"||protocol!==3||reap||wide16Enabled))throw new Error("INVALID_HOSTED_MEDIA_CONFIG");
  const PREFIX=`/api/secure-messages/mls/media-v${protocol}/`;
  const ingress=createSharedRateLimiter({name:"native-media-ip",limit:100,windowMs:60_000,redis,requireRedis:production});
  const owner=createSharedRateLimiter({name:"native-media-owner",limit:40,windowMs:60_000,redis,requireRedis:production});
  const actors=new WeakMap<FastifyRequest,Actor>();
  async function guard(req:FastifyRequest,reply:FastifyReply,raw=false){
    secureHeaders(reply);
    try{
      require(await ingress.allow(req.ip),429,"rate_limited");
      require(req.headers.origin===origin&&(!production||nativeMlsProductionRequestHost(req.headers.host))&&!req.headers.authorization&&!req.headers["content-encoding"],403,"forbidden");
      if(raw){
        require(req.headers["content-type"]===NATIVE_MEDIA_CONTENT_TYPE&&!req.headers["content-disposition"]&&!req.headers["transfer-encoding"],400,"invalid_request");
        const length=req.headers["content-length"];
        require(typeof length==="string"&&/^[1-9][0-9]{0,6}$/.test(length)&&Number(length)<=NATIVE_MLS_MEDIA_PILOT_MAX_BYTES,413,"invalid_request");
      } else require(/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req);require(actor,401,"session_required");require(await owner.allow(actor.userId),429,"rate_limited");
      actors.set(req,actor);
    }catch(error){return faultReply(reply,error);}
  }
  function authenticated(req:FastifyRequest){const actor=actors.get(req);require(actor,401,"session_required");return actor;}
  function proof(req:FastifyRequest,expected:Action,raw=false){
    let input:unknown=req.body;
    if(raw){
      const header=req.headers[PROOF_HEADER];require(typeof header==="string"&&header.length<=4096&&/^[A-Za-z0-9_-]+$/.test(header),400,"invalid_request");
      const bytes=Buffer.from(header,"base64url");require(bytes.toString("base64url")===header,400,"invalid_request");
      try{const json=new TextDecoder("utf-8",{fatal:true}).decode(bytes);input=JSON.parse(json);require(JSON.stringify(input)===json,400,"invalid_request");}catch{throw new Fault(400,"invalid_request");}
    }
    const parsed=executeSchema.safeParse(input);require(parsed.success&&parsed.data.action===expected,400,"invalid_request");return parsed.data;
  }
  async function retireUnpublished(id:string){
    // A generation may have retired it already; never race an attached event.
    await db.$executeRaw`UPDATE "native_mls_media_object" SET state='retired',"retiredAt"=(clock_timestamp() AT TIME ZONE 'UTC'),"purgeAfter"=(clock_timestamp() AT TIME ZONE 'UTC')+interval '10 minutes'
      WHERE id=${id} AND state='uploading'`;
  }
  function cancellation(req:FastifyRequest,reply:FastifyReply){
    const controller=new AbortController(),abort=()=>controller.abort(),close=()=>{if(!reply.raw.writableEnded)abort();};
    req.raw.once("aborted",abort);reply.raw.once("close",close);
    return {signal:controller.signal,release(){req.raw.off("aborted",abort);reply.raw.off("close",close);}};
  }
  const jsonGuard=(req:FastifyRequest,reply:FastifyReply)=>guard(req,reply);
  app.post(PREFIX+"challenge",{bodyLimit:8192,onRequest:jsonGuard},async(req,reply)=>{
    try{
      const actor=authenticated(req),parsed=issueSchema.safeParse(req.body);require(parsed.success,400,"invalid_request");const input=parsed.data;
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        const {locked,fileGrantTag}=await lockMedia(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups);
        // The cleanup commits with challenge issuance even if a later reserve hits quota.
        if(production&&input.action==="mediaReserve")await sweepExpiredProductionFileSlots(tx);
        await tx.nativeMlsMediaChallenge.deleteMany({where:{ownerId:actor.userId,expiresAt:{lte:locked.now}}});
        require(await tx.nativeMlsMediaChallenge.count({where:{ownerId:actor.userId}})<8,429,"rate_limited");
        const challengeId=randomBytes(32).toString("base64url"),expiresAt=new Date(locked.now.getTime()+120000);
        await tx.nativeMlsMediaChallenge.create({data:{id:challengeId,protocol,fileGrantTag,ownerId:actor.userId,deviceId:input.deviceId,sessionId:actor.sessionId,conversationId:input.conversationId,
          action:input.action,origin,payloadDigest:input.payloadDigest,createdAt:locked.now,expiresAt}});
        return {action:input.action,expectedOwnerId:actor.userId,deviceId:input.deviceId,conversationId:input.conversationId,payloadDigest:input.payloadDigest,challengeId,expiresAt:expiresAt.toISOString(),origin};
      });
      return reply.send(result);
    }catch(error){return faultReply(reply,error);}
  });
  app.post(PREFIX+"reserve",{bodyLimit:8192,onRequest:jsonGuard},async(req,reply)=>{
    try{
      const actor=authenticated(req),input=proof(req,"mediaReserve");
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        const {actual,value,locked,fileGrantTag}=await consumeProof(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups),q=bodies.mediaReserve.parse(value),whereOwner=rowOwner(actor,input.deviceId),whereScope=rowScope(actual);
        const prior=await tx.nativeMlsMediaObject.findUnique({where:{ownerId_deviceId_reservationReceipt:{ownerId:actor.userId,deviceId:input.deviceId,reservationReceipt:q.receipt}}});
        if(prior){
          if(production)require(fileGrantTag&&await tx.nativeMlsProductionFileSlotV1.count({where:{id:prior.id,fileGrantTag}})===1,409,"invalid_state");
          require(prior.protocol===protocol&&prior.sessionId===actor.sessionId&&prior.size===q.size&&prior.cipherDigest===q.cipherDigest&&prior.conversationId===actual.conversationId&&prior.generation===actual.generation&&prior.groupId===actual.groupId&&prior.rosterHash===actual.rosterHash&&prior.epoch===actual.epoch&&prior.expiresAt>locked.now&&["reserved","complete"].includes(prior.state));
          return {id:prior.id};
        }
        // Both account rows and conversation are locked by the shared native
        // admission function. Include unresolved retired objects in the byte
        // budget until storage confirms deletion, to prevent unlimited orphans.
        if(production)await prepareProductionFileBudget(tx,q.size);
        const [ownerBudget,roomBudget,pendingBudget,lifetime]=await Promise.all([
          tx.nativeMlsMediaObject.aggregate({where:{ownerId:actor.userId,deletedAt:null},_sum:{size:true},_count:true}),
          tx.nativeMlsMediaObject.aggregate({where:{conversationId:actual.conversationId,deletedAt:null},_sum:{size:true},_count:true}),
          tx.nativeMlsMediaObject.count({where:{ownerId:actor.userId,state:{in:["reserved","uploading","complete"]}}}),
          tx.nativeMlsMediaObject.count({where:{ownerId:actor.userId}}),
        ]);
        require(ownerBudget._count<64&&(ownerBudget._sum.size??0)+q.size<=64*1024*1024&&roomBudget._count<64&&(roomBudget._sum.size??0)+q.size<=64*1024*1024&&pendingBudget<8&&lifetime<512,429,"rate_limited");
        const id=randomBytes(32).toString("base64url");
        await tx.nativeMlsMediaObject.create({data:{id,...whereScope,...whereOwner,reservationReceipt:q.receipt,cipherDigest:q.cipherDigest,size:q.size,createdAt:locked.now,expiresAt:new Date(locked.now.getTime()+NATIVE_MEDIA_RESERVATION_MS)}});
        if(production){require(fileGrantTag);await tx.nativeMlsProductionFileSlotV1.create({data:{id,fileGrantTag}});}
        return {id};
      });
      return reply.send(result);
    }catch(error){return faultReply(reply,error);}
  });
  // Raw parser scoped to this route plugin, not the public app parser. The
  // signed selector header contains only public IDs/digest/one-shot proof;
  // Fastify's existing logger serializes path/method, not this header/body.
  app.register(async rawApp=>{
    rawApp.addContentTypeParser(NATIVE_MEDIA_CONTENT_TYPE,{parseAs:"buffer",bodyLimit:NATIVE_MLS_MEDIA_PILOT_MAX_BYTES},(_req,body,done)=>done(null,body));
    rawApp.post(PREFIX+"upload",{bodyLimit:NATIVE_MLS_MEDIA_PILOT_MAX_BYTES,onRequest:(req,reply)=>guard(req,reply,true)},async(req,reply)=>{
      let id:string|undefined;const cancel=cancellation(req,reply);
      try{
        const actor=authenticated(req),input=proof(req,"mediaUpload",true),q=bodies.mediaUpload.parse(parsePayload(input));
        require(Buffer.isBuffer(req.body)&&req.body.length===q.size&&Number(req.headers["content-length"])===q.size&&digest(req.body)===q.cipherDigest,400,"invalid_request");
        const bytes=req.body;
        const staged=await nativeMlsAdmissionTransaction(db,async tx=>{
          const {actual,locked,fileGrantTag}=await consumeProof(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups);
          const row=await tx.nativeMlsMediaObject.findFirst({where:{id:q.id,...rowScope(actual),...rowOwner(actor,input.deviceId),cipherDigest:q.cipherDigest,size:q.size,expiresAt:{gt:locked.now}}});
          require(row,404,"not_found");
          if(production)require(fileGrantTag&&await tx.nativeMlsProductionFileSlotV1.count({where:{id:row.id,fileGrantTag}})===1,409,"invalid_state");
          if(row.state==="complete")return {row,already:true,fileGrantTag};
          require(row.state==="reserved",409,"invalid_state");
          require(await tx.$executeRaw`UPDATE "native_mls_media_object" SET state='uploading',"putStartedAt"=(clock_timestamp() AT TIME ZONE 'UTC') WHERE id=${row.id} AND state='reserved' AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`===1);
          return {row,already:false,fileGrantTag};
        },cancel.signal);
        if(staged.already)return reply.send({id:q.id});
        id=q.id;
        require(!cancel.signal.aborted,503,"unavailable");
        await storage.put(object(staged.row),bytes,cancel.signal);
        require(!cancel.signal.aborted,503,"unavailable");
        await nativeMlsAdmissionTransaction(db,async tx=>{
          // Reacquire CURRENT live session, pair, head, consent and scope.
          const fresh=await lockMedia(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups);
          require(fresh.fileGrantTag===staged.fileGrantTag,409,"media_consent_required");
          require(await tx.$executeRaw`UPDATE "native_mls_media_object" SET state='complete',"completedAt"=(clock_timestamp() AT TIME ZONE 'UTC')
            WHERE id=${q.id} AND state='uploading' AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')`===1);
        },cancel.signal);
        require(!cancel.signal.aborted,503,"unavailable");
        id=undefined;return reply.send({id:q.id});
      }catch(error){if(id)await retireUnpublished(id).catch(()=>{/* Durable expiry reaper reconciles. */});return faultReply(reply,error);}
      finally{cancel.release();}
    });
  });
  app.post(PREFIX+"read",{bodyLimit:8192,onRequest:jsonGuard},async(req,reply)=>{
    const cancel=cancellation(req,reply);
    try{
      const actor=authenticated(req),input=proof(req,"mediaRead"),q=bodies.mediaRead.parse(parsePayload(input));
      async function grant(tx:Tx,prove:boolean){
        const {actual,fileGrantTag}=await (prove?consumeProof(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups):lockMedia(tx,actor,input,origin,protocol,wide16Enabled,production,productionGroups));
        const row=await tx.nativeMlsMediaObject.findFirst({where:{id:q.id,...rowScope(actual),state:"attached",eventSeq:q.seq,eventReceipt:q.receipt}});
        require(row,404,"not_found");
        const eventKey={conversationId_generation_seq:{conversationId:actual.conversationId,generation:actual.generation,seq:q.seq}};
        const select={deviceId:true,receipt:true,kind:true,attachmentIds:true} as const;
        const event=protocol===2?await tx.nativeMlsDmV2Envelope.findUnique({where:eventKey,select}):await tx.nativeMlsV3Envelope.findUnique({where:eventKey,select});
        require(event&&event.kind==="application"&&event.receipt===q.receipt&&event.deviceId===row.deviceId&&sameArray(event.attachmentIds,[q.id]),404,"not_found");
        return {row,fileGrantTag};
      }
      const admitted=await nativeMlsAdmissionTransaction(db,tx=>grant(tx,true),cancel.signal);
      const bytes=await storage.get(object(admitted.row),cancel.signal);
      require(!cancel.signal.aborted&&Buffer.isBuffer(bytes)&&bytes.length===admitted.row.size&&digest(bytes)===admitted.row.cipherDigest,503,"unavailable");
      const fresh=await nativeMlsAdmissionTransaction(db,tx=>grant(tx,false),cancel.signal);
      require(!cancel.signal.aborted&&fresh.fileGrantTag===admitted.fileGrantTag&&fresh.row.cipherDigest===admitted.row.cipherDigest&&fresh.row.size===admitted.row.size,404,"not_found");
      return secureHeaders(reply).header("Content-Disposition","attachment").header("Content-Length",String(bytes.length)).type(NATIVE_MEDIA_CONTENT_TYPE).send(bytes);
    }catch(error){return faultReply(reply,error);}finally{cancel.release();}
  });
  if(reap){
    let timer:ReturnType<typeof setInterval>|undefined,busy=false;
    const tick=()=>{if(busy)return;busy=true;void sweepNativeMlsMedia(db,storage).catch(()=>{}).finally(()=>{busy=false;});};
    app.addHook("onReady",async()=>{timer=setInterval(tick,60000);timer.unref();});
    app.addHook("onClose",async()=>{if(timer)clearInterval(timer);});
  }
}

export function nativeMlsMediaV3PilotEnabled(env:NodeJS.ProcessEnv,origin:string|undefined){
  return env.E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT==="true"&&nativeMlsDmV3PilotEnabled(env,origin);
}
export function nativeMlsMediaV3Store(env:NodeJS.ProcessEnv,origin:string|undefined):NativeMediaStore|undefined {
  if(!nativeMlsMediaV3PilotEnabled(env,origin))return;
  try{return createNativeMediaS3Store(readS3Config(env));}catch{/* No private storage means no attachment capability. */}
}
export const registerNativeMlsMediaV2=(app:FastifyInstance,options:MediaOptions)=>registerNativeMlsMedia(app,options,2);
export const registerNativeMlsMediaV3=(app:FastifyInstance,options:MediaOptions)=>registerNativeMlsMedia(app,options,3);

/** Only mount after the separate exact canonical production lifecycle gate. */
export function registerNativeMlsProductionMedia(app:FastifyInstance,options:MediaOptions){
  registerNativeMlsMedia(app,options,3,true);
  registerNativeMlsFilePreference(app,options);
}
