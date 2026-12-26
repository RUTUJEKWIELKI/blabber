// Actual mounted native device management and read-only archive restore.
// Local disposable identities only; no real user keys or messages.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env=process.env;
for(const key of ["CI","E2EE_NATIVE_MLS_DEVICE_PILOT","E2EE_NATIVE_MLS_DM_PILOT","E2EE_NATIVE_MLS_DM_RESTART_PILOT","E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT","VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT"]) assert.equal(env[key],"true");
assert.equal(env.NODE_ENV,"test");
const api=new URL(env.BETTER_AUTH_URL).origin,web=new URL(env.CORS_ORIGIN).origin,dbUrl=new URL(env.DATABASE_URL);
for(const value of [api,web,dbUrl])assert.ok(["localhost","127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN,web);assert.equal(dbUrl.pathname,"/blabber_test");assert.equal(dbUrl.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const db=createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const browser=await chromium.launch({headless:true,...(env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:["--disable-gpu","--disable-dev-shm-usage","--no-sandbox"]});
const contexts=[],unexpected=[],posts=[];
const suffix=randomBytes(4).toString("hex"),email="device-archive-ui-"+suffix+"@example.test", password="Disposable-device-archive-ui1234", canary="Synthetic read-only archive text "+suffix;
const button=(page,name)=>page.getByRole("button",{name,exact:true});
const fingerprint=(page)=>page.getByLabel("Your device fingerprint",{exact:true});
let ownerId,key;
async function makeContext(mobile=false){
  const context=await browser.newContext({serviceWorkers:"block",locale:"en-US",viewport:mobile?{width:390,height:844}:{width:1280,height:900},...(mobile?{isMobile:true,hasTouch:true}:{})});contexts.push(context);
  await context.addInitScript(()=>{localStorage.setItem("incommon:language","en");localStorage.setItem("vite-ui-theme","light");localStorage.setItem("incommon:beta7-tour",JSON.stringify({step:0,dismissed:true,completed:true}));});
  await context.route("**/*",route=>{const url=new URL(route.request().url());if(![web,api].includes(url.origin)){unexpected.push(url.origin);return route.abort();}if(url.origin===api&&route.request().method()==="POST"&&url.pathname.startsWith("/api/secure-messages/mls/"))posts.push({path:url.pathname,body:route.request().postData()??""});return route.continue();});
  return context.newPage();
}
async function goDevices(page,settings=false){
  if(settings){await page.goto(web+"/settings?section=account");const link=page.getByRole("link",{name:"Encrypted test devices",exact:true});await expect(link).toBeVisible({timeout:30000});await link.click();}
  else await page.goto(web+"/secure-messages?native=true&devices=true");
  await expect(page.getByRole("heading",{name:"Encrypted test devices",exact:true}).first()).toBeVisible({timeout:30000});
  await expect(button(page,"Show my devices")).toBeEnabled({timeout:30000});
}
const activeDevices=()=>db.nativeMlsDevice.findMany({where:{ownerId,revokedAt:null},select:{id:true}});
try{
  const first=await makeContext();
  await first.goto(web+"/register");
  await first.getByLabel("Name",{exact:true}).fill("Device archive UI fixture");
  await first.getByLabel("Username",{exact:true}).fill("deviceui_"+suffix);
  await first.getByLabel("Email",{exact:true}).fill(email);
  await first.getByLabel("Password",{exact:true}).fill(password);
  await first.getByLabel("Confirm password").fill(password);
  await button(first,"Sign Up").click();
  await expect(button(first,"Skip for now")).toBeVisible({timeout:30000});await button(first,"Skip for now").click();await expect(first).toHaveURL(/\/home/,{timeout:20000});
  ownerId=await first.evaluate(async api=>{const response=await fetch(api+"/api/auth/get-session",{credentials:"include",cache:"no-store"});const data=await response.json();return data.user.id;},api);
  await goDevices(first,true);
  assert.equal((await activeDevices()).length,0,"opening settings does not automatically enroll");
  await button(first,"Set up this device").click();await expect(fingerprint(first)).toBeVisible({timeout:30000});
  const oldFingerprint=await fingerprint(first).inputValue();assert.match(oldFingerprint,/^[A-Za-z0-9_-]{43}$/);
  const [old]=await activeDevices();assert.ok(old);
  await button(first,"Show my devices").click();await expect(button(first,"Revoke device")).toBeVisible({timeout:30000});
  await expect(button(first,"Forget local keys")).toHaveCount(0);
  // Even calling the actual reset service explicitly may not delete a live local device.
  const rejected=await first.evaluate(async({ownerId,id})=>{const {forgetNativeBrowserDevice}=await import("/src/lib/e2ee/native-device-management.ts");try{await forgetNativeBrowserDevice(ownerId,id);return false;}catch{return true;}},{ownerId,id:old.id});
  assert.equal(rejected,true);assert.equal((await activeDevices())[0].id,old.id);
  await button(first,"Revoke device").click();await expect(first.getByText(/Revoking closes this device/)).toBeVisible();assert.equal((await activeDevices()).length,1);
  await button(first,"Revoke device").click();await expect(button(first,"Forget local keys")).toBeVisible({timeout:30000});
  assert.equal((await activeDevices()).length,0);
  await button(first,"Forget local keys").click();await expect(first.getByText(/Old encrypted history will be unavailable here/)).toBeVisible();
  await button(first,"Forget local keys").click();await expect(button(first,"Set up this device")).toBeVisible({timeout:30000});
  assert.equal((await activeDevices()).length,0,"forgetting retired local keys does not automatically enroll");
  await button(first,"Set up this device").click();await expect(fingerprint(first)).toBeVisible({timeout:30000});
  const [replacement]=await activeDevices();assert.ok(replacement);assert.notEqual(replacement.id,old.id);assert.notEqual(await fingerprint(first).inputValue(),oldFingerprint);
  assert.ok((await db.nativeMlsDevice.findUnique({where:{id:old.id}})).revokedAt);
  console.log("Mounted settings: explicit enroll, active reset denied, explicit revoke, forget only retired local keys, no automatic setup, distinct replacement device.");
  // The actual age snapshot is deliberately synthetic. This separate read-only
  // archive fixture does not pretend to restore the replacement MLS leaf.
  const exported=await first.evaluate(async({ownerId,canary})=>{
    const {createNativeHistoryArchive}=await import("/src/lib/e2ee/native-history-archive.ts");
    const {encodeArchiveBytes}=await import("/src/lib/e2ee/native-history-archive-api.ts");
    const result=await createNativeHistoryArchive(ownerId,[{conversationId:"synthetic-ui-archive",generation:1,groupId:"icmls_"+"a".repeat(32),rosterHash:"A".repeat(43),messages:[{seq:2,deviceId:"b".repeat(16),text:canary}]}]);
    return {key:result.recoveryKey,ciphertext:encodeArchiveBytes(result.ciphertext)};
  },{ownerId,canary});key=exported.key;
  const receipt=randomUUID();
  const saved=await first.evaluate(async({api,ownerId,receipt,ciphertext})=>{const response=await fetch(api+"/api/secure-messages/mls/history-archive/save",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedOwnerId:ownerId,expectedRevision:0,receipt,ciphertext})});return response.status;},{api,ownerId,receipt,ciphertext:exported.ciphertext});assert.equal(saved,200);
  const second=await makeContext(true);await second.goto(web+"/native-mls-browser-acceptance.local.html");
  const signedIn=await second.evaluate(async({api,email,password})=>{const response=await fetch(api+"/api/auth/sign-in/email",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password})});const data=await response.json();return data.user?.id;},{api,email,password});assert.equal(signedIn,ownerId);
  await goDevices(second);
  await button(second,"Encrypted history archive").click();await button(second,"Load saved archive").click();
  const input=second.getByLabel("Paste recovery key",{exact:true});await expect(input).toBeVisible({timeout:30000});
  await input.fill("wrong-key-fixture");await button(second,"Restore").click();await expect(second.getByRole("alert")).toBeVisible({timeout:30000});await expect(second.getByText(canary,{exact:true})).toHaveCount(0);
  await input.fill(key);await button(second,"Restore").click();await expect(second.getByText(canary,{exact:true})).toBeVisible({timeout:30000});await expect(second.getByRole("heading",{name:"Restored history (read-only)",exact:true})).toBeVisible();
  await expect(button(second,"Send")).toHaveCount(0);assert.equal((await activeDevices()).length,1,"read-only restore in another browser did not enroll or import the MLS device");
  const stored=await db.nativeMlsHistoryArchive.findUnique({where:{ownerId}});assert.ok(stored?.ciphertext);assert.equal(Buffer.from(stored.ciphertext).toString("base64url"),exported.ciphertext);assert.equal(posts.some(post=>post.body.includes(canary)||post.body.includes(key)),false);assert.equal(unexpected.length,0);
  console.log("Mounted mobile archive: real age ciphertext saved, wrong key denied, pasted separate key restores read-only text, no active MLS key restoration, no plaintext/key in API or external requests.");
} finally {for(const context of contexts)await context.close();await browser.close();if(ownerId)await db.user.delete({where:{id:ownerId}});await db.$disconnect();}
