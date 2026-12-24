// Mounted native MLS pilot browser acceptance with two disposable accounts.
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
const v2Restart = env.E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true";
if(v2Restart) assert.equal(env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT,"true");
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
const canaries=[firstText,secondText,successorText,successorReply];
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
async function dm(account,peerId){
  return account.page.evaluate(async ({api,peerId})=>{
    const response=await fetch(api+"/trpc/chat.createDm",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:peerId})});
    const data=await response.json();if(!response.ok||typeof data.result?.data?.conversationId!=="string")throw Error("Local DM create failed: "+response.status+" "+(data.error?.message??""));
    return data.result.data;
  },{api,peerId});
}
const title="Experimental encrypted DM";
const refreshName="Check device and refresh";
const setupName="Set up this device";
const fingerprintName="Your device fingerprint";
const compareName="Enter the other person's device fingerprint received through an independent channel.";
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
async function consent(account,name,fingerprint){
  await pace(account);
  await field(account.page,compareName).fill(fingerprint);
  await button(account.page,name).click();
  await expect(button(account.page,refreshName)).toBeEnabled({timeout:30000});
  await expect(account.page.getByRole("alert")).toHaveCount(0);
}
let a,b,conversationId;
try{
  a=await makeAccount("nativeuia");b=await makeAccount("nativeuib",true);
  const thread=await dm(a,b.ownerId);conversationId=thread.conversationId;
  assert.equal(thread.requestPending,false);
  assert.equal((await dm(b,a.ownerId)).conversationId,conversationId);
  for(const account of [a,b]){
    await account.page.goto(web+"/messages/"+conversationId);
    await expect(account.page.getByRole("link",{name:title,exact:true})).toBeVisible({timeout:30000});
    await expect(account.page.getByText(/Ordinary messages and old history remain unencrypted end to end/)).toBeVisible();
  }
  await field(a.page,writeName).fill(oldText);
  await button(a.page,"Send").click();
  await expect(a.page.getByRole("region",{name:"Messages",exact:true}).getByText(oldText,{exact:true})).toBeVisible();
  await expect(b.page.getByRole("region",{name:"Messages",exact:true}).getByText(oldText,{exact:true})).toBeVisible({timeout:20000});
  for(const account of [a,b]){
    await account.page.getByRole("link",{name:title,exact:true}).click();
    await expect(account.page.getByRole("heading",{name:title,exact:true})).toBeVisible({timeout:30000});
    await expect(account.page.getByText(/Ordinary messages and old history remain unencrypted end to end/)).toBeVisible();
    await expect(account.page.getByText(oldText,{exact:true})).toHaveCount(0);
    await expect(field(account.page,writeName)).toHaveCount(0);
    await button(account.page,setupName).click();
    await expect(field(account.page,fingerprintName)).toBeVisible({timeout:30000});
    await expect(button(account.page,refreshName)).toBeEnabled();
  }
  const fpA=await field(a.page,fingerprintName).inputValue(),fpB=await field(b.page,fingerprintName).inputValue();
  assert.match(fpA,/^[A-Za-z0-9_-]{43}$/);assert.match(fpB,/^[A-Za-z0-9_-]{43}$/);assert.notEqual(fpA,fpB);
  await refresh(a);
  await field(a.page,compareName).fill("A".repeat(43));
  await button(a.page,"Request an encrypted test conversation").click();
  await expect(a.page.getByRole("alert")).toBeVisible({timeout:30000});
  await expect(field(a.page,writeName)).toHaveCount(0);
  await consent(a,"Request an encrypted test conversation",fpB);
  await expect(field(a.page,writeName)).toHaveCount(0);
  await refresh(b);
  await consent(b,"Agree to this encrypted test conversation",fpA);
  await expect(field(b.page,writeName)).toHaveCount(0);
  await consent(a,"Agree to this encrypted test conversation",fpB);
  for(let i=0;i<8;i++){
    await refresh(b);await refresh(a);
    if(await field(a.page,writeName).isVisible()&&await field(b.page,writeName).isVisible())break;
  }
  for(const account of [a,b])await expect(field(account.page,writeName)).toBeVisible({timeout:30000});
  await pace(a);
  await field(a.page,writeName).fill(firstText);await button(a.page,"Send").click();
  await expect(a.page.getByText(firstText,{exact:true})).toBeVisible({timeout:30000});
  await refresh(b);await expect(b.page.getByText(firstText,{exact:true})).toBeVisible();
  await pace(b);
  await field(b.page,writeName).fill(secondText);await button(b.page,"Send").click();
  await expect(b.page.getByText(secondText,{exact:true})).toBeVisible({timeout:30000});
  await refresh(a);await expect(a.page.getByText(secondText,{exact:true})).toBeVisible();
  await b.page.reload();
  await refresh(b);
  await expect(b.page.getByText(firstText,{exact:true})).toBeVisible();
  await expect(b.page.getByText(secondText,{exact:true})).toBeVisible();
  if(v2Restart){
    const restartName="Start a new encrypted test conversation";
    await button(a.page,restartName).click();
    await expect(a.page.getByText(/This starts a new group with a fresh verification and consent/)).toBeVisible();
    await expect(field(a.page,writeName)).toHaveCount(0);
    // Opening the disclosure is not a transition. A second explicit action
    // and independently compared fingerprint are required.
    assert.equal(await db.nativeMlsDmV2Generation.count({where:{conversationId}}),1);
    await consent(a,restartName,fpB);
    await refresh(b);
    for(const account of [a,b]){
      await expect(account.page.getByText(firstText,{exact:true})).toHaveCount(0);
      await expect(account.page.getByText(secondText,{exact:true})).toHaveCount(0);
      await expect(field(account.page,writeName)).toHaveCount(0);
    }
    assert.equal(await db.nativeMlsDmV2Generation.count({where:{conversationId}}),2);
    await consent(b,"Agree to this encrypted test conversation",fpA);
    await expect(field(b.page,writeName)).toHaveCount(0);
    await consent(a,"Agree to this encrypted test conversation",fpB);
    for(let i=0;i<8;i++){
      await refresh(b);await refresh(a);
      if(await field(a.page,writeName).isVisible()&&await field(b.page,writeName).isVisible())break;
    }
    for(const account of [a,b]){
      await expect(field(account.page,writeName)).toBeVisible({timeout:30000});
      await expect(account.page.getByText(firstText,{exact:true})).toHaveCount(0);
      await expect(account.page.getByText(secondText,{exact:true})).toHaveCount(0);
    }
    await pace(a);await field(a.page,writeName).fill(successorText);await button(a.page,"Send").click();
    await expect(a.page.getByText(successorText,{exact:true})).toBeVisible({timeout:30000});
    await refresh(b);await expect(b.page.getByText(successorText,{exact:true})).toBeVisible();
    await pace(b);await field(b.page,writeName).fill(successorReply);await button(b.page,"Send").click();
    await expect(b.page.getByText(successorReply,{exact:true})).toBeVisible({timeout:30000});
    await refresh(a);await expect(a.page.getByText(successorReply,{exact:true})).toBeVisible();
    await b.page.reload();await refresh(b);
    for(const account of [a,b]){
      await expect(account.page.getByText(successorText,{exact:true})).toBeVisible();
      await expect(account.page.getByText(successorReply,{exact:true})).toBeVisible();
      await expect(account.page.getByText(firstText,{exact:true})).toHaveCount(0);
      await expect(account.page.getByText(secondText,{exact:true})).toHaveCount(0);
    }
  }
  if (env.NATIVE_MLS_SCREENSHOT_DIR) {
    const name=v2Restart?"native-mls-restart":"native-mls";
    await a.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,name+"-desktop.png"),fullPage:true,animations:"disabled"});
    await b.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,name+"-mobile.png"),fullPage:true,animations:"disabled"});
  }
  const overflow=await b.page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
  assert.ok(overflow<=1,"mobile encrypted DM fits the 390px viewport");
  for(const account of [a,b]){
    await account.page.getByRole("link",{name:"Return to conversation",exact:true}).click();
    await expect(account.page.getByRole("region",{name:"Messages",exact:true}).getByText(oldText,{exact:true})).toBeVisible({timeout:30000});
    await expect(account.page.getByText(firstText,{exact:true})).toHaveCount(0);
    await expect(account.page.getByText(secondText,{exact:true})).toHaveCount(0);
    await expect(account.page.getByText(successorText,{exact:true})).toHaveCount(0);
    await expect(account.page.getByText(successorReply,{exact:true})).toHaveCount(0);
    await expect(account.page.getByText(/Ordinary messages and old history remain unencrypted end to end/)).toBeVisible();
  }
  const events=v2Restart?await db.nativeMlsDmV2Envelope.findMany({where:{conversationId},select:{generation:true,seq:true,kind:true,bytes:true,welcome:true},orderBy:[{generation:"asc"},{seq:"asc"}]}):await db.nativeMlsDmEnvelope.findMany({where:{conversationId},select:{seq:true,kind:true,bytes:true,welcome:true},orderBy:{seq:"asc"}});
  if(v2Restart){
    assert.deepEqual(events.map(event=>[event.generation,event.kind]),[[1,"commit"],[1,"application"],[1,"application"],[2,"commit"],[2,"application"],[2,"application"]]);
    const generations=await db.nativeMlsDmV2Generation.findMany({where:{conversationId},orderBy:{generation:"asc"}});
    assert.deepEqual(generations.map(group=>group.state),["invalidated","active"]);
    assert.notEqual(generations[0].groupId,generations[1].groupId);
  }else assert.deepEqual(events.map(event=>event.kind),["commit","application","application"]);
  for(const event of events)for(const bytes of [event.bytes,event.welcome].filter(Boolean)){
    const decoded=Buffer.from(bytes,"base64url");
    assert.ok(!canaries.some(text=>decoded.includes(Buffer.from(text))),"no plaintext in server ciphertext or Welcome");
  }
  const ordinary=await db.message.findMany({where:{conversationId},select:{content:true}});
  assert.deepEqual(ordinary.map(message=>message.content),[oldText],"only explicitly ordinary legacy text exists in ordinary history");
  assert.ok(!requests.some(request=>request.containsCanary),"no encrypted plaintext message in outbound HTTP");
  assert.deepEqual(unexpected,[],"no external browser request");
  console.log(v2Restart?"Native MLS V2 UI restart: desktop/mobile explicit new-group disclosure and fingerprint, fresh bilateral consent, isolated old history, successor two-way text and reload, ordinary conversation unchanged, ciphertext-only transport.":"Native MLS UI candidate: normal DM link, independently compared fingerprints, wrong fingerprint rejected, explicit consent, encrypted text both ways, mobile reload, old history isolated and correctly labeled, ciphertext-only transport.");
}finally{await browser.close();await db.$disconnect();}
