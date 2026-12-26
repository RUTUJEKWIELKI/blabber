// Native V3 one-way cutover acceptance in the canonical Messages UI.
// Requires a fresh migrated localhost-only API and Vite frontend. This
// exercises the actual client state machine, not a mock cryptographic engine.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { readFile, realpath } from "node:fs/promises";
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
assert.equal(env.E2EE_NATIVE_MLS_CUTOVER_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT,"true");
assert.equal(env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED,"false");
const textOnly=env.NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY==="1";
assert.equal(env.E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT,textOnly?"false":"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT,textOnly?"false":"true");
assert.equal(env.S3_ENDPOINT,textOnly?undefined:"http://127.0.0.1:38349");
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
const queuedText="Native MLS second queued synthetic message "+suffix;
const successorText="Native MLS successor message "+suffix, successorReply="Native MLS successor reply "+suffix;
const removedAttempt="Removed member must never send this "+suffix;
const attachments=[{name:"Native private file "+suffix+".txt",body:"Native first private attachment "+suffix},{name:"Native successor file "+suffix+".txt",body:"Native successor private attachment "+suffix}];
const canaries=[firstText,queuedText,secondText,successorText,successorReply,removedAttempt,...attachments.flatMap(file=>[file.name,file.body])];
const uploadKinds=[];
const unexpected=[];
const requests=[];
const statuses=[], allDeviceRequests=[];
const oldText="Legacy ordinary message "+suffix;
const pollText="Legacy ordinary poll "+suffix;
const bypassText="Legacy writer denied "+suffix;
const groupName="Disposable canonical encrypted group";
const password="Disposable-native-browser-test1234";
async function makeAccount(label,mobile=false) {
  const context=await browser.newContext({serviceWorkers:"block",locale:"en-US",viewport:mobile?{width:390,height:844}:{width:1280,height:900},...(mobile?{isMobile:true,hasTouch:true}:{})});
  await context.addInitScript(origin=>{if(location.origin!==origin)return;localStorage.setItem("incommon:language","en");localStorage.setItem("vite-ui-theme","light");localStorage.setItem("incommon:beta7-tour",JSON.stringify({step:0,dismissed:true,completed:true}));},web);
  const deviceRequests=[];
  await context.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(![web,api].includes(url.origin)){unexpected.push(url.origin);return route.abort();}
    if(url.origin===api){
      const body=(route.request().postDataBuffer()??Buffer.alloc(0)).toString("latin1")+JSON.stringify(route.request().headers());
      if(url.pathname==="/api/secure-messages/mls/media-v3/upload")uploadKinds.push(route.request().headers()["content-type"]);
      requests.push({path:url.pathname,containsCanary:canaries.some(text=>body.includes(text)||route.request().url().includes(encodeURIComponent(text)))});
      if(url.pathname.startsWith("/api/secure-messages/mls/device/")){deviceRequests.push(Date.now());allDeviceRequests.push(Date.now());}
    }
    return route.continue();
  });
  context.on("page",tab=>tab.on("pageerror",error=>console.log("browser application error",String(error.message).slice(0,200))));
  context.on("response",async response=>{
    const url=new URL(response.url());if(url.origin!==api||!url.pathname.startsWith("/api/secure-messages/mls/"))return;
    if(response.status()>=400){
      const item={path:url.pathname,status:response.status(),code:"unknown"};statuses.push(item);
      try{const body=await response.json();if(typeof body.error==="string"&&/^[a-z0-9_]{1,48}$/.test(body.error))item.code=body.error;}catch{/* No response body details in the fixture log. */}
    }
  });
  const page=await context.newPage();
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
    const body=await response.json();if(!body.user?.id||!body.session?.id)throw Error("No active local account/session");return {ownerId:body.user.id,sessionId:body.session.id};
  },api);
  return {...account,page,context,deviceRequests};
}
async function rawTrpc(account,method,input,query=false){
  return account.page.evaluate(async ({api,method,input,query})=>{
    const url=new URL(api+"/trpc/"+method);
    if(query)url.searchParams.set("input",JSON.stringify(input));
    const response=await fetch(url,{credentials:"include",cache:"no-store",...(query?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)})});
    const body=await response.json();return {status:response.status,body};
  },{api,method,input,query});
}
async function trpc(account,method,input,query=false){
  const reply=await rawTrpc(account,method,input,query);
  assert.equal(reply.status,200,method);assert.notEqual(reply.body.result?.data,undefined,method);return reply.body.result.data;
}
async function expectClosed(account,method,input){
  const reply=await rawTrpc(account,method,input);
  assert.equal(reply.status,412,method+" must deny legacy operation after cutover");
  assert.equal(reply.body.error?.data?.code,"PRECONDITION_FAILED",method);
}
const title="Experimental encrypted group";
const nativeRegion=page=>page.getByRole("region",{name:title,exact:true});
const refreshName="Check device and refresh";
const setupName="Set up this device";
const fingerprintName="Your device fingerprint";
const peerFingerprintName="Enter each selected device's fingerprint from an independent channel, including your own other devices.";
const writeName="Write a message…";
const button=(page,name)=>page.getByRole("button",{name,exact:true});
const field=(page,name)=>page.getByRole("textbox",{name,exact:true});
async function pace(account){
  // The actual application's per-device check and bounded signed auto refresh
  // operate alongside our unusually intensive manual adversarial sequence.
  // Leave headroom for several in-flight proofs instead of testing beyond
  // the real server quota, and never raise/disable production rate limits.
  for(;;){
    const recent=account.deviceRequests.filter(t=>t>Date.now()-60_000);
    const allRecent=allDeviceRequests.filter(t=>t>Date.now()-60_000);
    const wait=Math.max(recent.length>=20?recent[0]+61_000-Date.now():0,allRecent.length>=95?allRecent[0]+61_000-Date.now():0);
    if(wait<=0)return;
    console.log("Waiting for the local device proof rate budget to refill.");await delay(wait);
  }
}
async function refresh(account){
  await pace(account);
  const buttonRef=button(nativeRegion(account.page),refreshName);
  await expect(buttonRef).toBeEnabled({timeout:30000});
  await buttonRef.click();
  await expect(buttonRef).toBeEnabled({timeout:30000});
  await expect(nativeRegion(account.page).getByRole("alert")).toHaveCount(0);
}
async function approve(account,name,devices){
  await pace(account);
  for(const other of devices.filter(peer=>peer.deviceId!==account.deviceId)){
    await field(nativeRegion(account.page),peerFingerprintName+": "+other.deviceId).fill(other.fingerprint);
  }
  await expect(button(nativeRegion(account.page),name)).toBeEnabled();await button(nativeRegion(account.page),name).click();
  await expect(button(nativeRegion(account.page),refreshName)).toBeEnabled({timeout:30000});
  await expect(nativeRegion(account.page).getByRole("alert")).toHaveCount(0);
}
async function waitReady(accounts){
  for(let i=0;i<8;i++){
    for(const account of [...accounts].reverse())if(!await field(nativeRegion(account.page),writeName).isVisible())await refresh(account);
    if((await Promise.all(accounts.map(account=>field(nativeRegion(account.page),writeName).isVisible()))).every(Boolean))break;
  }
  for(const account of accounts)await expect(field(nativeRegion(account.page),writeName)).toBeVisible({timeout:30000});
}
async function selectRoster(account,devices){
  for(const other of devices.filter(peer=>peer.deviceId!==account.deviceId))await nativeRegion(account.page).getByRole("checkbox",{name:other.deviceId,exact:true}).check();
}
async function send(account,text){
  await pace(account);
  const region=nativeRegion(account.page);
  await field(region,writeName).fill(text);await button(region,"Send").click();
  await expect(region.getByText(text,{exact:true})).toBeVisible({timeout:30000});
}

const openNativeName="Set up encrypted messaging";
const closeName="Approve closing ordinary messages";
const closeAcknowledge="I understand that ordinary sending cannot be reopened.";
const archiveName="Read-only history · Not end-to-end encrypted";
const requestName="Request an encrypted test conversation",agreeName="Agree to this encrypted test conversation",restartName="Start a new encrypted test conversation";
const ordinaryRegion=page=>page.getByRole("region",{name:"Messages",exact:true});
async function openNative(account){
  const page=account.page;
  const region=nativeRegion(page),setup=page.getByText(openNativeName,{exact:true});
  await expect(region.or(setup).first()).toBeVisible({timeout:30000});
  if(!await region.isVisible())await setup.click();
  await expect(region).toBeVisible({timeout:30000});
}
async function openCanonical(account,conversationId,title=groupName){
  await account.page.goto(web+"/messages/"+conversationId);
  await expect(account.page).toHaveURL(web+"/messages/"+conversationId);
  await expect(account.page.getByRole("heading",{name:title,exact:true})).toBeVisible({timeout:30000});
}
// Drop the entire renderer (including timers/worker locks) and disconnect its
// context. Preserve origin storage in that context, as on a returning device.
// Reading two clients in different tabs while both stay online is not an
// offline delivery test.
async function disconnectDevice(account){
  await account.context.setOffline(true);
  for(const tab of account.context.pages())await tab.close();
  assert.equal(account.context.pages().length,0,"offline peer has no running app tab");
}
async function reconnectDevice(account,conversationId,closed=false){
  assert.equal(account.context.pages().length,0);
  await account.context.setOffline(false);
  account.page=await account.context.newPage();
  await account.page.goto(web+"/messages/"+conversationId);
  if(closed)await expect(account.page.locator("[data-native-closed-thread=true]")).toBeVisible({timeout:30000});
  await openNative(account);
}
async function isFenced(conversationId){return (await db.conversation.findUniqueOrThrow({where:{id:conversationId},select:{plaintextWritesClosed:true}})).plaintextWritesClosed;}
async function cutoverApproval(account){
  await pace(account);
  // Re-prove the real disposable account, not a bypassed session timestamp.
  const grant=await trpc(account,"account.stepUp",{method:"password",secret:password});assert.equal(grant.confirmed,true);
  const region=nativeRegion(account.page);
  await expect(button(region,closeName)).toBeDisabled();
  await region.getByRole("checkbox",{name:closeAcknowledge,exact:true}).check();
  await expect(button(region,closeName)).toBeEnabled();await button(region,closeName).click();
  await expect(button(region,refreshName)).toBeEnabled({timeout:30000});
  await expect(region.getByRole("alert")).toHaveCount(0);
}
async function assertNoLegacyWriter(account,conversationId,legacy,poll,source){
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,clientMessageId:"closed-"+suffix});
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,scheduledAt:new Date(Date.now()+60_000).toISOString()});
  await expectClosed(account,"chat.sendMessage",{conversationId,poll:{question:bypassText,options:["Yes","No"]}});
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,replyToId:legacy.id});
  await expectClosed(account,"chat.editMessage",{messageId:legacy.id,content:bypassText});
  await expectClosed(account,"chat.react",{messageId:legacy.id,emoji:"👍"});
  await expectClosed(account,"chat.pinMessage",{messageId:legacy.id,pinned:true});
  await expectClosed(account,"chat.voteChatPoll",{messageId:poll.id,optionIndex:0});
  await expectClosed(account,"chat.forwardMessage",{messageId:source.id,conversationId});
  await expectClosed(account,"chat.forwardMessage",{messageId:legacy.id,conversationId:source.conversationId});
  await expectClosed(account,"upload.createPresignedUpload",{purpose:"chat",conversationId,contentType:"image/png",size:64});
  await expectClosed(account,"upload.createPresignedUpload",{purpose:"chat",contentType:"image/png",size:64});
  const oldReceipt=await db.messageMeta.findUniqueOrThrow({where:{messageId:legacy.id},select:{clientMessageId:true}});
  assert.ok(oldReceipt.clientMessageId,"ordinary composer had an actual idempotency receipt");
  await expectClosed(account,"chat.sendMessage",{conversationId,clientMessageId:oldReceipt.clientMessageId,content:oldText});
}
async function sendAttachment(account,file){
  await pace(account);
  const region=nativeRegion(account.page), chooser=account.page.waitForEvent("filechooser");
  await button(region,"Attach a file").click();
  await (await chooser).setFiles({name:file.name,mimeType:"text/plain",buffer:Buffer.from(file.body)});
  const selection=region.getByRole("group").filter({hasText:file.name});
  await expect(selection).toBeVisible();
  await selection.getByRole("button",{name:/^Send:/}).click();
  await expect(selection).toHaveCount(0);
  await expect(region.getByText(file.name,{exact:true})).toBeVisible({timeout:30000});
}
async function readAttachment(account,file){
  await refresh(account);await pace(account);
  const region=nativeRegion(account.page);await expect(region.getByText(file.name,{exact:true})).toBeVisible();
  const download=account.page.waitForEvent("download");await button(region,"Download file").click();
  const item=await download;assert.equal(item.suggestedFilename(),file.name);
  const stream=await item.createReadStream(),parts=[];for await(const chunk of stream)parts.push(chunk);
  assert.equal(Buffer.concat(parts).toString("utf8"),file.body,"actual decrypted attachment download matches original bytes");
  await expect(button(region,refreshName)).toBeEnabled({timeout:30000});
}
async function prepareOldRead(account,conversationId,scope,verifiedPeer=null){
  await pace(account);
  return account.page.evaluate(async ({api,ownerId,conversationId,scope,verifiedPeer})=>{
    const {withNativeDevice,base64url,peerFingerprint}=await import("/src/lib/e2ee/native-dm-device.mjs");
    const request=async (path,body)=>{
      const response=await fetch(api+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      if(!response.ok)throw Error("Proof preparation failed "+response.status);return response.json();
    };
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("/api/secure-messages/mls/device/challenge",body),complete:body=>request("/api/secure-messages/mls/device/complete",body)},async device=>{
      if (verifiedPeer) {
        // This fresh renderer must still recognize exactly the peer checked by
        // the participants earlier, without using the directory as proof.
        const {verifyRosterFingerprints,verifiedRosterDeviceIds}=await import("/src/lib/e2ee/native-peer-verification.ts");
        const ids=await verifiedRosterDeviceIds(device,[verifiedPeer]);
        if(ids.length!==1||ids[0]!==verifiedPeer.deviceId)throw Error("Previously verified device pin was lost");
        await verifyRosterFingerprints(device,[verifiedPeer],{},peerFingerprint,true);
        const changed={...verifiedPeer,mlsPublicKey:device.identity.mlsPublicKey};
        if((await verifiedRosterDeviceIds(device,[changed])).length)throw Error("Changed peer pin was reused");
        let denied=false;
        try { await verifyRosterFingerprints(device,[changed],{},peerFingerprint,true); } catch { denied=true; }
        if(!denied)throw Error("Changed peer identity silently accepted");
      }
      const payload=JSON.stringify({...scope,after:0}),payloadDigest=base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload))));
      const selectors={expectedOwnerId:ownerId,deviceId:device.identity.deviceId,conversationId,action:"read",payloadDigest};
      const offer=await request("/api/secure-messages/mls/conversation-v3/challenge",selectors);
      return {...selectors,challengeId:offer.challengeId,signature:await device.signOperation(offer,"read",conversationId,payloadDigest,3),payload};
    });
  },{api,ownerId:account.ownerId,conversationId,scope,verifiedPeer});
}
async function executeOldRead(account,proof){
  return account.page.evaluate(async ({api,proof})=>{
    const response=await fetch(api+"/api/secure-messages/mls/conversation-v3/execute",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(proof)});
    return response.status;
  },{api,proof});
}
async function assertLegacyArchive(account,conversationId){
  const info=await trpc(account,"chat.getConversation",{conversationId},true);
  assert.equal(info.transport,"native");assert.equal(info.plaintextWritesClosed,true);assert.equal(info.legacyArchiveVisible,true);
  const history=await trpc(account,"chat.messages",{conversationId},true);
  assert.ok(history.items.some(item=>item.content===oldText));
  const page=account.page;
  await expect(page.getByText(archiveName,{exact:true})).toBeVisible();
  // The old plaintext archive is a separate, read-only disclosure.
  const disclosure=page.locator("summary").filter({hasText:archiveName});await expect(disclosure).toHaveCount(1);await disclosure.click();
  const archive=page.getByRole("region",{name:archiveName,exact:true});
  await expect(archive.getByText(oldText,{exact:true})).toBeVisible({timeout:30000});
  await expect(archive.getByText(pollText,{exact:true})).toBeVisible();
  await expect(field(archive,writeName)).toHaveCount(0);await expect(button(archive,"Send")).toHaveCount(0);
  for(const text of canaries)await expect(archive.getByText(text,{exact:true})).toHaveCount(0);
  await disclosure.click();
}

/** Compact, independent acceptance arm for a single already existing ordinary
 * two-person DM. No global required-birth or existing-chat freeze is enabled.
 * The test uses real local sessions, browser cryptography and database
 * triggers. Its success is not a hosted production acceptance. */
async function runDmLifecycle(){
  const a=await makeAccount("lifecyclea"),b=await makeAccount("lifecycleb",true),outsider=await makeAccount("lifecycleother");
  const peers=[a,b];
  assert.equal((await db.nativeMlsCreationPolicy.findUniqueOrThrow({where:{id:"private-human"}})).enabled,false);
  assert.equal((await db.nativeMlsExistingPolicy.findUniqueOrThrow({where:{id:"private-human-v1"}})).state,"disabled");
  await trpc(a,"user.toggleFollow",{userId:b.ownerId});
  await trpc(b,"user.toggleFollow",{userId:a.ownerId});
  const dm=await trpc(a,"chat.createDm",{userId:b.ownerId});
  assert.equal(dm.requestPending,false);
  const conversationId=dm.conversationId;
  // Exercise the new durable lifecycle against the SAME real conversation and
  // browser sessions. These direct database capability calls are fixture
  // instrumentation; exact-Host consent endpoints have separate mounted tests.
  const admission=async account=>(await db.$queryRaw`SELECT * FROM public.incommon_native_production_dm_status(${conversationId},${account.ownerId},${account.sessionId})`)[0];
  const deviceAllowed=async account=>(await db.$queryRaw`SELECT public.incommon_native_production_device_allowed(${account.ownerId},${account.sessionId}) AS allowed`)[0].allowed;
  assert.equal((await admission(a)).accepting_new,false);
  assert.equal(await db.$executeRaw`UPDATE public."native_mls_production_enrollment_policy" SET "acceptingNew"=true WHERE id='ordinary-dm-v1'`,1);
  for(const account of peers){
    assert.equal((await trpc(account,"account.stepUp",{method:"password",secret:password})).confirmed,true);
    await expect.poll(async()=>(await db.$queryRaw`SELECT public.incommon_native_production_record_account_consent(${account.ownerId},${account.sessionId}) AS changed`)[0].changed).toBe(true);
    await expect.poll(async()=>(await db.$queryRaw`SELECT public.incommon_native_production_record_dm_consent(${conversationId},${account.ownerId},${account.sessionId}) AS changed`)[0].changed).toBe(true);
    if(account===a)assert.equal((await admission(a)).can_cutover,false,"one room consent cannot enable closure");
  }
  await expect.poll(async()=>(await admission(a)).can_cutover).toBe(true);
  await expect.poll(async()=>(await admission(b)).can_cutover).toBe(true);
  const sibling=(await trpc(a,"chat.createGroup",{name:"Independent ordinary fixture thread"})).conversationId;
  await openCanonical(a,conversationId,"Native lifecycleb");
  await openCanonical(b,conversationId,"Native lifecyclea");
  await expect(field(a.page,writeName)).toBeVisible();
  await field(a.page,writeName).fill(oldText);await button(a.page,"Send").click();
  for(const account of peers)await expect(ordinaryRegion(account.page).getByText(oldText,{exact:true})).toBeVisible({timeout:30000});
  assert.equal((await trpc(a,"chat.getConversation",{conversationId},true)).transport,"legacy");
  for(const account of peers){
    await openNative(account);
    const region=nativeRegion(account.page);
    await button(region,setupName).click();
    await expect(field(region,fingerprintName)).toBeVisible({timeout:30000});
    account.fingerprint=await field(region,fingerprintName).inputValue();
    const [device]=await db.nativeMlsDevice.findMany({where:{ownerId:account.ownerId,revokedAt:null},select:{id:true}});
    assert.ok(device);account.deviceId=device.id;
    await expect(field(region,writeName)).toHaveCount(0);
  }
  assert.notEqual(a.fingerprint,b.fingerprint);
  // The fingerprints above stand in for an independent exchange that need
  // not be simultaneous. Request, each consent and cutover stay explicit.
  // After that point, only *one* application peer is online at a time.
  await disconnectDevice(b);
  await refresh(a);await selectRoster(a,peers);await approve(a,requestName,peers);
  const generation=await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:1}},select:{createdAt:true,expiresAt:true,requestPayload:true}});
  assert.equal(JSON.parse(generation.requestPayload).asyncSetup,"async-v1");
  const day=24*60*60*1000;
  assert.equal(generation.expiresAt-generation.createdAt,7*day,"only the signed async generation gets the seven-day setup window");
  assert.equal(await db.nativeMlsV3Approval.count({where:{conversationId,action:"consent"}}),0,"the request itself is not a device consent");
  assert.equal(await db.nativeMlsV3Package.count({where:{conversationId}}),0);
  assert.equal(await isFenced(conversationId),false);

  await disconnectDevice(a);await reconnectDevice(b,conversationId);
  // Opening the thread alone does not accept or pin keys on the user's behalf.
  await refresh(b);
  assert.equal(await db.nativeMlsV3Approval.count({where:{conversationId,action:"consent"}}),0);
  await approve(b,agreeName,peers);
  // A responder who explicitly pinned the peer can leave now. Their key
  // package persists without prematurely creating a group or claiming any key.
  const offered=await db.nativeMlsV3Package.findFirstOrThrow({where:{conversationId,deviceId:b.deviceId,claimedAt:null},select:{expiresAt:true}});
  const remaining=offered.expiresAt.getTime()-Date.now();
  assert.ok(remaining>23*60*60*1000&&remaining<=day,"relay enforces the signed, bounded offline offer deadline");
  assert.equal(await db.nativeMlsV3Approval.count({where:{conversationId,action:"consent"}}),1);
  assert.equal(await db.nativeMlsV3Envelope.count({where:{conversationId}}),0);
  assert.equal(await isFenced(conversationId),false);
  console.log("Recipient independently verified and published the scoped key package without the requester online.");
  await disconnectDevice(b);await reconnectDevice(a,conversationId);
  // A's returning page cannot silently approve itself or consume that key.
  await refresh(a);
  assert.equal(await db.nativeMlsV3Package.count({where:{conversationId,claimedAt:null}}),1);
  assert.equal(await db.nativeMlsV3Envelope.count({where:{conversationId}}),0);
  await approve(a,agreeName,peers);
  await expect.poll(()=>db.nativeMlsV3Approval.count({where:{conversationId,deviceId:a.deviceId,action:"confirm"}}),{timeout:90000}).toBe(1);
  assert.equal(await db.nativeMlsV3Envelope.count({where:{conversationId,kind:"commit"}}),1);
  assert.equal(await db.nativeMlsV3Package.count({where:{conversationId,claimedAt:{not:null}}}),1);
  await disconnectDevice(a);await reconnectDevice(b,conversationId);await refresh(b);
  await expect(field(nativeRegion(b.page),writeName)).toBeVisible({timeout:90000});
  assert.equal(await isFenced(conversationId),false);
  const stillLegacy=await trpc(b,"chat.sendMessage",{conversationId,content:"Synthetic ordinary message before final consent"});
  const before=await trpc(b,"chat.getConversation",{conversationId},true);
  assert.equal(before.transport,"legacy");assert.equal(before.plaintextWritesClosed,false);
  await cutoverApproval(b);
  assert.equal(await isFenced(conversationId),false);
  const [vote]=await db.nativeMlsCutoverApproval.findMany({where:{conversationId,invalidatedAt:null},select:{payload:true,approvedAt:true,expiresAt:true}});
  assert.equal(JSON.parse(vote.payload).approvalWindow,"24h");
  assert.equal(vote.expiresAt-vote.approvedAt,day,"a live longer session does not enlarge the signed cutover window");
  console.log("Welcome/confirm passed in separate visits; one explicit vote does not close ordinary sending.");
  await disconnectDevice(b);await reconnectDevice(a,conversationId);await refresh(a);
  await cutoverApproval(a);
  await expect.poll(()=>isFenced(conversationId),{timeout:30000}).toBe(true);
  await reconnectDevice(b,conversationId,true);
  // Stop new admission WITHOUT stopping the physical room's lifecycle. The
  // actual local V3/browser send path below must remain available, and the
  // separate production capability must continue to authorize this room.
  assert.equal(await db.$executeRaw`UPDATE public."native_mls_production_enrollment_policy" SET "acceptingNew"=false WHERE id='ordinary-dm-v1'`,1);
  for(const account of peers){
    await expect.poll(async()=>{const r=await admission(account);return [r.converted,r.can_read,r.can_start,r.can_cutover,r.accepting_new];}).toEqual([true,true,true,false,false]);
    await expect.poll(()=>deviceAllowed(account)).toBe(true);
  }
  // Withdrawing general consent also stops future enrollments; obsolete
  // account epochs must never strand a room that already physically closed.
  for(const account of peers){
    assert.equal((await trpc(account,"account.stepUp",{method:"password",secret:password})).confirmed,true);
    await expect.poll(async()=>(await db.$queryRaw`SELECT public.incommon_native_production_withdraw_account_consent(${account.ownerId},${account.sessionId}) AS changed`)[0].changed).toBe(true);
    await expect.poll(async()=>{const r=await admission(account);return [r.account_approved,r.converted,r.can_read,r.can_start,r.can_cutover];}).toEqual([false,true,true,true,false]);
    await expect.poll(()=>deviceAllowed(account)).toBe(true);
  }
  for(const account of peers){
    await account.page.bringToFront();
    await expect(account.page.locator("[data-native-closed-thread=true]")).toBeVisible({timeout:30000});
    await expect(ordinaryRegion(account.page)).toHaveCount(0);
    await expect(account.page).toHaveURL(web+"/messages/"+conversationId);
    await account.page.reload();await openNative(account);await refresh(account);
    await expect(field(nativeRegion(account.page),writeName)).toBeVisible();
    const info=await trpc(account,"chat.getConversation",{conversationId},true);
    assert.equal(info.transport,"native");assert.equal(info.plaintextWritesClosed,true);
    const archive=account.page.locator("summary").filter({hasText:archiveName});
    await expect(archive).toHaveCount(1);await archive.click();
    const history=account.page.getByRole("region",{name:archiveName,exact:true});
    await expect(history.getByText(oldText,{exact:true})).toBeVisible();await expect(history.getByText("Synthetic ordinary message before final consent",{exact:true})).toBeVisible();
    await expect(field(history,writeName)).toHaveCount(0);await archive.click();
    await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,replyToId:stillLegacy.id});
    await expectClosed(account,"upload.createPresignedUpload",{purpose:"chat",conversationId,contentType:"image/png",size:64});
  }
  await disconnectDevice(b);
  const committedCount=await db.nativeMlsV3Envelope.count({where:{conversationId,kind:"application"}});
  await send(a,firstText);await send(a,queuedText);
  assert.equal(b.context.pages().length,0);
  const backlog=await db.nativeMlsV3Envelope.findMany({where:{conversationId,kind:"application"},orderBy:{seq:"asc"},select:{seq:true,bytes:true,receipt:true}});
  assert.equal(backlog.length,committedCount+2,"both messages are stored while the recipient is disconnected");
  const pending=backlog.slice(-2);
  assert.equal(pending[1].seq,pending[0].seq+1);
  assert.notEqual(pending[0].receipt,pending[1].receipt);
  for(const row of pending)assert.ok(!canaries.some(text=>Buffer.from(row.bytes,"base64url").includes(Buffer.from(text))),"server stores opaque bytes");
  assert.equal(await db.message.count({where:{conversationId}}),2,"no plaintext fallback while the peer is away");

  await disconnectDevice(a);await reconnectDevice(b,conversationId,true);
  // The sender is now offline. A fresh renderer must replay from storage with
  // the recipient's own persisted device, not from either open page's memory.
  const received=nativeRegion(b.page);
  await expect(received.getByText(firstText,{exact:true})).toBeVisible({timeout:60000});
  await expect(received.getByText(queuedText,{exact:true})).toBeVisible({timeout:60000});
  const firstBubble=received.getByText(firstText,{exact:true}),nextBubble=received.getByText(queuedText,{exact:true});
  await expect(firstBubble).toHaveCount(1);await expect(nextBubble).toHaveCount(1);
  assert.ok((await firstBubble.boundingBox()).y<(await nextBubble.boundingBox()).y,"replayed messages follow envelope sequence");
  await send(b,secondText);
  await b.page.reload();await openNative(b);await refresh(b);
  for(const text of [firstText,queuedText,secondText])await expect(nativeRegion(b.page).getByText(text,{exact:true})).toHaveCount(1);
  await reconnectDevice(a,conversationId,true);
  await expect(nativeRegion(a.page).getByText(secondText,{exact:true})).toBeVisible({timeout:60000});
  const head=await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:1}},select:{generation:true,groupId:true,rosterHash:true}});
  // Age the disposable challenge without waiting out production wall-clock
  // expiry. This cannot produce a new signature or authorize an account.
  const aliceDevice=await db.nativeMlsDevice.findUniqueOrThrow({where:{id:a.deviceId},select:{
    id:true,bindingPublicKey:true,claimedMlsPublicKey:true,identity:{select:{accountUuid:true}},
  }});
  const verifiedPeer={origin:web,expectedOwnerId:a.ownerId,accountUuid:aliceDevice.identity.accountUuid,
    deviceId:aliceDevice.id,bindingPublicKey:aliceDevice.bindingPublicKey,mlsPublicKey:aliceDevice.claimedMlsPublicKey};
  const expired=await prepareOldRead(b,conversationId,head,verifiedPeer);
  const past=new Date(Date.now()-60000);
  await db.nativeMlsV3Challenge.update({where:{id:expired.challengeId},data:{createdAt:new Date(past.getTime()-120000),expiresAt:past}});
  assert.equal(await executeOldRead(b,expired),409,"expired read challenge is denied on reconnect");
  const held=await prepareOldRead(b,conversationId,head);
  const foreign=await outsider.page.evaluate(async ({api,proof,ownerId})=>(await fetch(api+"/api/secure-messages/mls/conversation-v3/execute",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({...proof,expectedOwnerId:ownerId})})).status,{api,proof:held,ownerId:outsider.ownerId});
  assert.ok([403,404,409].includes(foreign),"unrelated account cannot consume another device's proof");
  const revocationGrant=await trpc(b,"account.stepUp",{method:"password",secret:password});
  assert.equal(revocationGrant.confirmed,true);
  const revokeStatus=await b.page.evaluate(async ({api,expectedOwnerId,deviceId})=>(await fetch(api+"/api/secure-messages/mls/device/revoke",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({expectedOwnerId,deviceId})})).status,{api,expectedOwnerId:b.ownerId,deviceId:b.deviceId});
  assert.equal(revokeStatus,200);
  assert.ok([403,404,409].includes(await executeOldRead(b,held)),"revoked device cannot replay a previously unused read proof");
  await refresh(a);
  await expect(field(a.page,writeName)).toHaveCount(0);
  await expect(ordinaryRegion(a.page)).toHaveCount(0);
  assert.equal(await isFenced(conversationId),true);
  await expectClosed(a,"chat.sendMessage",{conversationId,content:bypassText});
  assert.equal(await db.message.count({where:{conversationId}}),2);
  const events=await db.nativeMlsV3Envelope.findMany({where:{conversationId},select:{bytes:true,welcome:true,kind:true}});
  assert.equal(events.filter(x=>x.kind==="application").length,3);
  for(const event of events)for(const opaque of [event.bytes,event.welcome].filter(Boolean))
    assert.ok(!canaries.some(text=>Buffer.from(opaque,"base64url").includes(Buffer.from(text))),"server stores opaque encrypted envelopes");
  assert.equal((await trpc(a,"chat.getConversation",{conversationId:sibling},true)).transport,"legacy");
  const ordinary=await trpc(a,"chat.sendMessage",{conversationId:sibling,content:"Unrelated ordinary thread remains writable"});
  assert.ok(ordinary.id);
  // Normal block and leave are still authoritative lifecycle changes.
  // Unblocking alone does not grant old plaintext access to a new audience;
  // leaving retires this specific enrolled pair permanently.
  assert.equal((await trpc(a,"safety.toggleBlock",{userId:b.ownerId})).blocked,true);
  for(const account of peers)assert.equal((await admission(account)).eligible,false);
  assert.equal((await trpc(a,"safety.toggleBlock",{userId:b.ownerId})).blocked,false);
  assert.equal((await trpc(b,"chat.leave",{conversationId})).left,true);
  const retired=await db.nativeMlsProductionDmConsent.findUniqueOrThrow({where:{conversationId}});
  assert.ok(retired.retiredAt instanceof Date);
  assert.equal((await admission(a)).eligible,false);
  // Synthetic membership restoration tests the underlying guard even if a
  // later ordinary route permits rejoining. No new cipher/marker is forged.
  await db.conversationParticipant.update({where:{conversationId_userId:{conversationId,userId:b.ownerId}},data:{status:"active"}});
  for(const account of peers)assert.equal((await admission(account)).eligible,false);
  assert.equal(await isFenced(conversationId),true);
  assert.ok(!requests.some(request=>request.containsCanary),"no encrypted text in outbound HTTP");
  assert.deepEqual(unexpected,[],"no external browser request");
  const errors=await db.errorLog.findMany({select:{message:true,stack:true,path:true}});
  assert.ok(!canaries.some(text=>JSON.stringify(errors).includes(text)),"encrypted text is absent from disposable error logs");
  const logPath=await realpath(env.NATIVE_MLS_LOCAL_API_LOG_FILE);assert.equal(logPath,env.NATIVE_MLS_LOCAL_API_LOG_FILE);
  assert.match(logPath,/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/api\.log$/);
  const log=await readFile(logPath);
  assert.ok(!canaries.some(text=>log.includes(Buffer.from(text))),"encrypted text is absent from API logs");
  console.log("Local existing ordinary DM lifecycle passed: non-overlapping device setup and key checks, ordered ciphertext delivery to closed tabs in both directions, persistent replay, expired challenge rejection, separate legacy history, unanimous closure, direct/replay writer denial, outsider and revoked-device proof denial, stopped enrollment and withdrawn account consent preserving the converted DM, permanent retirement on leave/rejoin, and unaffected ordinary sibling.");
}

try {
  if(env.NATIVE_MLS_LOCAL_DM_CUTOVER_ONLY==="1")await runDmLifecycle();
  else {
  const a=await makeAccount("cutovera"),b=await makeAccount("cutoverb",true),c=await makeAccount("cutoverc");
  const accounts=[a,b,c];
  const {conversationId}=await trpc(a,"chat.createGroup",{name:groupName});
  const {token}=await trpc(a,"chat.createInvite",{conversationId});
  for(const account of [b,c])assert.equal((await trpc(account,"chat.joinByInvite",{token})).conversationId,conversationId);
  // Another ordinary thread supplies a valid forwarding source. The target's
  // closure, not lack of source access, must deny that writer.
  const {conversationId:sourceId}=await trpc(a,"chat.createGroup",{name:"Unconverted forwarding source"});
  const source=await trpc(a,"chat.sendMessage",{conversationId:sourceId,content:"Allowed ordinary forwarding source "+suffix});
  for(const account of accounts)await openCanonical(account,conversationId);
  await expect(field(a.page,writeName)).toBeVisible();
  await field(a.page,writeName).fill(oldText);await button(a.page,"Send").click();
  for(const account of accounts)await expect(ordinaryRegion(account.page).getByText(oldText,{exact:true})).toBeVisible({timeout:30000});
  const legacy=await db.message.findFirstOrThrow({where:{conversationId,content:oldText},select:{id:true}});
  const poll=await trpc(a,"chat.sendMessage",{conversationId,poll:{question:pollText,options:["Yes","No"]}});
  for(const account of accounts){
    await openNative(account);
    const region=nativeRegion(account.page);
    await expect(button(region,setupName)).toBeVisible({timeout:30000});
    await button(region,setupName).click();
    await expect(field(region,fingerprintName)).toBeVisible({timeout:30000});
    await expect(button(region,refreshName)).toBeEnabled();
    account.fingerprint=await field(region,fingerprintName).inputValue();assert.match(account.fingerprint,/^[A-Za-z0-9_-]{43}$/);
    const [device]=await db.nativeMlsDevice.findMany({where:{ownerId:account.ownerId,revokedAt:null},select:{id:true}});assert.ok(device);account.deviceId=device.id;
    await expect(field(region,writeName)).toHaveCount(0);
    assert.equal(await isFenced(conversationId),false);
  }
  assert.equal(new Set(accounts.map(account=>account.fingerprint)).size,3);
  await refresh(a);
  await expect(button(nativeRegion(a.page),requestName)).toBeDisabled();
  await nativeRegion(a.page).getByRole("checkbox",{name:b.deviceId,exact:true}).check();
  await field(nativeRegion(a.page),peerFingerprintName+": "+b.deviceId).fill(b.fingerprint);
  await expect(button(nativeRegion(a.page),requestName)).toBeDisabled();
  await nativeRegion(a.page).getByRole("checkbox",{name:c.deviceId,exact:true}).check();
  await expect(button(nativeRegion(a.page),requestName)).toBeDisabled();
  await approve(a,requestName,accounts);
  for(const account of [b,c]){await refresh(account);await approve(account,agreeName,accounts);assert.equal(await isFenced(conversationId),false);}
  await approve(a,agreeName,accounts);await waitReady(accounts);
  // A verified, active MLS group alone does not close legacy delivery.
  assert.equal(await isFenced(conversationId),false);
  assert.equal(await db.nativeMlsCutover.count({where:{conversationId}}),0);
  // Each selected device must separately approve irreversible closure.
  for(const [index,account] of [a,b].entries()){
    await refresh(account);await cutoverApproval(account);
    await expect(nativeRegion(account.page).getByText("This device has approved.",{exact:true})).toBeVisible();
    assert.equal(await db.nativeMlsCutoverApproval.count({where:{conversationId,invalidatedAt:null}}),index+1);
    assert.equal(await isFenced(conversationId),false);
    assert.equal(await db.nativeMlsCutover.count({where:{conversationId}}),0);
  }
  await refresh(c);await cutoverApproval(c);
  await expect.poll(()=>isFenced(conversationId),{timeout:30000}).toBe(true);
  // Verify the final approving tab switches in place before any reload. Other
  // open tabs must recheck the authoritative transport when foregrounded.
  for(const account of [c,a,b]){
    await account.page.bringToFront();
    const closedThread=account.page.locator("[data-native-closed-thread=true]");
    await expect(closedThread).toBeVisible({timeout:30000});
    await expect(ordinaryRegion(account.page)).toHaveCount(0);
    await expect(account.page).toHaveURL(web+"/messages/"+conversationId);
  }
  const cutover=await db.nativeMlsCutover.findUniqueOrThrow({where:{conversationId}});
  assert.deepEqual([...cutover.archiveMemberIds].sort(),accounts.map(account=>account.ownerId).sort());
  const closedAt=cutover.archiveClosedAt.getTime();assert.ok(Number.isFinite(closedAt));
  assert.deepEqual([...cutover.activationDeviceIds].sort(),accounts.map(account=>account.deviceId).sort());
  assert.equal(new Set(cutover.activationReceiptIds).size,accounts.length);
  const approvals=await db.nativeMlsCutoverApproval.findMany({where:{conversationId,generation:cutover.generation}});
  assert.deepEqual(approvals.map(approval=>approval.deviceId).sort(),[...cutover.activationDeviceIds].sort());
  assert.ok(approvals.every(approval=>approval.groupStateTag===cutover.groupStateTag&&approval.invalidatedAt===null));
  for(const account of accounts){
    // Reload ordinary canonical navigation; no separate test URL or old writer.
    await account.page.reload();await expect(account.page).toHaveURL(web+"/messages/"+conversationId);
    await openNative(account);await refresh(account);
    await expect(field(account.page,writeName)).toHaveCount(1);
    await expect(field(nativeRegion(account.page),writeName)).toBeVisible();
    await assertLegacyArchive(account,conversationId);
  }
  // Generic error reporting must not upload private crypto/DOM text. Dispatch
  // a synthetic browser error containing the encrypted-text canary; no actual
  // exception, key or user data is created by the test instrumentation.
  await a.page.evaluate(text=>window.dispatchEvent(new ErrorEvent("error",{message:text,error:new Error(text)})),firstText);
  await delay(500);
  assert.ok(!requests.some(request=>request.containsCanary),"private browser errors must not be sent to a generic reporter");
  await assertNoLegacyWriter(a,conversationId,legacy,poll,source);
  await expectClosed(b,"chat.sendMessage",{conversationId,content:bypassText});
  assert.deepEqual((await db.message.findMany({where:{conversationId},select:{id:true},orderBy:{id:"asc"}})).map(row=>row.id),[legacy.id,poll.id].sort());
  await send(a,firstText);for(const account of [b,c]){await refresh(account);await expect(nativeRegion(account.page).getByText(firstText,{exact:true})).toBeVisible();}
  await send(c,secondText);for(const account of [a,b]){await refresh(account);await expect(nativeRegion(account.page).getByText(secondText,{exact:true})).toBeVisible();}
  // Once the group is active, uploading/sending a file must not require a
  // connected recipient renderer, including when the mobile client is gone.
  const firstMediaBefore=await db.nativeMlsMediaObject.count({where:{conversationId,protocol:3,state:"attached"}});
  await disconnectDevice(b);
  await sendAttachment(a,attachments[0]);
  assert.equal(b.context.pages().length,0);
  assert.equal(await db.nativeMlsMediaObject.count({where:{conversationId,protocol:3,state:"attached"}}),firstMediaBefore+1);
  await readAttachment(c,attachments[0]);
  await reconnectDevice(b,conversationId,true);
  await readAttachment(b,attachments[0]);
  console.log("Canonical Messages cutover: all devices explicitly consented, immutable closure recorded, read-only legacy archive and old writer denial, genuine three-member native encrypted text and file download.");
  const firstHead=await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId,generation:1}},select:{generation:true,groupId:true,rosterHash:true}});
  const heldRead=await prepareOldRead(c,conversationId,firstHead);
  assert.equal((await trpc(a,"chat.removeMember",{conversationId,userId:c.ownerId})).removed,true);
  assert.ok([403,404,409].includes(await executeOldRead(c,heldRead)),"removed member's still-unused scoped proof cannot read old or future envelopes");
  assert.equal(await isFenced(conversationId),true);
  // The actual previously enrolled local device cannot send a stale scoped
  // native application after removal, even if its ordinary UI has already
  // unmounted in response to the membership change.
  await pace(c);
  await assert.rejects(c.page.evaluate(async ({ownerId,conversationId,expectedHead,text})=>{
    const {nativeGroup}=await import("/src/lib/e2ee/native-group.ts");
    return nativeGroup(ownerId,conversationId,{kind:"send",text,expectedHead});
  },{ownerId:c.ownerId,conversationId,expectedHead:firstHead,text:removedAttempt}));
  await expect(c.page.getByText(removedAttempt,{exact:true})).toHaveCount(0);
  const removedHistory=await rawTrpc(c,"chat.messages",{conversationId},true);
  assert.equal(removedHistory.status,403);
  const removedDetail=await rawTrpc(c,"chat.getConversation",{conversationId},true);assert.equal(removedDetail.status,403);
  const survivors=[a,b];for(const account of survivors){await refresh(account);await expect(field(account.page,writeName)).toHaveCount(0);await expect(nativeRegion(account.page).getByText(firstText,{exact:true})).toHaveCount(0);await expect(nativeRegion(account.page).getByText(secondText,{exact:true})).toHaveCount(0);}
  // A new MLS group requires fresh verification and acceptance, but does not
  // reopen ordinary writes or allocate another plaintext archive.
  await button(nativeRegion(a.page),restartName).click();await expect(nativeRegion(a.page).getByText(/This starts a new group with a fresh verification and consent/)).toBeVisible();
  assert.equal(await db.nativeMlsV3Generation.count({where:{conversationId}}),1);
  await expect(nativeRegion(a.page).getByRole("checkbox",{name:c.deviceId,exact:true})).toHaveCount(0);
  await selectRoster(a,survivors);await approve(a,restartName,survivors);
  await refresh(b);await approve(b,agreeName,survivors);await expect(field(b.page,writeName)).toHaveCount(0);
  await approve(a,agreeName,survivors);await waitReady(survivors);
  await send(a,successorText);await refresh(b);await expect(nativeRegion(b.page).getByText(successorText,{exact:true})).toBeVisible();
  await send(b,successorReply);await refresh(a);await expect(nativeRegion(a.page).getByText(successorReply,{exact:true})).toBeVisible();
  // Repeat in the opposite direction with a fresh group after removal. The
  // returning member must not need a peer to publish any new encryption key.
  await disconnectDevice(a);
  await sendAttachment(b,attachments[1]);
  assert.equal(a.context.pages().length,0);
  await reconnectDevice(a,conversationId,true);
  await readAttachment(a,attachments[1]);
  await b.page.reload();await openNative(b);await refresh(b);
  for(const account of survivors){
    const region=nativeRegion(account.page);
    await expect(region.getByText(firstText,{exact:true})).toHaveCount(0);await expect(region.getByText(secondText,{exact:true})).toHaveCount(0);
    await expect(region.getByText(successorText,{exact:true})).toBeVisible();await expect(region.getByText(successorReply,{exact:true})).toBeVisible();
    await expect(region.getByText(attachments[0].name,{exact:true})).toHaveCount(0);await expect(region.getByText(attachments[1].name,{exact:true})).toBeVisible();
    await expect(field(account.page,writeName)).toHaveCount(1);await assertLegacyArchive(account,conversationId);
  }
  assert.equal(await isFenced(conversationId),true);await expectClosed(a,"chat.sendMessage",{conversationId,content:bypassText});
  const sameCutover=await db.nativeMlsCutover.findUniqueOrThrow({where:{conversationId}});
  assert.equal(sameCutover.archiveClosedAt.getTime(),closedAt);assert.deepEqual(sameCutover.archiveMemberIds,cutover.archiveMemberIds);
  const generations=await db.nativeMlsV3Generation.findMany({where:{conversationId},orderBy:{generation:"asc"}});assert.deepEqual(generations.map(group=>[group.generation,group.state,group.leafCount]),[[1,"invalidated",3],[2,"active",2]]);
  const events=await db.nativeMlsV3Envelope.findMany({where:{conversationId},orderBy:[{generation:"asc"},{seq:"asc"}]});assert.deepEqual(events.map(event=>[event.generation,event.kind]),[[1,"commit"],[1,"application"],[1,"application"],[1,"application"],[2,"commit"],[2,"application"],[2,"application"],[2,"application"]]);
  for(const event of events)for(const opaque of [event.bytes,event.welcome].filter(Boolean))assert.ok(!canaries.some(text=>Buffer.from(opaque,"base64url").includes(Buffer.from(text))),"no plaintext in server encrypted envelopes");
  const media=await db.nativeMlsMediaObject.findMany({where:{conversationId,protocol:3},orderBy:{generation:"asc"}});
  assert.deepEqual(media.map(row=>[row.generation,row.state]),[[1,"retired"],[2,"attached"]]);
  assert.deepEqual(events.filter(event=>event.attachmentIds.length).map(event=>event.attachmentIds),media.map(row=>[row.id]));
  assert.deepEqual(uploadKinds,["application/octet-stream","application/octet-stream"]);
  for(const marker of canaries)assert.ok(!JSON.stringify(media).includes(marker),"file descriptor metadata is not exposed to the server");
  const ordinary=await db.message.findMany({where:{conversationId},select:{id:true,content:true,poll:true,editedAt:true,pinnedAt:true}});
  assert.equal(ordinary.length,2);assert.equal(ordinary.find(row=>row.id===legacy.id).content,oldText);assert.equal(ordinary.find(row=>row.id===poll.id).poll.question,pollText);
  assert.ok(ordinary.every(row=>row.editedAt===null&&row.pinnedAt===null));
  assert.ok(await b.page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1,"canonical Messages fits 390px mobile viewport");
  const mobileComposer=await field(nativeRegion(b.page),writeName).boundingBox();
  assert.ok(mobileComposer&&mobileComposer.width>=250,"mobile text composer uses the available width rather than squeezing alongside action buttons");
  if(env.NATIVE_MLS_SCREENSHOT_DIR){await a.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-cutover-desktop.png"),fullPage:true,animations:"disabled"});await b.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-cutover-mobile.png"),fullPage:true,animations:"disabled"});}
  // A newcomer admitted only after the irreversible boundary cannot obtain
  // the old plaintext archive even with valid ordinary group membership.
  const newcomer=await makeAccount("cutovernewcomer");
  const newInvite=await trpc(a,"chat.createInvite",{conversationId});
  assert.equal((await trpc(newcomer,"chat.joinByInvite",{token:newInvite.token})).conversationId,conversationId);
  const newcomerInfo=await trpc(newcomer,"chat.getConversation",{conversationId},true);
  assert.equal(newcomerInfo.transport,"native");assert.equal(newcomerInfo.plaintextWritesClosed,true);assert.equal(newcomerInfo.legacyArchiveVisible,false);
  assert.deepEqual((await trpc(newcomer,"chat.messages",{conversationId},true)).items,[]);
  await openCanonical(newcomer,conversationId);
  await expect(newcomer.page.getByText("Legacy history is not available to this account.",{exact:true})).toBeVisible({timeout:30000});
  await expect(newcomer.page.getByText(archiveName,{exact:true})).toHaveCount(0);
  await expect(newcomer.page.getByText(oldText,{exact:true})).toHaveCount(0);
  for(const file of attachments)await expect(newcomer.page.getByText(file.name,{exact:true})).toHaveCount(0);
  await expect(button(newcomer.page,"Download file")).toHaveCount(0);
  await expect(field(newcomer.page,writeName)).toHaveCount(0);
  assert.equal(await isFenced(conversationId),true);
  await expectClosed(newcomer,"chat.sendMessage",{conversationId,content:bypassText});
  // Test the late asynchronous-error boundary after SPA navigation as well.
  await a.page.getByRole("link",{name:"Home",exact:true}).click();await expect(a.page).toHaveURL(web+"/home",{timeout:30000});
  await a.page.evaluate(text=>window.dispatchEvent(new ErrorEvent("error",{message:text,error:new Error(text)})),successorReply);
  await delay(500);
  assert.ok(!requests.some(request=>request.path.includes("beta.reportClientError")),"generic reporter must be disabled throughout the native candidate document");
  assert.ok(!requests.some(request=>request.containsCanary),"no encrypted message text in outbound HTTP");assert.deepEqual(unexpected,[],"no external browser request");
  const errors=await db.errorLog.findMany({select:{message:true,stack:true,path:true}});
  assert.ok(!canaries.some(text=>JSON.stringify(errors).includes(text)),"private text is absent from disposable error logs");
  assert.match(env.NATIVE_MLS_LOCAL_API_LOG_FILE??"",/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/api\.log$/);
  const logPath=await realpath(env.NATIVE_MLS_LOCAL_API_LOG_FILE);assert.equal(logPath,env.NATIVE_MLS_LOCAL_API_LOG_FILE);
  const log=await readFile(logPath);assert.ok(!canaries.some(text=>log.includes(Buffer.from(text))),"private text is absent from disposable API logs");
  console.log("Native fixture rejected-operation summary: "+JSON.stringify(statuses));
  console.log("Native MLS canonical Messages browser acceptance passed: unanimous separate cutover approvals, closed ordinary writers, read-only archive, real three-account text and bidirectional offline attachment delivery, removal/rotation and successor-only history on desktop/mobile, no plaintext fallback or external browser requests.");
  }
} catch(error){
  // Report only synthetic state counters, stable status codes and route names.
  // No raw response payload, ciphertext, private keys or log content.
  console.log("Native acceptance diagnostics: "+JSON.stringify({recentRejected:statuses.slice(-12),uploadCount:uploadKinds.length,objects:await db.nativeMlsMediaObject.findMany({select:{generation:true,state:true}}).catch(()=>[]),eventKinds:await db.nativeMlsV3Envelope.findMany({select:{generation:true,kind:true},orderBy:[{generation:"asc"},{seq:"asc"}]}).catch(()=>[])}));
  throw error;
} finally { await browser.close(); await db.$disconnect(); }
