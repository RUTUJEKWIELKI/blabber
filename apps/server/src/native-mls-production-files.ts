import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { requireProductionQuota } from "./native-mls-production-quota";
import { stepUpState } from "@blabber/api/lib/step-up";
import type { NativeMediaStore } from "@blabber/api/lib/native-mls-attachment-storage";
import { NativeMlsFault, nativeMlsAdmissionTransaction, requireNativeMls as check,
  type NativeMlsOptions, type NativeMlsTx } from "./native-mls-dm";
import { nativeMlsProductionRequestHost } from "./native-mls-production";

const maxFile=3*1024*1024;
const installationBudget=128*1024*1024;
const body=z.strictObject({expectedOwnerId:z.string().min(1).max(255),decision:z.enum(["approve","withdraw"]).optional()});

/** Call only while the V3 operation holds current owner locks. Preference
 * changes take the same lock. A missing grant is never consent. */
export async function currentFileGrantTag(tx:NativeMlsTx,owners:readonly string[]){
  if(owners.length<2||owners.length>8||new Set(owners).size!==owners.length)return null;
  const rows=await tx.nativeMlsProductionFileGrantV1.findMany({where:{ownerId:{in:[...owners]},enabled:true},select:{ownerId:true,revision:true},orderBy:{ownerId:"asc"}});
  if(rows.length!==owners.length)return null;
  return createHash("sha256").update(JSON.stringify(rows.map(r=>[r.ownerId,r.revision.toString()]))).digest("base64url");
}

export function registerNativeMlsFilePreference(app:FastifyInstance,{db,origin,redis,session}:NativeMlsOptions){
  const ip=createSharedRateLimiter({name:"native-files-pref-ip",limit:120,windowMs:60000,redis,requireRedis:true});
  const owner=createSharedRateLimiter({name:"native-files-pref-owner",limit:36,windowMs:60000,redis,requireRedis:true});
  app.post("/api/secure-messages/mls/production-media-preference",{bodyLimit:1024},async(req,reply)=>{
    reply.headers({"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"});
    try{
      await requireProductionQuota(ip,req.ip);
      check(origin==="https://www.incommon.rocks"&&req.headers.origin===origin&&nativeMlsProductionRequestHost(req.headers.host)&&
        !req.headers.authorization&&!req.headers["content-encoding"]&&/^application\/json(?:;|$)/i.test(req.headers["content-type"]??""),403,"forbidden");
      const actor=await session(req);check(actor,401,"session_required");await requireProductionQuota(owner,actor.userId);
      const parsed=body.safeParse(req.body);check(parsed.success,400,"invalid_request");
      check(parsed.data.expectedOwnerId===actor.userId,403,"forbidden");
      const decision=parsed.data.decision;
      const result=await nativeMlsAdmissionTransaction(db,async tx=>{
        const [own]=await tx.$queryRaw<{live:boolean}[]>`SELECT public.incommon_native_production_account_live(${actor.userId}) AS live`;
        check(own?.live,403,"forbidden");
        const sess=await tx.$queryRaw<{createdAt:Date}[]>`SELECT "createdAt" FROM "session" WHERE id=${actor.sessionId} AND "userId"=${actor.userId}
          AND "expiresAt">clock_timestamp() AT TIME ZONE 'UTC' FOR SHARE`;
        check(sess.length===1,401,"session_required");
        if(decision){
          check((await stepUpState({user:{id:actor.userId},session:{id:actor.sessionId,createdAt:sess[0]!.createdAt}})).confirmed,403,"step_up_required");
          const enabled=decision==="approve";
          await tx.$executeRaw`INSERT INTO native_mls_production_file_grant_v1 ("ownerId",enabled) VALUES (${actor.userId},${enabled})
            ON CONFLICT ("ownerId") DO UPDATE SET enabled=EXCLUDED.enabled,revision=native_mls_production_file_grant_v1.revision+1,"changedAt"=clock_timestamp() AT TIME ZONE 'UTC'
            WHERE native_mls_production_file_grant_v1.enabled<>EXCLUDED.enabled`;
          return {enabled};
        }
        return {enabled:!!(await tx.nativeMlsProductionFileGrantV1.findUnique({where:{ownerId:actor.userId},select:{enabled:true}}))?.enabled};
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

/** Only this storage backend's expired pending slots are swept; no S3 side effects.
 * Runs when issuing an authorized reserve challenge so cleanup commits even
 * when a subsequent reservation is rejected for being over budget. */
export async function sweepExpiredProductionFileSlots(tx:NativeMlsTx){
  await tx.$executeRaw`UPDATE native_mls_media_object m SET state='retired',"retiredAt"=(clock_timestamp() AT TIME ZONE 'UTC'),
    "purgeAfter"=(clock_timestamp() AT TIME ZONE 'UTC')+interval '10 minutes'
    WHERE m.id IN (SELECT x.id FROM native_mls_media_object x JOIN native_mls_production_file_slot_v1 p ON x.id=p.id
      WHERE x.state IN ('reserved','uploading','complete') AND x."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC'
      ORDER BY x."expiresAt" LIMIT 64 FOR UPDATE OF x SKIP LOCKED)`;
}
/** Serialize the installation budget in the same transaction as accepting a signed reservation. */
export async function prepareProductionFileBudget(tx:NativeMlsTx,size:number){
  // The snapshot for the SUM below must start AFTER this lock is acquired;
  // otherwise two waiters at repeatable-read could count the same stale rows.
  const [row]=await tx.$queryRaw<{allowed:boolean}[]>`SELECT current_setting('transaction_isolation')='read committed' AS allowed, pg_advisory_xact_lock(17844902,59)::text AS guard`;
  check(row?.allowed===true,503,"unavailable");
  const [budget]=await tx.$queryRaw<{bytes:bigint;slots:bigint}[]>`SELECT COALESCE(SUM(m.size),0) AS bytes,count(*) AS slots
      FROM native_mls_media_object m JOIN native_mls_production_file_slot_v1 p ON p.id=m.id`;
  check(size>0&&size<=maxFile&&budget&&Number(budget.bytes)+size<=installationBudget&&Number(budget.slots)<1024,429,"rate_limited");
}

/** A native DB store deliberately has no object URL or public download API.
 * The caller has freshly checked device proof, session, roster, epoch, grants,
 * and the signed event; storage itself also checks immutable metadata scope. */
export function createProductionNativeMediaStore(db:NativeMlsOptions["db"]):NativeMediaStore{
  return {
    async put({id,size,scope:s},bytes,signal){
      check(!signal?.aborted&&s.protocol===3&&bytes.byteLength===size&&size<=maxFile,400,"invalid_request");
      const result=await db.$executeRaw`WITH allowed AS MATERIALIZED (
          SELECT id FROM native_mls_media_object WHERE id=${id} AND protocol=3 AND "conversationId"=${s.conversationId}
            AND generation=${s.generation} AND "groupId"=${s.groupId} AND "rosterHash"=${s.rosterHash} AND epoch=${s.epoch}
            AND size=${size} AND state='uploading' AND "expiresAt">clock_timestamp() AT TIME ZONE 'UTC' FOR UPDATE)
          UPDATE native_mls_production_file_slot_v1 p SET ciphertext=${Buffer.from(bytes)}
          FROM allowed WHERE p.id=allowed.id AND p.ciphertext IS NULL`;
      check(!signal?.aborted&&result===1,409,"invalid_state");
    },
    async get({id,size,scope:s},signal){
      check(!signal?.aborted&&s.protocol===3&&size>0&&size<=maxFile,404,"not_found");
      const rows=await db.$queryRaw<{ciphertext:Uint8Array}[]>`SELECT p.ciphertext FROM native_mls_production_file_slot_v1 p
        JOIN native_mls_media_object m ON m.id=p.id WHERE m.id=${id} AND m.protocol=3 AND m."conversationId"=${s.conversationId}
          AND m.generation=${s.generation} AND m."groupId"=${s.groupId} AND m."rosterHash"=${s.rosterHash} AND m.epoch=${s.epoch}
          AND m.size=${size} AND m.state='attached' AND octet_length(p.ciphertext)=m.size`;
      check(!signal?.aborted&&rows.length===1&&rows[0]!.ciphertext.byteLength===size,404,"not_found");
      return Buffer.from(rows[0]!.ciphertext);
    },
    async deleteRetired(){throw new NativeMlsFault(409,"invalid_state");}, // retirement is atomic in PostgreSQL; never use the S3 sweeper here.
  };
}
