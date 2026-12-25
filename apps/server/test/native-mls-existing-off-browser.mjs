// Actual flags-OFF app restart against the SAME disposable migrated database
// used by the native-existing ON phase. No saved cookies, device keys or
// production state is passed to the fresh browser.
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env=process.env;
assert.equal(env.NATIVE_MLS_LOCAL_EXISTING_SMOKE,"1");assert.equal(env.NODE_ENV,"test");assert.equal(env.CI,"true");
for(const name of ["E2EE_NATIVE_MLS_DEVICE_PILOT","E2EE_NATIVE_MLS_DM_PILOT","E2EE_NATIVE_MLS_DM_RESTART_PILOT","E2EE_NATIVE_MLS_GROUP_PILOT","E2EE_NATIVE_MLS_CUTOVER_PILOT","E2EE_NATIVE_MLS_REQUIRED_PILOT","E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT","VITE_E2EE_NATIVE_MLS_DM_PILOT","VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT","VITE_E2EE_NATIVE_MLS_GROUP_PILOT","VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT","VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT","VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT"])assert.equal(env[name],"false",name);
const api=new URL(env.BETTER_AUTH_URL).origin,web=new URL(env.CORS_ORIGIN).origin,dbUrl=new URL(env.DATABASE_URL);
for(const value of [api,web,dbUrl])assert.ok(["localhost","127.0.0.1"].includes(new URL(value).hostname));
assert.equal(dbUrl.pathname,"/blabber_test");assert.equal(dbUrl.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
assert.match(env.NATIVE_MLS_EXISTING_MANIFEST??"",/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/existing\.json$/);
assert.equal(await realpath(env.NATIVE_MLS_EXISTING_MANIFEST),env.NATIVE_MLS_EXISTING_MANIFEST);
const actual=JSON.parse(await readFile(env.NATIVE_MLS_EXISTING_MANIFEST,"utf8"));
assert.match(actual.email,/^existinga-[0-9a-f]{8}@example\.test$/);
const db=createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const browser=await chromium.launch({headless:true,...(env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:["--disable-gpu","--disable-dev-shm-usage","--no-sandbox"]});
const context=await browser.newContext({serviceWorkers:"block",locale:"en-US",viewport:{width:390,height:844},isMobile:true,hasTouch:true});
await context.addInitScript(()=>{localStorage.setItem("incommon:language","en");localStorage.setItem("vite-ui-theme","light");localStorage.setItem("incommon:beta7-tour",JSON.stringify({step:0,dismissed:true,completed:true}));});
const external=[],nativeNetwork=[],leaks=[];
await context.route("**/*",route=>{
  const request=route.request(),url=new URL(request.url());
  if(![web,api].includes(url.origin)){external.push(url.origin);return route.abort();}
  if(url.pathname.startsWith("/api/secure-messages/mls/")||/wireapp|corecrypto/i.test(url.pathname))nativeNetwork.push(url.pathname);
  if(url.origin===api){const body=(request.postDataBuffer()??Buffer.alloc(0)).toString("latin1")+JSON.stringify(request.headers());if(actual.canaries.some(text=>body.includes(text)||request.url().includes(encodeURIComponent(text))))leaks.push(url.pathname);}
  return route.continue();
});
const page=await context.newPage();
const archiveName="Read-only history · Not end-to-end encrypted",heldTitle="Canceled scheduled drafts";
const writeName="Write a message…",transitionTitle="Encryption transition pending",unavailable="Encryption setup is unavailable. Ordinary sending remains locked.";
const field=(scope,name)=>scope.getByRole("textbox",{name,exact:true}),button=(scope,name)=>scope.getByRole("button",{name,exact:true});
async function rawTrpc(method,input,query=false){
  return page.evaluate(async({api,method,input,query})=>{
    const url=new URL(api+"/trpc/"+method);if(query&&input!==undefined)url.searchParams.set("input",JSON.stringify(input));
    const response=await fetch(url,{credentials:"include",cache:"no-store",...(query?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)})});return {status:response.status,body:await response.json()};
  },{api,method,input,query});
}
async function trpc(method,input,query=false){const reply=await rawTrpc(method,input,query);assert.equal(reply.status,200,method);return reply.body.result.data;}
async function closed(method,input){const reply=await rawTrpc(method,input);assert.equal(reply.status,412,method);assert.equal(reply.body.error?.data?.code,"PRECONDITION_FAILED",method);}
async function open(conversationId,heading){
  await page.goto(web+"/messages/"+conversationId);
  await expect(page).toHaveURL(web+"/messages/"+conversationId);await expect(page.getByRole("heading",{name:heading,exact:true})).toBeVisible({timeout:30000});
}
async function assertClosed(conversationId,converted){
  const detail=await trpc("chat.getConversation",{conversationId},true);assert.equal(detail.transport,"native-policy-required");assert.equal(detail.plaintextWritesClosed,true);assert.equal(detail.nativePolicyConverted,converted);
  await expect(page.getByText(unavailable,{exact:true}).first()).toBeVisible({timeout:30000});
  await expect(field(page,writeName)).toHaveCount(0);await expect(page.getByRole("region",{name:"Messages",exact:true})).toHaveCount(0);
  await expect(page.getByRole("region",{name:"Experimental encrypted group",exact:true})).toHaveCount(0);
  await closed("chat.sendMessage",{conversationId,content:"Old writer denied in flags OFF",clientMessageId:"off-retry"});
  await closed("upload.createPresignedUpload",{purpose:"chat",conversationId,contentType:"image/png",size:64});
  return detail;
}
async function archive(texts){
  const disclosure=page.locator("summary").filter({hasText:archiveName});await expect(disclosure).toHaveCount(1);await disclosure.click();
  const region=page.getByRole("region",{name:archiveName,exact:true});for(const text of texts)await expect(region.getByText(text,{exact:true})).toBeVisible({timeout:30000});
  await expect(field(region,writeName)).toHaveCount(0);await expect(button(region,"Send")).toHaveCount(0);
  for(const text of [actual.futureDraft,actual.dueDraft,...actual.canaries])await expect(region.getByText(text,{exact:true})).toHaveCount(0);
  await disclosure.click();
}
try{
  await page.goto(web+"/login");await page.getByLabel("Email",{exact:true}).fill(actual.email);await page.getByLabel("Password",{exact:true}).fill("Disposable-native-browser-test1234");await button(page,"Sign In").click();await expect(page).toHaveURL(/\/home/,{timeout:30000});
  const current=await page.evaluate(async api=>(await fetch(api+"/api/auth/get-session",{credentials:"include",cache:"no-store"})).json(),api);assert.equal(current.user.id,actual.ownerId);
  const before=await db.nativeMlsExistingPolicy.findUniqueOrThrow({where:{id:"private-human-v1"}});assert.equal(before.state,"frozen");assert.equal(before.frozenAt.toISOString(),actual.frozenAt);
  for(const [id,title,texts] of [[actual.dm,actual.peerBName,[actual.oldText,actual.oldReply,actual.oldPoll]],[actual.group,actual.groupName,[actual.oldGroup]]]){
    await open(id,title);const info=await assertClosed(id,true);assert.equal(info.legacyArchiveVisible,true);await archive(texts);
  }
  await open(actual.dm,actual.peerBName);
  const held=page.locator("summary").filter({hasText:heldTitle});await expect(held).toHaveCount(1);await held.click();
  await expect(page.getByText(actual.futureDraft,{exact:true})).toBeVisible();await expect(page.getByText(actual.dueDraft,{exact:true})).toBeVisible();await expect(page.getByText("Canceled draft — not sent",{exact:true})).toHaveCount(2);
  // The unconverted frozen row remains unavailable even after a real restart
  // and a different browser (no saved local high-water marker).
  await open(actual.partial,actual.peerCName);const pending=await assertClosed(actual.partial,false);assert.equal(pending.legacyArchiveVisible,false);
  await expect(page.locator('[data-native-required-thread="true"]').getByText(transitionTitle,{exact:true})).toBeVisible();await expect(page.getByText(archiveName,{exact:true})).toHaveCount(0);
  assert.deepEqual((await trpc("chat.messages",{conversationId:actual.partial},true)).items,[]);
  assert.equal(await db.nativeMlsExistingRequired.count({where:{conversationId:actual.partial}}),0);
  // Explicit local trusted SQL conversion of the final partial row, never a
  // browser/user mutation, then checked policy completion even with gates OFF.
  const result=await db.$queryRaw`SELECT incommon_convert_native_existing_required(${actual.partial}) AS result`;assert.equal(result[0].result,"converted");
  await page.reload();const afterPartial=await assertClosed(actual.partial,true);assert.equal(afterPartial.legacyArchiveVisible,true);await archive([actual.oldPartial]);
  assert.equal(await db.$executeRaw`UPDATE native_mls_existing_policy SET state='complete' WHERE id='private-human-v1'`,1);
  const complete=await db.nativeMlsExistingPolicy.findUniqueOrThrow({where:{id:"private-human-v1"}});assert.equal(complete.state,"complete");assert.ok(complete.completedAt instanceof Date);assert.equal(complete.frozenAt.toISOString(),actual.frozenAt);
  // Excluded public channel remains genuinely writable after both operator
  // transitions and the native app gates disappearing.
  await open(actual.channel,actual.channelName);const excluded=await trpc("chat.getConversation",{conversationId:actual.channel},true);assert.equal(excluded.transport,"legacy");assert.equal(excluded.plaintextWritesClosed,false);
  const text="Excluded ordinary channel still writable after flags OFF";
  await field(page,writeName).fill(text);await button(page,"Send").click();await expect(page.getByRole("region",{name:"Messages",exact:true}).getByText(text,{exact:true})).toBeVisible({timeout:30000});
  await expect.poll(()=>db.message.count({where:{conversationId:actual.channel,content:text}}),{timeout:30000}).toBe(1);
  assert.equal(await db.nativeMlsExistingRequired.count({where:{conversationId:actual.channel}}),0);
  await closed("chat.createGroup",{name:"No plaintext creation while native flags disabled"});
  assert.equal(await db.nativeMlsExistingRequired.count(),3);assert.equal(await db.nativeMlsCutover.count(),0);assert.equal(await db.nativeMlsRequired.count(),0);
  assert.deepEqual(nativeNetwork,[],"flags-OFF canonical pages never request native endpoints or Wire executable modules");assert.deepEqual(external,[]);assert.deepEqual(leaks,[]);
  const errors=await db.errorLog.findMany({select:{message:true,stack:true,path:true}});assert.ok(!actual.canaries.some(text=>JSON.stringify(errors).includes(text)));
  assert.match(env.NATIVE_MLS_LOCAL_API_LOG_FILE??"",/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/api-off\.log$/);assert.equal(await realpath(env.NATIVE_MLS_LOCAL_API_LOG_FILE),env.NATIVE_MLS_LOCAL_API_LOG_FILE);
  const logs=await readFile(env.NATIVE_MLS_LOCAL_API_LOG_FILE);assert.ok(!actual.canaries.some(text=>logs.includes(Buffer.from(text))));
  console.log("Native existing actual flags-OFF browser phase passed: fresh session, unchanged converted/partial durable closure, read-only authorized legacy archive and sender-only held drafts, final trusted operator completion, zero native network/plaintext or excluded-channel regression.");
} finally{await browser.close();await db.$disconnect();}
