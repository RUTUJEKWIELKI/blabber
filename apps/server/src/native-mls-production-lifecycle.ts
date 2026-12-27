import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Database } from "@blabber/db";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { requireProductionQuota } from "./native-mls-production-quota";
import { stepUpState } from "@blabber/api/lib/step-up";
import { nativeMlsProductionRequestHost } from "./native-mls-production";
import { nativeMlsAdmissionTransaction, NativeMlsFault as Fault, requireNativeMls as assertAllowed,
  type NativeMlsOptions as Options, type NativeMlsActor as Actor } from "./native-mls-dm";

type ReadDb = Pick<Database, "$queryRaw">;
type RoomCapability = {
  eligible: boolean; mode: string; account_approved: boolean; room_approved: boolean; peer_approved: boolean;
  accepting_new: boolean; can_read: boolean; can_start: boolean; can_cutover: boolean; enrolled: boolean; converted: boolean;
};
type AccountCapability = {
  eligible: boolean; account_approved: boolean; accepting_new: boolean; can_device: boolean;
};
const id = z.string().min(1).max(255);
// Do not send new fields to already-loaded clients: v1 clients strictly
// validate every admission response (and must fail closed on unknown input).
const view = { expectedOwnerId: id, accountDefaultsVersion: z.literal(1).optional() };
const scope = { ...view, conversationId: id.optional() };
const statusRequest = z.strictObject(scope);
const prepareRequest = z.strictObject({ ...view, conversationId: id });
const consentRequest = z.strictObject({
  ...scope, decision: z.enum(["approve","withdraw"]), scope: z.literal("all-private-dms-v1").optional(),
}).refine(data => data.scope === undefined || (data.conversationId === undefined && data.decision === "approve"));
const one = <T>(rows: T[]) => {
  assertAllowed(rows.length === 1,503,"unavailable");
  return rows[0]!;
};

/** Not a session credential. Every caller consumes this status only inside
 * the transaction carrying that exact operation, with SQL revalidating and
 * locking the actual live accounts, enrollment policy and immutable pair. */
export async function nativeMlsProductionDmCapability(tx:ReadDb, actor:Actor, conversationId:string):Promise<RoomCapability> {
  return one(await tx.$queryRaw<RoomCapability[]>`SELECT * FROM public.incommon_native_production_dm_status(${conversationId},${actor.userId},${actor.sessionId})`);
}

export async function nativeMlsProductionDeviceAllowed(tx:ReadDb,actor:Actor):Promise<boolean>{
  return one(await tx.$queryRaw<{allowed:boolean}[]>`SELECT public.incommon_native_production_device_allowed(${actor.userId},${actor.sessionId}) AS allowed`).allowed === true;
}

async function accountCapability(tx:ReadDb,actor:Actor):Promise<AccountCapability>{
  return one(await tx.$queryRaw<AccountCapability[]>`SELECT * FROM public.incommon_native_production_account_status(${actor.userId},${actor.sessionId})`);
}

/** Return only the authenticated caller's own approval and an aggregate
 * peer-approval bit in a currently eligible, explicitly scoped conversation.
 * The client hint cannot grant a write, room admission or closure. */
function publicStatus(value:RoomCapability|AccountCapability) {
  const room = "converted" in value ? value : undefined;
  const account = "can_device" in value ? value : undefined;
  // A retired pending room cannot be reapproved. For converted rooms the
  // SQL phase remains converted even after withdrawal of future enrollment.
  const eligible = value.eligible === true && room?.mode !== "retired";
  const mode = !eligible ? "off" : room?.converted ? "active" :
    room?.can_start || account?.can_device ? "ready" : value.accepting_new && room?.mode !== "retired" ? "opt-in" : "off";
  return { eligible, mode, accountApproved:eligible && value.account_approved === true,
    ownApproved:eligible && room?.room_approved === true, peerApproved:eligible && room?.peer_approved === true,
    acceptingNew:eligible && value.accepting_new === true };
}

/** Explicit first-party user intent. No operator can manufacture consent
 * through this endpoint; the account is derived from the verified cookie,
 * exact Origin/Host and current session. A recent step-up is necessary for
 * both approval and withdrawal. Receipt of consent alone never closes
 * legacy plaintext or creates an MLS group/device. */
export function registerNativeMlsProductionLifecycle(app:FastifyInstance,{db,origin,session,redis}:Options){
  const quota=(name:string,limit:number)=>createSharedRateLimiter({name:"native-mls-production-dm-"+name,limit,windowMs:60_000,redis,requireRedis:true});
  const ip=quota("ip",120),owner=quota("account",40);
  for(const action of ["admission","consent","prepare"] as const)app.post("/api/secure-messages/mls/production-"+action,{bodyLimit:2048},async(req,reply)=>{
    reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
    try{
      await requireProductionQuota(ip,req.ip);
      assertAllowed(req.headers.origin===origin&&nativeMlsProductionRequestHost(req.headers.host)&&!req.headers.authorization&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req); assertAllowed(actor,401,"session_required");
      await requireProductionQuota(owner,actor.userId);
      const parsed=(action==="consent"?consentRequest:action==="prepare"?prepareRequest:statusRequest).safeParse(req.body);
      assertAllowed(parsed.success,400,"invalid_request");
      assertAllowed(parsed.data.expectedOwnerId===actor.userId,403,"forbidden");
      const {conversationId}=parsed.data;
      const includeDefault = parsed.data.accountDefaultsVersion === 1 || action==="prepare" ||
        ("scope" in parsed.data && parsed.data.scope === "all-private-dms-v1");
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        if(action==="consent"){
          const wanted=consentRequest.parse(parsed.data);
          const sessionRow=await tx.session.findFirst({where:{id:actor.sessionId,userId:actor.userId,expiresAt:{gt:new Date()}},select:{createdAt:true}});
          assertAllowed(sessionRow,401,"session_required");
          assertAllowed((await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:sessionRow.createdAt}})).confirmed,403,"step_up_required");
          if (wanted.scope==="all-private-dms-v1") {
            const result=one(await tx.$queryRaw<{outcome:string}[]>`SELECT public.incommon_native_record_account_default_v1(${actor.userId},${actor.sessionId}) AS outcome`);
            assertAllowed(result.outcome!=="pending_legacy_writes",409,"pending_legacy_writes");
            assertAllowed(result.outcome==="enabled",409,"consent_unavailable");
          } else {
            const rows=conversationId
              ? wanted.decision==="approve"
                ? await tx.$queryRaw<{changed:boolean}[]>`SELECT public.incommon_native_production_record_dm_consent(${conversationId},${actor.userId},${actor.sessionId}) AS changed`
                : await tx.$queryRaw<{changed:boolean}[]>`SELECT public.incommon_native_production_withdraw_dm_consent(${conversationId},${actor.userId},${actor.sessionId}) AS changed`
              : wanted.decision==="approve"
                ? await tx.$queryRaw<{changed:boolean}[]>`SELECT public.incommon_native_production_record_account_consent(${actor.userId},${actor.sessionId}) AS changed`
                : await tx.$queryRaw<{changed:boolean}[]>`SELECT public.incommon_native_production_withdraw_account_consent(${actor.userId},${actor.sessionId}) AS changed`;
            assertAllowed(one(rows).changed===true,409,"consent_unavailable");
          }
        }else if(action==="prepare"){
          // Materialize already-recorded standing permissions, never a new
          // approval. Reads stay read-only; the current actor is the only
          // session supplied. A recipient can be offline.
          assertAllowed(conversationId,400,"invalid_request");
          const rows=await tx.$queryRaw<{prepared:boolean}[]>`SELECT public.incommon_native_prepare_account_dm_v1(${conversationId},${actor.userId},${actor.sessionId}) AS prepared`;
          assertAllowed(one(rows).prepared,409,"consent_unavailable");
        }
        const status=publicStatus(conversationId ? await nativeMlsProductionDmCapability(tx,actor,conversationId) : await accountCapability(tx,actor));
        if(!includeDefault)return status;
        const accountWideDm = status.eligible && status.accountApproved && one(await tx.$queryRaw<{active:boolean}[]>`
          SELECT EXISTS (SELECT 1 FROM public.native_mls_account_default_v1 d
            JOIN public.native_mls_production_account_consent a USING ("ownerId","consentEpoch")
            WHERE d."ownerId"=${actor.userId} AND a."withdrawnAt" IS NULL) AS active`).active;
        return {...status,accountWideDm};
      });
      return reply.send(result);
    }catch(error){
      const fault=error instanceof Fault?error:new Fault(503,"unavailable");
      if(fault.status===429)reply.header("Retry-After","60");
      else if(fault.code==="rate_limit_unavailable")reply.header("Retry-After","30");
      return reply.code(fault.status).send({error:fault.code});
    }
  });
}
