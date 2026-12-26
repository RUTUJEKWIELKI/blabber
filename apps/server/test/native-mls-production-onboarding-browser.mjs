// The shipped SPA, real private-message handlers and PostgreSQL on synthetic
// accounts. Only the authenticated session and rate-limit adapters are doubles.
// No production traffic, real accounts, tokens, clipboard or peers are used.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import Fastify from "fastify";
import { appRouter } from "@blabber/api/routers/index";
import { createPrismaClient } from "@blabber/db";
import { registerNativeMlsDevicePilot } from "../src/native-mls-device.ts";
import { registerNativeMlsProductionLifecycle } from "../src/native-mls-production-lifecycle.ts";
import { registerNativeMlsProductionGroupLifecycle } from "../src/native-mls-production-group-lifecycle.ts";
import { registerNativeMlsProductionMedia } from "../src/native-mls-media.ts";
import { createProductionNativeMediaStore } from "../src/native-mls-production-files.ts";

const target=new URL(process.env.DATABASE_URL);
assert.equal(process.env.RUN_NATIVE_MLS_PRODUCTION_ONBOARDING_BROWSER,"1");
assert.equal(process.env.CI,"true"); assert.equal(process.env.NODE_ENV,"test");
assert.ok(["localhost","127.0.0.1"].includes(target.hostname));assert.equal(target.pathname,"/blabber_test");assert.equal(target.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const root=fileURLToPath(new URL("../../../",import.meta.url));
const dir=await mkdtemp("/tmp/incommon-required-onboarding-"),dist=join(dir,"dist"),origin="https://www.incommon.rocks";
const devicePath="/secure-messages?native=true&devices=true";
const db=createPrismaClient({DATABASE_URL:target.href}),apps=[],outside=[],errors=[];
const stamp=new Date(),expiry=new Date(Date.now()+3600000);
const actors=["Alice","Ben"].map(name=>{const userId=randomUUID();return {user:{id:userId,name,username:"synthetic_"+name.toLowerCase(),email:userId+"@example.test",emailVerified:true,createdAt:stamp,updatedAt:stamp},session:{id:randomUUID(),userId,token:randomUUID(),createdAt:stamp,updatedAt:stamp,expiresAt:expiry}};});
const [alice,ben]=actors;
const types={".js":"application/javascript",".css":"text/css",".wasm":"application/wasm",".svg":"image/svg+xml",".png":"image/png",".json":"application/json",".woff2":"font/woff2",".webmanifest":"application/manifest+json",".ico":"image/x-icon"};
let browser,page;
let contendForSettings=false, observedContendedDenial=false, observedRecoveredAdmission=false;
let checkExpiredBen=false, persistentDenials=0;
try{
  assert.equal(await db.user.count(),0,"Use a fresh disposable database");assert.equal(await db.conversation.count(),0);
  const csp=JSON.parse(await readFile(join(root,"vercel.json"))).headers.find(h=>h.source==="/(secure-messages/?)").headers.find(h=>h.key==="Content-Security-Policy").value;
  assert.ok(csp.includes("'wasm-unsafe-eval'"));
  const vite=join(root,"apps/web/node_modules/vite/bin/vite.js");
  execFileSync(process.execPath,[vite,"build","--outDir",dist,"--emptyOutDir"],{cwd:join(root,"apps/web"),stdio:"pipe",timeout:180000,env:{
    PATH:process.env.PATH,HOME:dir,CI:"true",NODE_ENV:"production",VERCEL:"1",VERCEL_ENV:"production",VERCEL_TARGET_ENV:"production",
    VERCEL_URL:"synthetic-required-onboarding.vercel.app",VARLOCK_TELEMETRY_DISABLED:"1",RAYON_NUM_THREADS:"2",
    VITE_SERVER_URL:origin,VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT:"true",VITE_E2EE_NATIVE_MLS_PRODUCTION_ORIGIN:origin,
    VITE_E2EE_NATIVE_MLS_DM_PILOT:"true",VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",VITE_E2EE_NATIVE_MLS_GROUP_PILOT:"true",
    VITE_E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT:"true",VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT:"true"
  }});
  await db.user.createMany({data:actors.map(x=>x.user)});await db.session.createMany({data:actors.map(x=>x.session)});
  const room=randomUUID();
  await db.conversation.create({data:{id:room,type:"dm",isPublic:false,createdById:alice.user.id,
    participants:{create:actors.map(x=>({userId:x.user.id,status:"active",role:"member"}))}}});
  await db.$executeRaw`UPDATE native_mls_production_enrollment_policy SET "acceptingNew"=true WHERE id='ordinary-dm-v1'`;
  await db.$executeRaw`UPDATE native_mls_production_group_policy SET "acceptingNew"=true WHERE id='ordinary-group-v1'`;
  await db.$executeRaw`UPDATE native_mls_private_sending_policy SET enabled=true WHERE id='private-sending-v1'`;
  browser=await chromium.launch({headless:true,...(process.env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:process.env.NATIVE_MLS_CHROMIUM_PATH}:{}),
    args:["--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-sandbox","--host-resolver-rules=MAP * ~NOTFOUND"]});
  for(const p of actors){
    const api=Fastify();apps.push(api);
    const opts={db,origin,session:async()=>({userId:p.user.id,sessionId:p.session.id}),redis:{eval:async()=>1},productionDmLifecycle:true,productionGroupLifecycle:true};
    registerNativeMlsDevicePilot(api,opts);registerNativeMlsProductionLifecycle(api,opts);registerNativeMlsProductionGroupLifecycle(api,opts);
    registerNativeMlsProductionMedia(api,{...opts,storage:createProductionNativeMediaStore(db)});await api.ready();p.api=api;
  }
  async function checkLayout(p){assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true,"horizontal overflow");}
  async function snap(p,name){
    if(!process.env.NATIVE_MLS_SCREENSHOT_DIR)return;
    const dest=process.env.NATIVE_MLS_SCREENSHOT_DIR;await mkdir(dest,{recursive:true});
    const section=name.endsWith("account-setup") || name.endsWith("account-onboarding")?p.locator("[data-private-setup]").first():null;
    await (section??p).screenshot({path:join(dest,name+".png"),animations:"disabled",mask:[p.locator("code, input[readonly]")]});
  }
  async function open(who,locale,width){
    const ctx=await browser.newContext({locale,viewport:{width,height:width<500?844:900},colorScheme:width<500?"dark":"light",acceptDownloads:false,serviceWorkers:"block"});
    const identity={current:who};
    await ctx.addInitScript(({locale,theme})=>{localStorage.setItem("vite-ui-theme",theme);localStorage.setItem("incommon:theme-redesign-version","2026-12-light-blue-v1");localStorage.setItem("incommon:language",locale);localStorage.setItem("incommon:beta7-tour",JSON.stringify({dismissed:true,completed:true,step:0}));},{locale,theme:width<500?"dark":"light"});
    await ctx.route("**/*",async route=>{
      const req=route.request(),u=new URL(req.url()),p=identity.current;
      if(u.origin!==origin){outside.push(u.origin);return route.abort();}
      try{
        if(u.pathname==="/api/auth/get-session")return route.fulfill({json:{session:p.session,user:p.user}});
        if(u.pathname==="/api/auth/list-sessions")return route.fulfill({json:[p.session]});
        if(u.pathname==="/api/auth/passkey/list-user-passkeys")return route.fulfill({json:[]});
        if(u.pathname==="/api/auth/multi-session/list-device-sessions")return route.fulfill({json:[{session:p.session,user:p.user}]});
        if(u.pathname.startsWith("/trpc/")){
          const response=await fetchRequestHandler({endpoint:"/trpc",req:new Request(u,{method:req.method(),headers:await req.allHeaders(),...(["GET","HEAD"].includes(req.method())?{}:{body:req.postDataBuffer()})}),
            router:appRouter,createContext:()=>({db,session:{user:p.user,session:p.session}})});
          return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
        }
        if(u.pathname.startsWith("/api/secure-messages/mls/")){
          const h=await req.allHeaders();
          const send=()=>p.api.inject({method:req.method(),url:u.pathname+u.search,headers:{...h,host:u.host},payload:req.postDataBuffer()??undefined});
          // Real concurrent owner lock. Reading account admission may race the
          // file preference or other account reads and return eligible=false
          // (SKIP LOCKED). The client must re-read after release; it cannot
          // interpret a temporary denial as consent or render an enabled CTA.
          const settingsAccountAdmission=u.pathname.endsWith("/production-admission") &&
            page===tab && new URL(tab.url()).pathname==="/settings" &&
            !req.postDataJSON()?.conversationId;
          let r;
          if(contendForSettings && settingsAccountAdmission && p===alice){
            contendForSettings=false;
            let unlock,locked;
            const held=new Promise(resolve=>{locked=resolve;});
            const release=new Promise(resolve=>{unlock=resolve;});
            const lockTask=db.$transaction(async tx=>{
              await tx.$queryRaw`SELECT id FROM public."user" WHERE id=${alice.user.id} FOR NO KEY UPDATE`;
              locked();
              await release;
            },{maxWait:3000,timeout:5000});
            try{
              await Promise.race([held,lockTask.then(()=>{throw Error("owner lock released prematurely");})]);
              r=await send();
              assert.equal(r.statusCode,200);assert.equal(r.json().eligible,false);
              observedContendedDenial=true;
            }finally{unlock();await lockTask;}
          }else{
            r=await send();
            if(settingsAccountAdmission && observedContendedDenial && p===alice && r.statusCode===200 && r.json().eligible===true)
              observedRecoveredAdmission=true;
            if(settingsAccountAdmission && checkExpiredBen && p===ben){
              assert.equal(r.statusCode,200);assert.equal(r.json().eligible,false);
              persistentDenials++;
            }
          }
          return route.fulfill({status:r.statusCode,headers:Object.fromEntries(Object.entries(r.headers).filter(([,v])=>typeof v==="string")),body:r.rawPayload});
        }
        if(u.pathname.startsWith("/api/"))return route.fulfill({status:404,json:{error:"unmounted_fixture_route"}});
        if(req.isNavigationRequest())return route.fulfill({contentType:"text/html",headers:{"cache-control":"no-store",...(u.pathname==="/secure-messages"?{"content-security-policy":csp}:{})},body:await readFile(join(dist,"index.html"))});
        const path=resolve(dist,"."+decodeURIComponent(u.pathname));assert.ok(!relative(dist,path).startsWith(".."));
        return route.fulfill({contentType:types[extname(path)]??"application/octet-stream",body:await readFile(path)});
      }catch(e){if(e.code==="ENOENT")return route.fulfill({status:404,body:"not found"});errors.push(String(e).slice(0,200));return route.abort();}
    });
    const tab=await ctx.newPage();tab.setDefaultTimeout(15000);return {ctx,tab,identity};
  }
  const desktop=await open(alice,"en",1440);page=desktop.tab;
  await page.goto(origin+"/onboarding");
  for(let i=0;i<3;i++)await page.getByRole("button",{name:"Skip this step",exact:true}).click();
  await page.locator('[data-private-setup="onboarding"]').waitFor();await snap(page,"en-new-account-onboarding");
  assert.equal(await db.nativeMlsDevice.count(),0);
  await page.getByRole("button",{name:"Start reading",exact:true}).click();
  await page.waitForURL(u=>u.pathname==="/home");
  await page.locator('[data-private-setup="home"] a[href^="/settings"]').waitFor();
  await page.goto(origin+"/messages/"+room);
  await page.getByText("Sending is locked until this chat is encrypted.",{exact:true}).waitFor();
  assert.equal(await page.locator('textarea[placeholder="Write a message..."],[contenteditable=true][role=textbox]').count(),0);
  await checkLayout(page);
  await page.goto(origin+"/messages");const inbox=page.locator('[data-private-setup="inbox"]');
  await inbox.getByRole("link").waitFor();await checkLayout(page);
  contendForSettings=true;await inbox.getByRole("link").click();
  const settings=page.locator('[data-private-setup="settings"]');
  await settings.getByRole("button",{name:"Enable for private chats"}).waitFor();
  assert.equal(observedContendedDenial,true,"exercise the real database contention denial");
  assert.equal(observedRecoveredAdmission,true,"account admission rechecked after releasing the owner lock");
  assert.equal(await settings.locator("ol > li").count(),3);await checkLayout(page);await snap(page,"en-account-setup");
  assert.equal(await db.nativeMlsDevice.count(),0,"reading setup cannot enroll a device");
  await settings.getByRole("button",{name:"Enable for private chats"}).click();
  await settings.locator('a[href^="/secure-messages"]').first().click();
  await page.locator("button[aria-describedby=secure-browser-prepare-explanation]").click();
  const setup=page.getByRole("button",{name:"Set up my key",exact:true});
  await setup.waitFor();assert.equal(await db.nativeMlsDevice.count(),0);await checkLayout(page);await snap(page,"en-device-setup");
  await setup.click();
  await page.getByText("Browser key checked",{exact:true}).waitFor();await snap(page,"en-device-checked");assert.equal(await db.nativeMlsDevice.count({where:{ownerId:alice.user.id,revokedAt:null}}),1);
  await page.goto(origin+"/messages");await inbox.locator('a[href^="/secure-messages"]').waitFor();await page.goto(origin+"/home");
  await page.locator('aside[data-private-setup="home"] a[href^="/secure-messages"]').waitFor();
  desktop.identity.current=ben;await page.goto(origin+"/messages");await inbox.locator('a[href^="/settings"]').waitFor();
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:ben.user.id,revokedAt:null}}),0);
  const mobile=await open(ben,"pl",320);page=mobile.tab;
  await page.goto(origin+devicePath);
  await page.getByRole("heading",{name:"Twój klucz do wiadomości",exact:true}).waitFor();
  await page.locator('a[href*="settings-account-e2ee"]').last().waitFor();await checkLayout(page);await snap(page,"pl-device-unconfigured");
  await page.goto(origin+"/messages");await page.locator('[data-private-setup="inbox"] a').click();
  const mobSet=page.locator('[data-private-setup="settings"]');await mobSet.locator("ol > li").first().waitFor();
  await mobSet.getByRole("button",{name:"Włącz dla prywatnych rozmów",exact:true}).waitFor();
  assert.ok(await page.locator("html").evaluate(el=>el.classList.contains("dark")));
  await checkLayout(page);await snap(page,"pl-account-setup");
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:ben.user.id}}),0);
  // A genuinely expired database session is not a transient owner lock.
  // Leave our synthetic signed-in adapter's stale session in place to
  // exercise the independent MLS lifetime check. Client retries must
  // exhaust and keep permission/device actions inaccessible.
  checkExpiredBen=true;
  await db.session.update({where:{id:ben.session.id},data:{expiresAt:new Date(Date.now()-1000)}});
  await page.reload();
  await mobSet.getByRole("button",{name:"Spróbuj ponownie",exact:true}).waitFor();
  assert.equal(persistentDenials,4,"permanent denial is retried finitely");
  assert.equal(await mobSet.getByRole("button",{name:"Włącz dla prywatnych rozmów",exact:true}).count(),0);
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:ben.user.id}}),0);
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[]);
  console.log("PASS: built SPA, required inbox → account consent → clean secure document → real browser key → checked account; owner switch and 320px Polish device/settings; real owner lock recovery and persistent expired-session denial. Real PostgreSQL, fixture session/rate-limit, no hosted traffic.");
}catch(e){
  if(page)console.error("Setup state at failure:",(await page.locator("[data-private-setup]").allInnerTexts().catch(()=>[])).join(" ").slice(0,2000));
  if(page)console.error("Page at failure:",page.url().split("?")[0],(await page.locator("body").innerText().catch(()=>"")).slice(0,2800));
  if(errors.length)console.error(errors);throw e;
}finally{await browser?.close();await Promise.all(apps.map(x=>x.close()));await db.$disconnect();await rm(dir,{recursive:true,force:true});}
