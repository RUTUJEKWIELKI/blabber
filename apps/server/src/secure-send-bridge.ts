import { randomUUID } from "node:crypto";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import type { Database } from "@blabber/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { eligibleRoster } from "./secure-conversation";
import { InboxFault } from "./secure-inbox-relay";

type Tx = Omit<Database,"$connect"|"$disconnect"|"$on"|"$transaction"|"$use"|"$extends">;
type Actor = { mxid: string; deviceId: string };
const limit = 262_144;
const opaque = /^[a-zA-Z0-9._~-]+$/;
const encoded = /^[A-Za-z0-9+/=_-]+$/;
const bodySchema = z.strictObject({
  algorithm:z.literal("m.megolm.v1.aes-sha2"),
  ciphertext:z.string().min(1).max(limit).regex(encoded),
  session_id:z.string().min(1).max(256).regex(encoded),
  sender_key:z.string().min(1).max(256).regex(encoded).optional(),
  device_id:z.string().min(1).max(256).regex(opaque).optional(),
});
type CipherEnvelope = z.infer<typeof bodySchema>;
const sealedRoute = "/_matrix/client/:version/rooms/:roomId/send/m.room.encrypted/:txnId";
class SendFault extends Error {
  constructor(readonly status:number,readonly code:string){super(code);}
}
const deny = (status=403,code="M_FORBIDDEN"):never=>{throw new SendFault(status,code);};
type DispatchResult={event_id:string}|{errcode:string;status:number};
type SendUpstream={
  whoami(token:string):Promise<Actor>;
  send(token:string,room:string,txn:string,body:CipherEnvelope):Promise<DispatchResult>;
};
function validRoom(room:string,server:string){
  return room.length<=255 && room.startsWith("!") && room.endsWith(":"+server) &&
    opaque.test(room.slice(1,-server.length-1));
}

async function smallJson(response:Response):Promise<Record<string,unknown>>{
  const reader=response.body?.getReader();
  if(!reader) throw new Error("PRIVATE_RELAY_RESPONSE");
  const chunks:Uint8Array[]=[];let total=0;
  try {
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;
      if(total>8192){await reader.cancel();throw new Error("PRIVATE_RELAY_RESPONSE");}
      chunks.push(value);
    }
    const result:unknown=JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if(!result || typeof result!=="object" || Array.isArray(result))throw new Error("PRIVATE_RELAY_RESPONSE");
    return result as Record<string,unknown>;
  } finally {reader.releaseLock();}
}

/** The internal relay is configured by the operator, never supplied by a caller.
 * A redirect, invalid response or uncertain write must not be reported as rejected/delivered.
 */
export function createSendUpstream(env:NodeJS.ProcessEnv, request:typeof fetch=fetch):SendUpstream{
  const base=new URL(env.E2EE_MATRIX_INTERNAL_ORIGIN??"");
  if(base.origin !== env.E2EE_MATRIX_INTERNAL_ORIGIN || !(base.protocol==="https:" ||
    (env.NODE_ENV!=="production" && base.protocol==="http:" && ["localhost","127.0.0.1"].includes(base.hostname))))
    throw new Error("INVALID_MANAGED_SEND_RELAY");
  const server=env.E2EE_MATRIX_SERVER_NAME??"";
  if(server.length>200 || !/^[a-z0-9.-]+$/.test(server))throw new Error("INVALID_MANAGED_SEND_SERVER");
  const call=(token:string,path:string,body?:CipherEnvelope)=>request(base.origin+"/_matrix/client/v3/"+path,{
    method:body?"PUT":"GET",headers:{Authorization:"Bearer "+token,...(body?{"Content-Type":"application/json"}:{})},
    redirect:"error",cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(3500),
    ...(body?{body:JSON.stringify(body)}:{}),
  });
  return {
    async whoami(token){
      const r=await call(token,"account/whoami");
      if(!r.ok){await r.body?.cancel(); return deny(r.status===401?401:403,r.status===401?"M_UNKNOWN_TOKEN":"M_FORBIDDEN");}
      const record=await smallJson(r);
      if(typeof record.user_id!=="string"||!record.user_id.startsWith("@ic_")||
        record.user_id.length>255||!/^@ic_[0-9a-f]{32}$/.test(record.user_id.split(":")[0]??"")||
        record.user_id.slice(record.user_id.indexOf(":")+1)!==server||
        typeof record.device_id!=="string"||record.device_id.length>128||!opaque.test(record.device_id)||
        record.is_guest===true) return deny();
      return {mxid:record.user_id,deviceId:record.device_id};
    },
    async send(token,room,txn,body){
      if(!validRoom(room,server)||txn.length>128||!opaque.test(txn))return deny();
      const r=await call(token,"rooms/"+encodeURIComponent(room)+"/send/m.room.encrypted/"+encodeURIComponent(txn),body);
      const result=await smallJson(r);
      if(r.status===200 && typeof result.event_id==="string" && /^\$[A-Za-z0-9_~./:+-]{1,255}$/.test(result.event_id))
        return {event_id:result.event_id};
      // Recognize only definitive Matrix client rejections; a proxy 5xx,
      // transport failure, or unexpected body has ambiguous write outcome.
      if ((r.status===400&&result.errcode==="M_BAD_JSON") ||
          (r.status===401&&result.errcode==="M_UNKNOWN_TOKEN") ||
          (r.status===403&&result.errcode==="M_FORBIDDEN") ||
          (r.status===429&&result.errcode==="M_LIMIT_EXCEEDED"))
        return {status:r.status,errcode:result.errcode as string};
      throw new Error("PRIVATE_RELAY_WRITE_UNCERTAIN");
    },
  };
}

async function currentMapped(tx:Tx,room:string,actor:Actor){
  const found=await tx.secureConversationGeneration.findUnique({where:{roomId:room}});
  const identity=await tx.secureInboxIdentity.findUnique({where:{mxid:actor.mxid}});
  if(!found || !identity || identity.retiredAt) return deny();
  // eligibleRoster takes the parent conversation row lock BEFORE reading the
  // current active roster. All marker changes and retirement share that lock.
  const roster=await eligibleRoster(tx,found.conversationId,identity.ownerId);
  const mapped=await tx.secureConversationGeneration.findUnique({where:{roomId:room}});
  const gate=await tx.secureConversation.findUnique({where:{conversationId:found.conversationId}});
  if(!mapped || mapped.status!=="active" || !gate || mapped.epoch!==gate.epoch ||
     !roster.conversation.plaintextWritesClosed ||
     mapped.memberIds.length!==roster.memberIds.length||mapped.mxids.length!==roster.mxids.length||
     mapped.memberIds.some((v,i)=>v!==roster.memberIds[i]||mapped.mxids[i]!==roster.mxids[i])||
     !mapped.mxids.includes(actor.mxid)||!mapped.memberIds.includes(identity.ownerId))return deny();
  const binding=await tx.secureInboxDevice.findUnique({where:{deviceId:actor.deviceId}});
  if(!binding||binding.mxid!==actor.mxid)return deny();
  return mapped;
}

/** Never admit a new ciphertext after mapping retirement. Mark an already-authorized
 * dispatch durably before any network write, then hold the parent lock during dispatch.
 * A crash/timeout leaves the marker behind, quarantining that generation. A ciphertext
 * admitted before retirement might still arrive after it; it cannot be recalled.
 */
export async function forwardMappedCiphertext(db:Database,upstream:SendUpstream,actor:Actor,token:string,room:string,txn:string,body:CipherEnvelope){
  const marker=randomUUID();
  await db.$transaction(async tx=>{
    const current=await currentMapped(tx,room,actor);
    if(current.pendingSendId)return deny(409,"M_UNAVAILABLE");
    await tx.secureConversationGeneration.update({where:{conversationId_epoch:{conversationId:current.conversationId,epoch:current.epoch}},data:{pendingSendId:marker,pendingSendAt:new Date()}});
  },{maxWait:3000,timeout:10_000});
  return db.$transaction(async tx=>{
    const current=await currentMapped(tx,room,actor);
    if(current.pendingSendId!==marker)return deny(409,"M_UNAVAILABLE");
    const result=await upstream.send(token,room,txn,body);
    await tx.secureConversationGeneration.update({where:{conversationId_epoch:{conversationId:current.conversationId,epoch:current.epoch}},data:{pendingSendId:null,pendingSendAt:null}});
    return result;
  },{maxWait:3000,timeout:15_000});
}

export function registerSecureSendBridge(app:FastifyInstance,{
  db,upstream,webOrigin,serverName,redis,
}:{db:Database;upstream:SendUpstream;webOrigin:string;serverName:string;redis?:null}){
  const ingress=createSharedRateLimiter({name:"secure-mapped-send-ingress",limit:600,windowMs:60_000,redis});
  const perActor=createSharedRateLimiter({name:"secure-mapped-send-owner",limit:100,windowMs:60_000,redis});
  let pending=0;
  app.put(sealedRoute,{bodyLimit:limit,logLevel:"silent"},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    const {version,roomId,txnId}=req.params as Record<string,string>;
    if(req.raw.url?.includes("?")||req.headers.origin!==webOrigin||!["v3","r0"].includes(version??"")||
      typeof roomId!=="string"||!validRoom(roomId,serverName)||!txnId||txnId.length>128||!opaque.test(txnId))
      return reply.code(400).send({errcode:"M_INVALID_PARAM"});
    const token=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9._~+/-]{1,4096})$/)?.[1];
    if(!token) return reply.code(401).send({errcode:"M_MISSING_TOKEN"});
    const body=bodySchema.safeParse(req.body);
    if(!body.success)return reply.code(400).send({errcode:"M_BAD_JSON"});
    if(!await ingress.allow(req.ip)||pending>=16)return reply.code(429).send({errcode:"M_LIMIT_EXCEEDED"});
    pending++;
    try {
      const actor=await upstream.whoami(token);
      if(!await perActor.allow(actor.mxid))return reply.code(429).send({errcode:"M_LIMIT_EXCEEDED"});
      const result=await forwardMappedCiphertext(db,upstream,actor,token,roomId,txnId,body.data);
      return "event_id" in result?reply.send(result):reply.code(result.status).send({errcode:result.errcode});
    } catch(err){
      // Never log a relay exception, identifier, bearer, body, or raw route.
      if(err instanceof SendFault)return reply.code(err.status).send({errcode:err.code});
      if(err instanceof InboxFault)return reply.code(err.status===429?429:403).send({errcode:err.status===429?"M_LIMIT_EXCEEDED":"M_FORBIDDEN"});
      return reply.code(503).send({errcode:"M_UNAVAILABLE"});
    } finally {pending--;}
  });
}
