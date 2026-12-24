import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { stepUpState } from "@blabber/api/lib/step-up";
import { dmNeedsRequest } from "@blabber/api/lib/chat";
import type { Database } from "@blabber/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { InboxFault, rejectInbox, type InboxRelay } from "./secure-inbox-relay";
import { registerSecureConversations } from "./secure-conversation";

type Actor = {userId:string;sessionId:string;sessionCreatedAt:Date|string|null};
type Options = {db:Database;origins:readonly string[];relay:InboxRelay;
  session:(req:FastifyRequest)=>Promise<Actor|null>;redis?:null;conversationCutover?:boolean};
const binding = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const expectedHomeserverOrigin=z.string().min(1).max(512);
const sessionBody = z.strictObject({expectedHomeserverOrigin,expectedOwnerId:z.string().min(1).max(255),deviceBinding:binding.optional()});
const resetBody = z.strictObject({expectedHomeserverOrigin,confirm:z.literal("reset_secure_inbox"),expectedUserId:z.string().min(1).max(255)});
const mxidInput=z.string().max(255).regex(/^@ic_[0-9a-f]{32}:[a-z0-9.-]+$/);
const group=z.literal(true).optional();
const peerBody = z.union([
  z.strictObject({username:z.string().trim().min(1).max(40).regex(/^@?[a-zA-Z0-9_]+$/),group}),
  z.strictObject({userId:mxidInput,group}),
  z.strictObject({userIds:z.array(mxidInput).min(1).max(7).refine(ids=>new Set(ids).size===ids.length),group}),
]);
const checkBody = z.strictObject({deviceBinding:binding});
const digest = (v:string) => createHash("sha256").update(v).digest("hex");
const prefix = "/api/secure-messages/";
type Tx = Omit<Database,"$connect"|"$disconnect"|"$on"|"$transaction"|"$use"|"$extends">;

async function currentAccount(tx:Tx,id:string) {
  const [user,state,deletion]=await Promise.all([
    tx.user.findUnique({where:{id},select:{id:true,suspendedUntil:true,isPrivate:true,chatWhoCanMessage:true,chatWhoCanInvite:true}}),
    tx.accountState.findUnique({where:{userId:id},select:{deactivatedAt:true}}),
    tx.accountDeletion.findFirst({where:{userId:id,cancelledAt:null,completedAt:null},select:{userId:true}}),
  ]);
  if (!user || state?.deactivatedAt || deletion || (user.suspendedUntil && user.suspendedUntil.getTime()>Date.now())) return null;
  return user;
}

export function registerSecureInbox(app:FastifyInstance,{db,origins,relay,session,redis,conversationCutover}:Options) {
  if(conversationCutover) registerSecureConversations(app,{db,origins,relay,session,redis});
  const limited=(name:string,limit:number,windowMs=60_000)=>createSharedRateLimiter({name:"secure-inbox-"+name,limit,windowMs,redis});
  // Keep the expensive provisioning/rotation path isolated: a shared classroom/NAT's
  // directory traffic must neither exhaust session checks nor increase issuance quotas.
  const enrollmentIngress=limited("enrollment-ip",90), directoryIngress=limited("directory-ip",600),
    statusIngress=limited("status-ip",600,5*60_000), issuance=limited("session",6), rotation=limited("reset",2,3_600_000),
    directory=limited("peer",60), status=limited("check",30);

  let pendingBrokerOperations=0;
  for (const action of ["session","reset","peer","check"] as const) {
    app.post(prefix+action,{bodyLimit:1024},async(req,reply)=>{
      reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer").header("X-Content-Type-Options","nosniff");
      let holdsSlot=false;
      try {
        const ingress=action==="check"?statusIngress:action==="peer"?directoryIngress:enrollmentIngress;
        if (!await ingress.allow(req.ip)) rejectInbox(429,"rate_limited");
        if (!req.headers.origin || !origins.includes(req.headers.origin) || req.headers.authorization ||
            !req.headers["content-type"]?.startsWith("application/json")) rejectInbox(403,"forbidden");
        const actor=await session(req);
        if (!actor) return rejectInbox(401,"session_required");
        const budget={session:issuance,reset:rotation,peer:directory,check:status}[action];
        if (!await budget.allow(actor.userId)) rejectInbox(429,"rate_limited");
        const parsed={session:sessionBody,reset:resetBody,peer:peerBody,check:checkBody}[action].safeParse(req.body);
        if (!parsed.success) rejectInbox(400,"invalid_request");
        if ((action==="session" || action==="reset") && (req.body as {expectedHomeserverOrigin?:string}).expectedHomeserverOrigin!==relay.publicOrigin) rejectInbox(403,"forbidden");
        if (action==="session" && sessionBody.parse(req.body).expectedOwnerId!==actor.userId) rejectInbox(403,"forbidden");
        if (action==="session" || action==="reset") {
          if (pendingBrokerOperations>=8) rejectInbox(503,"unavailable");
          pendingBrokerOperations++;holdsSlot=true;
        }
        // Do not permit a cached session after actual revocation. Read current account/ACL in PostgreSQL.
        const result=await db.$transaction(async tx=>{
          const {userId}=actor;
          // Serialize session creation/reset under one owner; do not hold a global lock.
          if (action==="session" || action==="reset") await tx.$queryRaw`select 1 from pg_advisory_xact_lock(hashtext(${'secure.inbox.owner'}), hashtext(${userId}))`;
          const dbSession=await tx.session.findFirst({where:{id:actor.sessionId,userId,expiresAt:{gt:new Date()}},select:{createdAt:true}});
          if (!dbSession) return rejectInbox(401,"session_required");
          if ((action==="session" || action==="reset") && !(await stepUpState({user:{id:userId},
            session:{id:actor.sessionId,createdAt:dbSession.createdAt}})).confirmed) rejectInbox(403,"step_up_required");
          const caller=await currentAccount(tx,userId);
          if (!caller) return rejectInbox(403,"forbidden");
          const current=await tx.secureInboxIdentity.findFirst({where:{ownerId:userId,retiredAt:null}});
          if (action==="check") {
            const row=await tx.secureInboxDevice.findUnique({where:{bindingHash:digest(checkBody.parse(req.body).deviceBinding)}});
            if (!current || row?.mxid!==current.mxid) rejectInbox(409,"binding_invalid");
            return {active:true};
          }
          if (action==="peer") {
            const target=peerBody.parse(req.body);
            if (!current) return rejectInbox(404,"not_found");
            const raw="userIds" in target?target.userIds:"userId" in target?[target.userId]:null;
            const requestedGroup=target.group===true || (raw?.length??0)>1;
            const filter="username" in target?{owner:{username:target.username.replace(/^@/,"").toLowerCase()}}:{mxid:{in:raw!}};
            const rows=await tx.secureInboxIdentity.findMany({where:{...filter,retiredAt:null},
              select:{mxid:true,owner:{select:{id:true,suspendedUntil:true,isPrivate:true,chatWhoCanMessage:true,chatWhoCanInvite:true}}}});
            if (rows.length!==(raw?.length??1) || rows.some(r=>r.owner.id===userId || (r.owner.suspendedUntil && r.owner.suspendedUntil>new Date())))
              return rejectInbox(404,"not_found");
            const ids=[userId,...rows.map(r=>r.owner.id)];
            const [unavailable,deleting,blocked,follows]=await Promise.all([
              tx.accountState.findFirst({where:{userId:{in:ids},deactivatedAt:{not:null}},select:{userId:true}}),
              tx.accountDeletion.findFirst({where:{userId:{in:ids},cancelledAt:null,completedAt:null},select:{userId:true}}),
              tx.blockedUser.findFirst({where:{blockerId:{in:ids},blockedId:{in:ids}},select:{blockedId:true}}),
              tx.follow.findMany({where:{followerId:{in:ids},followingId:{in:ids}},select:{followerId:true,followingId:true}}),
            ]);
            if (unavailable || deleting || blocked) return rejectInbox(404,"not_found");
            const following=(a:string,b:string)=>follows.some(f=>f.followerId===a && f.followingId===b);
            const members=[caller,...rows.map(r=>r.owner)];
            for (const to of members) for (const from of members) {
              if (to.id===from.id || (!raw && from.id!==userId)) continue;
              const outgoing=following(from.id,to.id), incoming=following(to.id,from.id);
              if (!["everyone","following","nobody"].includes(to.chatWhoCanMessage) || dmNeedsRequest({
                recipientIsPrivate:to.isPrivate,recipientFollowsSender:incoming,senderFollowsRecipient:outgoing,chatWhoCanMessage:to.chatWhoCanMessage,
              })) return rejectInbox(404,"not_found");
              if (requestedGroup && to.chatWhoCanInvite!=="everyone" && !(to.chatWhoCanInvite==="mutuals" && incoming && outgoing))
                return rejectInbox(404,"not_found");
            }
            return "userIds" in target?{userIds:target.userIds}:{userId:rows[0]!.mxid};
          }
          let mxid=current?.mxid;
          const old=action==="reset"?resetBody.parse(req.body):undefined;
          if (old && (!mxid || mxid!==old.expectedUserId)) rejectInbox(409,"stale_identity");
          const existing=action==="session"?sessionBody.parse(req.body).deviceBinding:undefined;
          if (existing && !mxid) rejectInbox(409,"binding_invalid");
          if (!mxid || old) {
            const next=relay.newId();
            // A failed HTTP request or DB rollback can orphan a passwordless identity, never claim an existing one.
            await relay.register(next);
            if (old && mxid) {
              await tx.secureInboxIdentity.update({where:{mxid},data:{retiredAt:new Date()}});
            }
            await tx.secureInboxIdentity.create({data:{ownerId:userId,mxid:next}});
            mxid=next;
          }
          let deviceId:string;
          const deviceBinding=existing ?? randomBytes(32).toString("base64url");
          if (existing) {
            const row=await tx.secureInboxDevice.findUnique({where:{bindingHash:digest(existing)}});
            if (!row || row.mxid!==mxid) return rejectInbox(409,"binding_invalid");
            deviceId=row.deviceId;
          } else {
            if (await tx.secureInboxDevice.count({where:{mxid}})>=32) rejectInbox(409,"device_limit");
            deviceId="INC_"+randomUUID();
            await tx.secureInboxDevice.create({data:{bindingHash:digest(deviceBinding),mxid,deviceId}});
          }
          const accessToken=await relay.login(mxid,deviceId);
          // Registration and login can take several seconds. A concurrent logout/expiry
          // or account suspension must not release credentials after the initial check.
          // Take the session lock only at handoff, not while waiting for registration.
          // If logout got there first we roll back; otherwise issuance commits first.
          const liveSession=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "session"
            WHERE id=${actor.sessionId} AND "userId"=${userId} AND "expiresAt">(clock_timestamp() AT TIME ZONE 'UTC')
            FOR SHARE`;
          if (!liveSession.length) return rejectInbox(401,"session_required");
          if (!await currentAccount(tx,userId)) return rejectInbox(403,"forbidden");
          // Validate the replacement session BEFORE invalidating any old relay tokens.
          // Only a successful SQL commit can expose the new generation to future requests.
          if (old) await relay.revokeAll(old.expectedUserId);
          return {userId:mxid,deviceId,accessToken,deviceBinding,homeserverOrigin:relay.publicOrigin};
        },{maxWait:3000,timeout:20_000});
        return reply.send(result);
      } catch (e) {
        const statusCode=e instanceof InboxFault?e.status:503;
        if(statusCode===429)reply.header("Retry-After","60");
        return reply.code(statusCode).send({error:e instanceof InboxFault?e.code:"unavailable"});
      } finally {if (holdsSlot) pendingBrokerOperations--;}
    });
  }
}
