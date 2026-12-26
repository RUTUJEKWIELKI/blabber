// Disposable browser proof of an optional read-only age archive, not MLS key restoration.
// Uses independent browser contexts, actual account cookies, Fastify and PostgreSQL.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
assert.equal(env.CI,"true");
assert.equal(env.NODE_ENV,"test");
assert.equal(env.E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT,"true");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, database = new URL(env.DATABASE_URL);
for (const value of [api,web,database]) assert.ok(["localhost","127.0.0.1"].includes(new URL(value).hostname));
assert.equal(database.pathname,"/blabber_test"); assert.equal(database.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const browser = await chromium.launch({headless:true,...(env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:["--disable-gpu","--disable-dev-shm-usage","--no-sandbox"]});
const suffix = randomBytes(4).toString("hex");
const email = "archive-"+suffix+"@example.test", password = "Disposable-history-archive-test1234";
const canary = "Synthetic verified history snapshot "+suffix;
const unexpected = [], posts = [], contexts = [];
let key;
async function context() {
  const c = await browser.newContext({serviceWorkers:"block"}); contexts.push(c);
  await c.route("**/*",route=>{
    const url = new URL(route.request().url());
    if (![web,api].includes(url.origin)) { unexpected.push(url.origin); return route.abort(); }
    if (url.origin===api && url.pathname.startsWith("/api/secure-messages/mls/history-archive/") && route.request().method()==="POST")
      posts.push({path:url.pathname,body:route.request().postData()??""});
    return route.continue();
  });
  const page = await c.newPage();
  await page.goto(web+"/native-mls-browser-acceptance.local.html");
  assert.equal(await page.evaluate(()=>location.origin),web);
  return page;
}
async function auth(page,signup,label="Archive fixture") {
  return page.evaluate(async ({api,signup,label,email,password,suffix})=>{
    const path=signup?"/api/auth/sign-up/email":"/api/auth/sign-in/email";
    const payload=signup?{name:label,email,username:"archive_"+suffix,password}:{email,password};
    const r=await fetch(api+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    const data=await r.json();if(!r.ok||!data.user?.id)throw Error("Local authentication failed "+r.status);
    return data.user.id;
  },{api,signup,label,email,password,suffix});
}
async function request(page,action,body) {
  return page.evaluate(async ({api,action,body})=>{
    const r=await fetch(api+"/api/secure-messages/mls/history-archive/"+action,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  },{api,action,body});
}
let ownerId;
try {
  const first = await context(); ownerId = await auth(first,true);
  const exported=await first.evaluate(async ({ownerId,canary})=>{
    const {createNativeHistoryArchive}=await import("/src/lib/e2ee/native-history-archive.ts");
    const result=await createNativeHistoryArchive(ownerId,[{conversationId:"synthetic-archive-thread",generation:2,groupId:"icmls_"+"a".repeat(32),rosterHash:"A".repeat(43),messages:[{seq:2,deviceId:"b".repeat(16),text:canary}]}]);
    const ciphertext=Array.from(result.ciphertext);
    const base64=btoa(String.fromCharCode(...ciphertext)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
    return {key:result.recoveryKey,ciphertext:base64};
  },{ownerId,canary});
  key=exported.key;
  const firstReceipt=randomBytes(16); firstReceipt[6]=(firstReceipt[6]&15)|64;firstReceipt[8]=(firstReceipt[8]&63)|128;
  const receipt=firstReceipt.toString("hex").replace(/^(........)(....)(....)(....)(............)$/,"$1-$2-$3-$4-$5");
  const save=await request(first,"save",{expectedOwnerId:ownerId,expectedRevision:0,receipt,ciphertext:exported.ciphertext});
  assert.equal(save.status,200);assert.equal(save.body.revision,1);
  const row=await db.nativeMlsHistoryArchive.findUnique({where:{ownerId}});
  assert.equal(Buffer.from(row.ciphertext).toString("base64url"),exported.ciphertext);
  assert.equal(Buffer.from(row.ciphertext).includes(Buffer.from(canary)),false);
  assert.equal(Buffer.from(row.ciphertext).includes(Buffer.from(key)),false);
  const replacement=await context();assert.equal(await auth(replacement,false),ownerId);
  const download=await request(replacement,"read",{expectedOwnerId:ownerId});
  assert.equal(download.status,200);assert.equal(download.body.ciphertext,exported.ciphertext);
  const restored=await replacement.evaluate(async ({ownerId,key,ciphertext})=>{
    const {openNativeHistoryArchive,createNativeHistoryArchive}=await import("/src/lib/e2ee/native-history-archive.ts");
    const bytes=Uint8Array.from(atob(ciphertext.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(ciphertext.length/4)*4,"=")),c=>c.charCodeAt(0));
    let wrongRejected=false;
    try{const wrong=await createNativeHistoryArchive(ownerId,[{conversationId:"wrong-key-fixture",generation:1,groupId:"icmls_"+"c".repeat(32),rosterHash:"A".repeat(43),messages:[{seq:2,deviceId:"d".repeat(16),text:"wrong key fixture"}]}]);await openNativeHistoryArchive(ownerId,wrong.recoveryKey,bytes);}catch{wrongRejected=true;}
    const snapshot=await openNativeHistoryArchive(ownerId,key,bytes);
    return {wrongRejected,snapshot};
  },{ownerId,key,ciphertext:download.body.ciphertext});
  assert.equal(restored.wrongRejected,true);assert.equal(restored.snapshot.threads[0].messages[0].text,canary);
  assert.equal(restored.snapshot.ownerId,ownerId);
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId}}),0,"archive restoration does not enroll a new MLS device or restore keys");
  assert.equal(unexpected.length,0);
  assert.equal(posts.some(x=>x.body.includes(canary)||x.body.includes(key)),false);
  console.log("Native read-only age history archive passed: actual browser encryption, ciphertext-only upload, fresh account session restores by separate pasted key, wrong key denied, no MLS device restoration or external requests.");
} finally {
  for (const c of contexts) await c.close();
  await browser.close();
  if (ownerId) await db.user.delete({where:{id:ownerId}});
  await db.$disconnect();
}
