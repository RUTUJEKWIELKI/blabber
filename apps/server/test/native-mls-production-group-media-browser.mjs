// Hermetic browser ↔ actual production-mode route ↔ disposable PostgreSQL.
// Chromium has no network DNS route: every request is fulfilled in-process.
// Session and Redis admission are fixture adapters; this is not a live site,
// cloud provider, auth/login, real Redis, or an independent security audit.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash,randomUUID } from "node:crypto";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDevicePilot } from "../src/native-mls-device.ts";
import { registerNativeMlsDmV3Pilot } from "../src/native-mls-dm-v3.ts";
import { registerNativeMlsProductionLifecycle } from "../src/native-mls-production-lifecycle.ts";
import { registerNativeMlsProductionGroupLifecycle } from "../src/native-mls-production-group-lifecycle.ts";
import { registerNativeMlsProductionMedia } from "../src/native-mls-media.ts";
import { createProductionNativeMediaStore } from "../src/native-mls-production-files.ts";

const url=new URL(process.env.DATABASE_URL);
assert.equal(process.env.RUN_NATIVE_MLS_PRODUCTION_GROUP_MEDIA_BROWSER,"1");
assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"test");
assert.ok(["127.0.0.1","localhost"].includes(url.hostname));assert.equal(url.pathname,"/blabber_test");assert.equal(url.username,"blabber");
assert.ok(process.execArgv.some(p=>p.endsWith("/db/test/local-postgres.mjs")));
const root=fileURLToPath(new URL("../../../",import.meta.url)),origin="https://www.incommon.rocks",base="/api/secure-messages/mls/";
const db=createPrismaClient({DATABASE_URL:url.href}),tmp=await mkdtemp("/tmp/incommon-prod-group-media-");
const actor=()=>({userId:randomUUID(),sessionId:randomUUID()});
const [a,b,c]=[actor(),actor(),actor()],members=[a,b,c],room=randomUUID();
const file={name:"group-private-"+randomUUID()+".txt",body:"Synthetic file contents "+randomUUID()};
const canaries=[file.name,file.body],alerts=[],uploads=[],apiCounts=new Map(),apps=[];
let browser;
function result(r,status){assert.equal(r.status,status,"Unexpected fixture HTTP status: "+r.status+" ("+r.path+")");return r.body;}
try{
  // This harness may change policy only on its explicitly specified empty DB.
  assert.equal(await db.user.count(),0);assert.equal(await db.conversation.count(),0);
  const meta=JSON.parse(await readFile(join(root,"vercel.json"),"utf8"));
  const csp=meta.headers.find(h=>h.source==="/(secure-messages/?)").headers.find(h=>h.key==="Content-Security-Policy").value;
  assert.ok(csp.includes("'wasm-unsafe-eval'"));
  execFileSync(process.execPath,["test/native-mls-group-media-build.mjs",tmp],{cwd:join(root,"apps/web"),timeout:90000,stdio:"pipe",env:{
    PATH:process.env.PATH,HOME:tmp,CI:"true",NODE_ENV:"production",VITE_SERVER_URL:origin,VERCEL:"1",VERCEL_ENV:"production",
    VERCEL_TARGET_ENV:"production",VERCEL_URL:"synthetic-native-group-media-fixture.vercel.app",VARLOCK_TELEMETRY_DISABLED:"1",
    VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true",VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:origin,
    VITE_E2EE_NATIVE_MLS_DM_PILOT:"true",VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"true",
    VITE_E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT:"true",VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT:"true",
  }});
  await db.user.createMany({data:members.map(({userId:id})=>({id,name:"Synthetic media member",email:id+"@example.test"}))});
  await db.session.createMany({data:members.map(({sessionId:id,userId})=>({id,userId,token:randomUUID(),createdAt:new Date(),expiresAt:new Date(Date.now()+3600000)}))});
  await db.conversation.create({data:{id:room,type:"group",isPublic:false,createdById:a.userId,
    participants:{create:members.map(x=>({userId:x.userId,role:x===a?"owner":"member",status:"active"}))}}});
  await db.$executeRaw`UPDATE native_mls_production_group_policy SET "acceptingNew"=true WHERE id='ordinary-group-v1'`;
  // The operator sending requirement is independent of every participant's
  // group/device/file grants. A real, signed native cutover remains possible.
  await db.$executeRaw`UPDATE native_mls_production_enrollment_policy SET "acceptingNew"=true WHERE id='ordinary-dm-v1'`;
  await db.$executeRaw`UPDATE native_mls_private_sending_policy SET enabled=true WHERE id='private-sending-v1'`;
  await assert.rejects(db.message.create({data:{conversationId:room,senderId:a.userId,content:"Rejected fixture text"}}));
  browser=await chromium.launch({headless:true,...(process.env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:process.env.NATIVE_MLS_CHROMIUM_PATH}:{}),
    args:["--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND"]});
  async function connect(person,first=false){
    person.page=await person.context.newPage();await person.page.goto(origin+"/secure-messages?group=true");
    await person.page.waitForFunction(()=>!!globalThis.incommonFixture);
    if(first){
      assert.equal(await person.page.evaluate(()=>incommonFixture.prepare()),true);
      await person.page.reload();await person.page.waitForFunction(()=>!!globalThis.incommonFixture);
    }
    assert.equal(await person.page.evaluate(()=>incommonFixture.confirm()),true);
  }
  for(const person of members){
    const session=async()=>({userId:person.userId,sessionId:person.sessionId});
    const app=Fastify(),opts={db,origin,session,redis:{eval:async()=>1},productionDmLifecycle:true,productionGroupLifecycle:true};
    apps.push(app);
    registerNativeMlsProductionLifecycle(app,opts);registerNativeMlsProductionGroupLifecycle(app,opts);
    registerNativeMlsDevicePilot(app,opts);registerNativeMlsDmV3Pilot(app,{...opts,cutoverEnabled:true,productionMediaEnabled:true});
    registerNativeMlsProductionMedia(app,{...opts,storage:createProductionNativeMediaStore(db)});await app.ready();
    person.context=await browser.newContext({acceptDownloads:false});
    await person.context.route("**/*",async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==origin){alerts.push("non-fixture origin");return route.abort();}
      if(req.method()==="GET"&&u.pathname==="/secure-messages"){
        return route.fulfill({contentType:"text/html",headers:{"Content-Security-Policy":csp,"Cache-Control":"no-store"},body:'<!doctype html><script type="module" src="/assets/fixture.js"></script>'});
      }
      if(req.method()==="GET"&&/^\/assets\/[A-Za-z0-9_-]+\.(?:js|wasm)$/.test(u.pathname)){
        return route.fulfill({contentType:u.pathname.endsWith(".wasm")?"application/wasm":"application/javascript",body:await readFile(join(tmp,u.pathname.slice(1)))});
      }
      if(req.method()==="POST"&&u.pathname.startsWith(base)){
        const payload=req.postDataBuffer()??Buffer.alloc(0),headers=await req.allHeaders();
        if(canaries.some(s=>payload.includes(Buffer.from(s))||JSON.stringify(headers).includes(s)||req.url().includes(encodeURIComponent(s))))alerts.push("fixture plaintext on wire");
        if(u.pathname===base+"media-v3/upload"){
          assert.equal(headers["content-type"],"application/octet-stream");uploads.push(createHash("sha256").update(payload).digest("base64url"));
        }
        apiCounts.set(u.pathname,(apiCounts.get(u.pathname)??0)+1);
        const response=await app.inject({method:"POST",url:u.pathname,headers:{...headers,host:new URL(origin).host},payload});
        return route.fulfill({status:response.statusCode,headers:Object.fromEntries(Object.entries(response.headers).filter(([,v])=>typeof v==="string")),body:response.rawPayload});
      }
      alerts.push("unexpected method/path: "+req.method()+" "+u.pathname);return route.abort();
    });
    await connect(person,true);
  }
  async function api(p,path,extra={},status=200){
    const r=await p.page.evaluate(async ({path,payload})=>{
      const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      return {status:response.status,path,body:await response.json()};
    },{path:base+path,payload:{expectedOwnerId:p.userId,...extra}});
    return result(r,status);
  }
  async function act(p,kind,options={}){
    return p.page.evaluate(({owner,cid,action,file})=>incommonFixture.act(owner,cid,action,file),
      {owner:p.userId,cid:room,action:{kind,...options},file});
  }
  async function groupConsent(p){
    const status=await api(p,"production-group-admission",{conversationId:room});
    return api(p,"production-group-consent",{conversationId:room,decision:"approve",rosterVersion:status.rosterVersion,memberIds:status.memberIds});
  }
  for(const p of members)await groupConsent(p);
  for(const p of members)p.initial=await act(p,"enroll");
  assert.equal(new Set(members.map(p=>p.initial.self)).size,3);
  const state=async p=>act(p,"refresh");
  const pins=p=>Object.fromEntries(members.filter(x=>x!==p).map(x=>[x.initial.self,x.initial.pin]));
  const start=await act(a,"request",{selectedDeviceIds:members.map(p=>p.initial.self).sort(),expectedHead:null,fingerprints:pins(a)});
  const head=start.head;assert.ok(head?.groupId);
  for(const p of [b,c,a]){await state(p);await act(p,"consent",{expectedHead:head,fingerprints:pins(p)});}
  const active=new Set();
  for(let round=0;round<12&&active.size<members.length;round++)for(const p of [c,b,a]){
    const s=await state(p);if(s.verified&&s.state==="active")active.add(p);
  }
  assert.equal(active.size,3);
  for(const p of members){await state(p);await act(p,"approveCutover",{expectedHead:head,acknowledged:true});}
  for(const p of members)assert.equal((await state(p)).closed,true);
  assert.equal((await state(a)).media,false);
  for(const p of [a,b])assert.equal((await api(p,"production-media-preference",{decision:"approve"})).enabled,true);
  assert.equal((await state(a)).media,false,"one absent file grant cannot be treated as consent");
  await api(c,"production-media-preference",{decision:"approve"});
  assert.equal((await state(a)).media,true);
  await c.context.setOffline(true);await c.page.close();assert.equal(c.context.pages().length,0);
  await act(a,"sendAttachment",{expectedHead:head});
  assert.equal(c.context.pages().length,0);
  const metaRow=await db.nativeMlsMediaObject.findFirstOrThrow({where:{conversationId:room,state:"attached"}});
  const slots=await db.$queryRaw`SELECT ciphertext FROM native_mls_production_file_slot_v1 WHERE id=${metaRow.id}`;
  assert.equal(slots.length,1);const stored=Buffer.from(slots[0].ciphertext);
  assert.deepEqual(uploads,[createHash("sha256").update(stored).digest("base64url")]);
  assert.ok(canaries.every(s=>!stored.includes(Buffer.from(s))&&!JSON.stringify(metaRow).includes(s)));
  await c.context.setOffline(false);await connect(c);
  const got=await state(c);const item=got.messages.find(m=>m.attachment?.name===file.name);
  assert.ok(item);assert.deepEqual((await act(c,"downloadAttachment",{expectedHead:head,seq:item.seq})).download,{name:file.name,body:file.body,type:"application/octet-stream"});
  await api(b,"production-media-preference",{decision:"withdraw"});assert.equal((await state(a)).media,false);
  await assert.rejects(act(c,"downloadAttachment",{expectedHead:head,seq:item.seq}));
  // Prove removal independently of withdrawal: restore grants, establish a
  // working read by the still-current member, then remove just that member.
  await api(b,"production-media-preference",{decision:"approve"});
  assert.equal((await state(c)).media,true);
  assert.equal((await act(c,"downloadAttachment",{expectedHead:head,seq:item.seq})).download.body,file.body);
  // A changed roster invalidates its previous permission and current MLS
  // generation. Readiness/ciphertext from the removed member is not reused.
  await db.conversationParticipant.update({where:{conversationId_userId:{conversationId:room,userId:c.userId}},data:{status:"left"}});
  assert.equal((await api(a,"production-group-admission",{conversationId:room})).ownApproved,false);
  await assert.rejects(act(c,"downloadAttachment",{expectedHead:head,seq:item.seq}));
  assert.equal(await db.message.count({where:{conversationId:room}}),0);assert.deepEqual(alerts,[]);
  for(const path of ["production-group-consent","production-media-preference","conversation-v3/execute","media-v3/upload","media-v3/read"])assert.ok(apiCounts.get(base+path)>0,path);
  console.log("PASS production-mode group and files: 3 owners, canonical production app modules and HTTP handlers, explicit grants, unanimous signed close, offline recipient byte-exact download, persisted ciphertext only, withdrawal and roster-change denial. Synthetic session/rate-limit, no hosted request.");
}finally{
  await db.$executeRaw`UPDATE native_mls_private_sending_policy SET enabled=false WHERE id='private-sending-v1'`.catch(()=>{});

  await browser?.close();await Promise.all(apps.map(app=>app.close()));await db.$disconnect();await rm(tmp,{force:true,recursive:true});
}
