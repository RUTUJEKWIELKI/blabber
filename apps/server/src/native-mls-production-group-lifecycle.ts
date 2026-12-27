import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Database } from "@blabber/db";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { requireProductionQuota } from "./native-mls-production-quota";
import { stepUpState } from "@blabber/api/lib/step-up";
import { nativeMlsProductionRequestHost } from "./native-mls-production";
import { nativeMlsAdmissionTransaction, NativeMlsFault, requireNativeMls as assertAllowed,
  type NativeMlsActor as Actor, type NativeMlsOptions as Options } from "./native-mls-dm";

type ReadDb=Pick<Database,"$queryRaw">;
type GroupCapability={eligible:boolean;room_approved:boolean;peer_approved:boolean;accepting_new:boolean;can_start:boolean;can_read:boolean;
  can_cutover:boolean;converted:boolean;roster_version:number;member_ids:string[]};
const id=z.string().min(1).max(255);
const device=z.strictObject({expectedOwnerId:id});
const status=z.strictObject({expectedOwnerId:id,conversationId:id});
const consent=status.extend({decision:z.enum(["approve","withdraw"]),rosterVersion:z.int().nonnegative(),memberIds:z.array(id).min(2).max(4)});
export async function nativeMlsProductionGroupCapability(tx:ReadDb,actor:Actor,cid:string):Promise<GroupCapability>{
  const rows=await tx.$queryRaw<GroupCapability[]>`SELECT * FROM public.incommon_native_production_group_status(${cid},${actor.userId},${actor.sessionId})`;
  assertAllowed(rows.length===1,503,"unavailable");
  return rows[0]!;
}
/** Only the actor's explicit vote for the current private roster, never a
 * flag, stale membership or the older DM permission. No group ID is exposed. */
export async function nativeMlsProductionGroupDeviceAllowed(tx:ReadDb,actor:Actor):Promise<boolean>{
  const rows=await tx.$queryRaw<{conversationId:string}[]>`
    SELECT v."conversationId" FROM public.native_mls_production_group_vote v
    JOIN public.native_mls_production_group_room r USING ("conversationId",revision)
    JOIN public.conversation_participant p ON p."conversationId"=v."conversationId" AND p."userId"=v."ownerId"
    WHERE v."ownerId"=${actor.userId} AND p.status='active' ORDER BY v."conversationId" COLLATE "C" LIMIT 32`;
  // The same global parent order for every device avoids cyclic group-lock
  // acquisition when an owner has more than one outstanding approval.
  for(const row of rows){
    const c=await nativeMlsProductionGroupCapability(tx,actor,row.conversationId);
    if(c.eligible && c.room_approved && (c.accepting_new || c.converted))return true;
  }
  return false;
}
function publicStatus(c:GroupCapability){
  return {eligible:c.eligible,mode:!c.eligible?"off":c.converted&&c.can_start?"active":c.can_start?"ready":c.accepting_new?"opt-in":"off",
    accountApproved:c.room_approved,ownApproved:c.room_approved,peerApproved:c.peer_approved,acceptingNew:c.accepting_new,
    converted:c.converted,rosterVersion:c.roster_version,memberIds:c.eligible?c.member_ids:[]};
}
export function registerNativeMlsProductionGroupLifecycle(app:FastifyInstance,{db,origin,session,redis}:Options){
  if(origin!=="https://www.incommon.rocks")throw Error("NATIVE_MLS_PRODUCTION_GROUP_ORIGIN");
  const quota=(name:string,limit:number)=>createSharedRateLimiter({name:"native-mls-production-group-"+name,limit,windowMs:60_000,redis,requireRedis:true});
  const ip=quota("ip",120),owner=quota("account",40);
  for(const action of ["admission","consent","device-admission"] as const)app.post("/api/secure-messages/mls/production-group-"+action,{bodyLimit:2048},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    try{
      await requireProductionQuota(ip,req.ip);
      assertAllowed(req.headers.origin===origin&&nativeMlsProductionRequestHost(req.headers.host)&&!req.headers.authorization&&!req.headers["content-encoding"]&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req);assertAllowed(actor,401,"session_required");await requireProductionQuota(owner,actor.userId);
      const parsed=(action==="consent"?consent:action==="admission"?status:device).safeParse(req.body);
      assertAllowed(parsed.success,400,"invalid_request");assertAllowed(parsed.data.expectedOwnerId===actor.userId,403,"forbidden");
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        if(action==="device-admission")return {eligible:await nativeMlsProductionGroupDeviceAllowed(tx,actor)};
        assertAllowed("conversationId" in parsed.data,400,"invalid_request");
        const cid=id.parse(parsed.data.conversationId);
        if(action==="consent"){
          const wanted=consent.parse(parsed.data);
          const sessionRow=await tx.session.findFirst({where:{id:actor.sessionId,userId:actor.userId,expiresAt:{gt:new Date()}},select:{createdAt:true}});
          assertAllowed(sessionRow,401,"session_required");
          assertAllowed((await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:sessionRow.createdAt}})).confirmed,403,"step_up_required");
          const rows=await tx.$queryRaw<{changed:boolean}[]>`SELECT public.incommon_native_group_record_vote(${cid},${actor.userId},${actor.sessionId},${wanted.rosterVersion}::integer,${wanted.memberIds}::text[],${wanted.decision}) AS changed`;
          assertAllowed(rows.length===1&&rows[0]!.changed===true,409,"consent_unavailable");
        }
        return publicStatus(await nativeMlsProductionGroupCapability(tx,actor,cid));
      });
      return reply.send(result);
    }catch(error){
      const fault=error instanceof NativeMlsFault?error:new NativeMlsFault(503,"unavailable");
      if(fault.status===429)reply.header("Retry-After","60");
      else if(fault.code==="rate_limit_unavailable")reply.header("Retry-After","30");
      return reply.code(fault.status).send({error:fault.code});
    }
  });
}
