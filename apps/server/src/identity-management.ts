import { randomBytes, randomUUID } from "node:crypto";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { violatesContentPolicy } from "@blabber/auth/content-policy";
import { activeIdentityAccount, localIdentityCallbacks, signedIdentityRequest, validIdentityCallback } from "@blabber/auth/identity-provider";
import { issueIdentityConsentTicket } from "@blabber/auth/identity-consent";
import type { Database } from "@blabber/db";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

type Session = {id:string;userId:string;name:string};
type Config = { enabled:boolean; secret:string; apiOrigin:string; webOrigins:readonly string[];allowLocalRedirects:boolean };
type Options = {db:Database;config:Config;session:(req:FastifyRequest)=>Promise<Session|null>};
const requestBody=z.strictObject({oauth_query:z.string().min(1).max(8192)});
const appBody=z.strictObject({name:z.string().trim().min(2).max(64),redirectUri:z.string().max(2048)});
const appRoute=z.strictObject({clientId:z.string().regex(/^ic_id_[A-Za-z0-9_-]{32}$/)});
const grantRoute=z.strictObject({id:z.string().min(1).max(128)});
const select={clientId:true,name:true,redirectUris:true} as const;
const present=(r:{clientId:string;name:string|null;redirectUris:string[]})=>({clientId:r.clientId,name:r.name,redirectUri:r.redirectUris[0]});

/** Browser-owned app registration and consent review, not dynamic client registration. */
export function registerIdentityManagement(server: FastifyInstance, {db,config,session}:Options) {
  if(!config.enabled)return;
  const ipBudget=createSharedRateLimiter({name:"identity-management",limit:60,windowMs:60_000});
  const reviewBudget=createSharedRateLimiter({name:"identity-consent-review",limit:30,windowMs:60_000});
  const createBudget=createSharedRateLimiter({name:"identity-app-create",limit:6,windowMs:3_600_000});
  const origins=new Set([...config.webOrigins,config.apiOrigin]);
  server.register(async app=>{
    app.addHook("onRequest",async(req,reply)=>{
      reply.header("Cache-Control","private, no-store").header("Referrer-Policy","no-referrer");
      if(!await ipBudget.allow(req.ip))return reply.code(429).header("Retry-After","60").send({error:"rate_limited"});
      if(req.method!=="GET"&&(!req.headers.origin||!origins.has(req.headers.origin)))return reply.code(403).send({error:"invalid_origin"});
    });
    const current=async(req:FastifyRequest)=>{
      const s=await session(req);
      return s && await activeIdentityAccount(db,s.userId)?s:null;
    };
    for(const requireSession of [false,true] as const) {
      app.post(requireSession?"/preview":"/request",{bodyLimit:12288},async(req,reply)=>{
        const input=requestBody.safeParse(req.body);
        if(!input.success)return reply.code(400).send({error:"invalid_request"});
        const s=requireSession?await current(req):null;
        if(requireSession&&!s)return reply.code(401).send({error:"session_required"});
        const summary=await signedIdentityRequest(db,input.data.oauth_query,config.secret);
        if(!summary)return reply.code(400).send({error:"invalid_request"});
        if (!s) return summary;
        if (!await reviewBudget.allow(s.userId)) return reply.code(429).header("Retry-After","60").send({error:"rate_limited"});
        const consentTicket = await issueIdentityConsentTicket(db, s.id, input.data.oauth_query);
        return {...summary, account:{id:s.userId,name:s.name}, consentTicket};
      });
    }
    app.get("/apps",async(req,reply)=>{
      const s=await current(req);
      if(!s)return reply.code(401).send({error:"session_required"});
      const rows=await db.oauthClient.findMany({where:{userId:s.userId},select,orderBy:{createdAt:"desc"},take:20});
      return {apps:rows.map(present)};
    });
    app.post("/apps",{bodyLimit:4096},async(req,reply)=>{
      const s=await current(req);
      if(!s)return reply.code(401).send({error:"session_required"});
      const input=appBody.safeParse(req.body);
      if(!input.success || /[\p{Cc}\p{Cf}]/u.test(input.data.name) ||
          violatesContentPolicy(input.data.name) || !validIdentityCallback(input.data.redirectUri,config.allowLocalRedirects && localIdentityCallbacks(process.env.NODE_ENV,config.apiOrigin)))
        return reply.code(400).send({error:"invalid_application"});
      if(!await createBudget.allow(s.userId))return reply.code(429).header("Retry-After","3600").send({error:"rate_limited"});
      const {name,redirectUri}=input.data;
      // Concurrent registrations for this owner cannot race the durable quota.
      const row=await db.$transaction(async tx=>{
        await tx.$queryRaw`SELECT id FROM "user" WHERE id = ${s.userId} FOR UPDATE`;
        if(await tx.oauthClient.count({where:{userId:s.userId}})>=20)return null;
        return tx.oauthClient.create({data:{
          id:randomUUID(),clientId:"ic_id_"+randomBytes(24).toString("base64url"),name,userId:s.userId,
          redirectUris:[redirectUri],disabled:false,skipConsent:false,enableEndSession:false,subjectType:"public",
          scopes:["openid","profile"],grantTypes:["authorization_code"],responseTypes:["code"],
          requirePKCE:true,tokenEndpointAuthMethod:"none",applicationType:"web",createdAt:new Date(),updatedAt:new Date(),
        },select});
      });
      if(!row)return reply.code(409).send({error:"app_limit"});
      return reply.code(201).send(present(row));
    });
    app.delete("/apps/:clientId",async(req,reply)=>{
      const s=await current(req);
      if(!s)return reply.code(401).send({error:"session_required"});
      const p=appRoute.safeParse(req.params);
      if(!p.success)return reply.code(404).send({error:"not_found"});
      // Child authorizations/tokens reference clientId with ON DELETE CASCADE.
      const deleted=await db.oauthClient.deleteMany({where:{userId:s.userId,clientId:p.data.clientId}});
      return deleted.count?reply.code(204).send():reply.code(404).send({error:"not_found"});
    });
    app.get("/grants",async(req,reply)=>{
      const s=await current(req);
      if(!s)return reply.code(401).send({error:"session_required"});
      const grants=await db.oauthConsent.findMany({where:{userId:s.userId},select:{id:true,clientId:true,scopes:true},orderBy:{updatedAt:"desc"}});
      const apps=await db.oauthClient.findMany({where:{clientId:{in:grants.map(g=>g.clientId)}},select:{clientId:true,name:true}});
      const names=new Map(apps.map(a=>[a.clientId,a.name]));
      return {grants:grants.map(g=>({...g,name:names.get(g.clientId)??null}))};
    });
    app.delete("/grants/:id",async(req,reply)=>{
      const s=await current(req);
      if(!s)return reply.code(401).send({error:"session_required"});
      const p=grantRoute.safeParse(req.params);
      if(!p.success)return reply.code(404).send({error:"not_found"});
      const done=await db.$transaction(async tx=>{
        const g=await tx.oauthConsent.findFirst({where:{userId:s.userId,id:p.data.id},select:{clientId:true}});
        if(!g)return false;
        const where={userId:s.userId,clientId:g.clientId};
        await tx.oauthConsent.deleteMany({where});
        await tx.oauthAccessToken.deleteMany({where});
        await tx.oauthRefreshToken.deleteMany({where});
        return true;
      });
      return done?reply.code(204).send():reply.code(404).send({error:"not_found"});
    });
  },{prefix:"/api/identity"});
}
