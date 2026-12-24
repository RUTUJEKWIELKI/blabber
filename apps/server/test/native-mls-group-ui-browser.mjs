// Mounted V3 native MLS private group acceptance with three disposable accounts.
// Requires a fresh migrated localhost-only API and Vite frontend. This
// exercises the actual client state machine, not a mock cryptographic engine.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
assert.equal(env.CI,"true");
assert.equal(env.NODE_ENV,"test");
assert.equal(env.E2EE_NATIVE_MLS_DEVICE_PILOT,"true");
assert.equal(env.E2EE_NATIVE_MLS_DM_PILOT,"true");
assert.equal(env.E2EE_NATIVE_MLS_DM_RESTART_PILOT,"true");
assert.equal(env.E2EE_NATIVE_MLS_GROUP_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT,"true");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, dbUrl = new URL(env.DATABASE_URL);
for(const value of [api,web,dbUrl]) assert.ok(["localhost","127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN,web);
assert.equal(dbUrl.pathname,"/blabber_test");
assert.equal(dbUrl.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const browser = await chromium.launch({headless:true,...(env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:["--disable-gpu","--disable-dev-shm-usage","--no-sandbox"]});
const suffix=randomBytes(4).toString("hex");
const firstText="Native MLS first synthetic message "+suffix, secondText="Native MLS encrypted reply "+suffix;
const successorText="Native MLS successor message "+suffix, successorReply="Native MLS successor reply "+suffix;
const removedAttempt="Removed member must never send this "+suffix;
const canaries=[firstText,secondText,successorText,successorReply,removedAttempt];
const unexpected=[];
const requests=[];
const statuses=[];
const oldText="Legacy ordinary message "+suffix;
async function makeAccount(label,mobile=false) {
  const context=await browser.newContext({serviceWorkers:"block",locale:"en-US",viewport:mobile?{width:390,height:844}:{width:1280,height:900},...(mobile?{isMobile:true,hasTouch:true}:{})});
  await context.addInitScript(()=>{localStorage.setItem("incommon:language","en");localStorage.setItem("vite-ui-theme","light");localStorage.setItem("incommon:beta7-tour",JSON.stringify({step:0,dismissed:true,completed:true}));});
  const deviceRequests=[];
  await context.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(![web,api].includes(url.origin)){unexpected.push(url.origin);return route.abort();}
    if(url.origin===api&&route.request().method()==="POST"){
      const body=route.request().postData()??"";
      requests.push({path:url.pathname,containsCanary:canaries.some(text=>body.includes(text))});
      if(url.pathname.startsWith("/api/secure-messages/mls/device/"))deviceRequests.push(Date.now());
    }
    return route.continue();
  });
  const page=await context.newPage();
  page.on("pageerror",error=>console.log("browser application error",String(error.message).slice(0,200)));
  page.on("response",response=>{
    const url=new URL(response.url());if(url.origin!==api||!url.pathname.startsWith("/api/secure-messages/mls/"))return;
    if(response.status()>=400)statuses.push({path:url.pathname,status:response.status()});
  });
  const password="Disposable-native-browser-test1234";
  await page.goto(web+"/register");
  await page.getByLabel("Name",{exact:true}).fill("Native "+label);
  await page.getByLabel("Username",{exact:true}).fill(label+"_"+suffix);
  await page.getByLabel("Email",{exact:true}).fill(label+"-"+suffix+"@example.test");
  await page.getByLabel("Password",{exact:true}).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button",{name:"Sign Up",exact:true}).click();
  await expect(page.getByRole("button",{name:"Skip for now",exact:true})).toBeVisible({timeout:30000});
  await page.getByRole("button",{name:"Skip for now",exact:true}).click();
  await expect(page).toHaveURL(/\/home/,{timeout:20000});
  const skip=page.getByRole("button",{name:"Skip the tour"});if(await skip.isVisible())await skip.click();
  const account=await page.evaluate(async api=>{
    const response=await fetch(api+"/api/auth/get-session",{credentials:"include",cache:"no-store"});
    const body=await response.json();if(!body.user?.id)throw Error("No active local account");return {ownerId:body.user.id};
  },api);
  return {...account,page,context,deviceRequests};
}
async function trpc(account,method,input){
  return account.page.evaluate(async ({api,method,input})=>{
    const response=await fetch(api+"/trpc/"+method,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
    const data=await response.json();if(!response.ok||data.result?.data===undefined)throw Error("Local "+method+" failed: "+response.status);return data.result.data;
  },{api,method,input});
}
const title="Experimental encrypted group";
const refreshName="Check device and refresh";
const setupName="Set up this device";
const fingerprintName="Your device fingerprint";
const peerFingerprintName="Enter each selected device's fingerprint from an independent channel, including your own other devices.";
const writeName="Write a message…";
const button=(page,name)=>page.getByRole("button",{name,exact:true});
const field=(page,name)=>page.getByRole("textbox",{name,exact:true});
async function pace(account){
  const recent=account.deviceRequests.filter(t=>t>Date.now()-60_000);
  if(recent.length>=26){console.log("Waiting for the local device proof rate budget to refill.");await delay(Math.max(0,recent[0]+61_000-Date.now()));}
}
async function refresh(account){
  await pace(account);
  const buttonRef=button(account.page,refreshName);
  await expect(buttonRef).toBeEnabled({timeout:30000});
  await buttonRef.click();
  await expect(buttonRef).toBeEnabled({timeout:30000});
  await expect(account.page.getByRole("alert")).toHaveCount(0);
}
async function approve(account,name,devices){
  await pace(account);
  for(const other of devices.filter(peer=>peer.deviceId!==account.deviceId)){
    await field(account.page,peerFingerprintName+": "+other.deviceId).fill(other.fingerprint);
  }
  await expect(button(account.page,name)).toBeEnabled();await button(account.page,name).click();
  await expect(button(account.page,refreshName)).toBeEnabled({timeout:30000});
  await expect(account.page.getByRole("alert")).toHaveCount(0);
}
async function waitReady(accounts){
  for(let i=0;i<8;i++){
    for(const account of [...accounts].reverse())if(!await field(account.page,writeName).isVisible())await refresh(account);
    if((await Promise.all(accounts.map(account=>field(account.page,writeName).isVisible()))).every(Boolean))break;
  }
  for(const account of accounts)await expect(field(account.page,writeName)).toBeVisible({timeout:30000});
}
async function selectRoster(account,devices){
  for(const other of devices.filter(peer=>peer.deviceId!==account.deviceId))await account.page.getByRole("checkbox",{name:other.deviceId,exact:true}).check();
}
async function send(account,text){await pace(account);if(!await field(account.page,writeName).isVisible())console.log("Composer unavailable after pacing: "+JSON.stringify({heading:await account.page.getByRole("heading",{name:title,exact:true}).isVisible(),setup:await button(account.page,setupName).isVisible(),refresh:await button(account.page,refreshName).isVisible(),alerts:await account.page.getByRole("alert").allTextContents(),states:await account.page.getByRole("status").allTextContents()}));await field(account.page,writeName).fill(text);await button(account.page,"Send").click();await expect(account.page.getByText(text,{exact:true})).toBeVisible({timeout:30000});}

try {
  const a=await makeAccount("groupuia"),b=await makeAccount("groupuib",true),c=await makeAccount("groupuic");
  const accounts=[a,b,c];
  const {conversationId}=await trpc(a,"chat.createGroup",{name:"Disposable mounted MLS group"});
  const {token}=await trpc(a,"chat.createInvite",{conversationId});
  for(const account of [b,c])assert.equal((await trpc(account,"chat.joinByInvite",{token})).conversationId,conversationId);
  for(const account of accounts){
    await account.page.goto(web+"/messages/"+conversationId);
    await expect(account.page.getByRole("link",{name:title,exact:true})).toBeVisible({timeout:30000});
    await expect(account.page.getByText(/Ordinary messages are unchanged. Old history is not copied/)).toBeVisible();
  }
  await field(a.page,writeName).fill(oldText);await button(a.page,"Send").click();
  for(const account of accounts)await expect(account.page.getByRole("region",{name:"Messages",exact:true}).getByText(oldText,{exact:true})).toBeVisible({timeout:30000});
  for(const account of accounts){
    await account.page.getByRole("link",{name:title,exact:true}).click();
    await expect(account.page.getByRole("heading",{name:title,exact:true})).toBeVisible({timeout:30000});
    await expect(account.page.getByText(/Only new text in this separate test group/)).toBeVisible();
    await expect(account.page.getByText(oldText,{exact:true})).toHaveCount(0);
    await expect(field(account.page,writeName)).toHaveCount(0);
    await button(account.page,setupName).click();
    await expect(field(account.page,fingerprintName)).toBeVisible({timeout:30000});
    await expect(button(account.page,refreshName)).toBeEnabled();
    account.fingerprint=await field(account.page,fingerprintName).inputValue();assert.match(account.fingerprint,/^[A-Za-z0-9_-]{43}$/);
    const [device]=await db.nativeMlsDevice.findMany({where:{ownerId:account.ownerId,revokedAt:null},select:{id:true}});assert.ok(device);account.deviceId=device.id;
  }
  assert.equal(new Set(accounts.map(account=>account.fingerprint)).size,3);
  await refresh(a);
  const requestName="Request an encrypted test conversation",agreeName="Agree to this encrypted test conversation",restartName="Start a new encrypted test conversation";
  await expect(button(a.page,requestName)).toBeDisabled();
  await a.page.getByRole("checkbox",{name:b.deviceId,exact:true}).check();
  await field(a.page,peerFingerprintName+": "+b.deviceId).fill(b.fingerprint);
  await expect(button(a.page,requestName)).toBeDisabled(); // another member is still omitted
  await a.page.getByRole("checkbox",{name:c.deviceId,exact:true}).check();
  await expect(button(a.page,requestName)).toBeDisabled(); // independent code required
  await approve(a,requestName,accounts);
  for(const account of [b,c]){await refresh(account);await approve(account,agreeName,accounts);await expect(field(account.page,writeName)).toHaveCount(0);}
  await expect(field(a.page,writeName)).toHaveCount(0);
  await approve(a,agreeName,accounts);await waitReady(accounts);
  await send(a,firstText);for(const account of [b,c]){await refresh(account);await expect(account.page.getByText(firstText,{exact:true})).toBeVisible();}
  await send(c,secondText);for(const account of [a,b]){await refresh(account);await expect(account.page.getByText(secondText,{exact:true})).toBeVisible();}
  console.log("Mounted V3 group: actual navigation, roster and independent fingerprint requirements, fresh consent, and real encrypted text on three UI clients.");
  assert.equal((await trpc(a,"chat.removeMember",{conversationId,userId:c.ownerId})).removed,true);
  await pace(c);await field(c.page,writeName).fill(removedAttempt);await button(c.page,"Send").click();await expect(c.page.getByRole("alert")).toBeVisible({timeout:30000});await expect(c.page.getByText(removedAttempt,{exact:true})).toHaveCount(0);
  const survivors=[a,b];for(const account of survivors){await refresh(account);await expect(field(account.page,writeName)).toHaveCount(0);await expect(account.page.getByText(firstText,{exact:true})).toHaveCount(0);await expect(account.page.getByText(secondText,{exact:true})).toHaveCount(0);}
  await button(a.page,restartName).click();await expect(a.page.getByText(/This starts a new group with a fresh verification and consent/)).toBeVisible();
  assert.equal(await db.nativeMlsV3Generation.count({where:{conversationId}}),1);
  await expect(a.page.getByRole("checkbox",{name:c.deviceId,exact:true})).toHaveCount(0);
  await selectRoster(a,survivors);await approve(a,restartName,survivors);
  await refresh(b);await approve(b,agreeName,survivors);await expect(field(b.page,writeName)).toHaveCount(0);
  await approve(a,agreeName,survivors);await waitReady(survivors);
  await send(a,successorText);await refresh(b);await expect(b.page.getByText(successorText,{exact:true})).toBeVisible();
  await send(b,successorReply);await refresh(a);await expect(a.page.getByText(successorReply,{exact:true})).toBeVisible();
  await b.page.reload();await refresh(b);
  for(const account of survivors){await expect(account.page.getByText(firstText,{exact:true})).toHaveCount(0);await expect(account.page.getByText(secondText,{exact:true})).toHaveCount(0);await expect(account.page.getByText(successorText,{exact:true})).toBeVisible();await expect(account.page.getByText(successorReply,{exact:true})).toBeVisible();}
  assert.ok(await b.page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1,"group UI fits 390px mobile viewport");
  if(env.NATIVE_MLS_SCREENSHOT_DIR){await a.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-group-desktop.png"),fullPage:true,animations:"disabled"});await b.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-group-mobile.png"),fullPage:true,animations:"disabled"});}
  for(const account of survivors){await account.page.getByRole("link",{name:"Return to conversation",exact:true}).click();await expect(account.page.getByRole("region",{name:"Messages",exact:true}).getByText(oldText,{exact:true})).toBeVisible({timeout:30000});for(const text of canaries)await expect(account.page.getByText(text,{exact:true})).toHaveCount(0);}
  const generations=await db.nativeMlsV3Generation.findMany({where:{conversationId},orderBy:{generation:"asc"}});assert.deepEqual(generations.map(group=>[group.generation,group.state,group.leafCount]),[[1,"invalidated",3],[2,"active",2]]);
  const events=await db.nativeMlsV3Envelope.findMany({where:{conversationId},orderBy:[{generation:"asc"},{seq:"asc"}]});assert.deepEqual(events.map(event=>[event.generation,event.kind]),[[1,"commit"],[1,"application"],[1,"application"],[2,"commit"],[2,"application"],[2,"application"]]);
  for(const event of events)for(const opaque of [event.bytes,event.welcome].filter(Boolean))assert.ok(!canaries.some(text=>Buffer.from(opaque,"base64url").includes(Buffer.from(text))),"no plaintext in server encrypted envelopes");
  const ordinary=await db.message.findMany({where:{conversationId},select:{content:true}});assert.deepEqual(ordinary.map(message=>message.content),[oldText]);
  assert.ok(!requests.some(request=>request.containsCanary),"no encrypted message text in outbound HTTP");assert.deepEqual(unexpected,[],"no external browser request");
  console.log("Native MLS V3 mounted group UI acceptance passed: ordinary navigation, all-member device selection and independent fingerprints, fresh bilateral/group consent, removal denial, explicit successor creation, new-only encrypted UI history and mobile reload, ordinary conversation unchanged, ciphertext-only transport.");
} finally { await browser.close(); await db.$disconnect(); }
