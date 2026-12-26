// Native-existing operator freeze and conversion in canonical Messages.
// Requires a fresh migrated localhost-only API and Vite frontend. This
// exercises the actual client state machine, not a mock cryptographic engine.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { readFile, realpath, writeFile } from "node:fs/promises";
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
assert.equal(env.E2EE_NATIVE_MLS_REQUIRED_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT,"true");
assert.equal(env.NATIVE_MLS_LOCAL_EXISTING_SMOKE,"1");
assert.equal(env.E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_CUTOVER_PILOT,"true");
assert.equal(env.E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED,"false");
assert.equal(env.E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT,"true");
assert.equal(env.S3_ENDPOINT,"http://127.0.0.1:38349");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, dbUrl = new URL(env.DATABASE_URL);
for(const value of [api,web,dbUrl]) assert.ok(["localhost","127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN,web);
assert.equal(dbUrl.pathname,"/blabber_test");
assert.equal(dbUrl.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const browser = await chromium.launch({headless:true,...(env.NATIVE_MLS_CHROMIUM_PATH?{executablePath:env.NATIVE_MLS_CHROMIUM_PATH}:{}),args:["--disable-gpu","--disable-dev-shm-usage","--no-sandbox"]});
const suffix=randomBytes(4).toString("hex");
const dmText="Converted native DM text "+suffix, dmReply="Converted native DM reply "+suffix;
const groupText="Converted native group text "+suffix, groupReply="Converted native group reply "+suffix;
const successorText="Converted native successor text "+suffix, removedAttempt="Removed member cannot send "+suffix;
const files=[{name:"Converted DM private A "+suffix+".txt",body:"Converted encrypted DM attachment from A "+suffix},{name:"Converted DM private B "+suffix+".txt",body:"Converted encrypted DM attachment from B "+suffix},{name:"Converted group private "+suffix+".txt",body:"Converted encrypted group attachment "+suffix}];
const canaries=[dmText,dmReply,groupText,groupReply,successorText,removedAttempt,...files.flatMap(file=>[file.name,file.body])];
const uploadKinds=[];
const unexpected=[];
const requests=[];
const statuses=[], allDeviceRequests=[];
const oldText="Historical DM ordinary text "+suffix,oldReply="Historical DM ordinary reply "+suffix;
const oldPoll="Historical DM ordinary poll "+suffix,oldGroup="Historical ordinary group text "+suffix;
const oldPartial="Historical still-partial DM text "+suffix,oldChannel="Excluded public channel ordinary text "+suffix;
const futureDraft="Sender-only canceled future draft "+suffix,dueDraft="Sender-only canceled due-unpublished draft "+suffix;
const bypassText="Legacy writer denied "+suffix;
const groupName="Disposable existing private group",channelName="Disposable excluded public channel";
const password="Disposable-native-browser-test1234";
async function makeAccount(label,mobile=false) {
  const context=await browser.newContext({serviceWorkers:"block",locale:"en-US",viewport:mobile?{width:390,height:844}:{width:1280,height:900},...(mobile?{isMobile:true,hasTouch:true}:{})});
  await context.addInitScript(()=>{localStorage.setItem("incommon:language","en");localStorage.setItem("vite-ui-theme","light");localStorage.setItem("incommon:beta7-tour",JSON.stringify({step:0,dismissed:true,completed:true}));});
  const deviceRequests=[], accountRequests=[];
  await context.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(![web,api].includes(url.origin)){unexpected.push(url.origin);return route.abort();}
    if(url.origin===api){
      const body=(route.request().postDataBuffer()??Buffer.alloc(0)).toString("latin1")+JSON.stringify(route.request().headers());
      if(url.pathname==="/api/secure-messages/mls/media-v3/upload")uploadKinds.push(route.request().headers()["content-type"]);
      accountRequests.push(url.pathname);
      requests.push({path:url.pathname,containsCanary:canaries.some(text=>body.includes(text)||route.request().url().includes(encodeURIComponent(text)))});
      if(url.pathname.startsWith("/api/secure-messages/mls/device/")){deviceRequests.push(Date.now());allDeviceRequests.push(Date.now());}
    }
    return route.continue();
  });
  const page=await context.newPage();
  page.on("pageerror",error=>console.log("browser application error",String(error.message).slice(0,200)));
  page.on("response",async response=>{
    const url=new URL(response.url());if(url.origin!==api||!url.pathname.startsWith("/api/secure-messages/mls/"))return;
    if(response.status()>=400){
      const item={path:url.pathname,status:response.status(),code:"unknown"};statuses.push(item);
      try{const body=await response.json();if(typeof body.error==="string"&&/^[a-z0-9_]{1,48}$/.test(body.error))item.code=body.error;}catch{/* No response body details in the fixture log. */}
    }
  });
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
  return {...account,page,context,deviceRequests,accountRequests,name:"Native "+label,username:label+"_"+suffix,email:label+"-"+suffix+"@example.test"};
}
async function rawTrpc(account,method,input,query=false){
  return account.page.evaluate(async ({api,method,input,query})=>{
    const url=new URL(api+"/trpc/"+method);
    if(query&&input!==undefined)url.searchParams.set("input",JSON.stringify(input));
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
  assert.equal(reply.status,412,method+" must deny legacy operation on frozen existing thread");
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



const archiveName="Read-only history · Not end-to-end encrypted";
const heldTitle="Canceled scheduled drafts";
const transitionTitle="Encryption transition pending";
const requestName="Create encrypted group",agreeName="Verify and approve devices",restartName="Start a new encrypted test conversation";
const closeName="Approve closing ordinary messages";
const ordinaryRegion=page=>page.getByRole("region",{name:"Messages",exact:true});
async function readyDevice(account){
  const region=nativeRegion(account.page);
  await expect(region).toBeVisible({timeout:30000});
  // Already-enrolled devices can open a fresh required conversation without
  // another device enrollment. A brand new browser explicitly sets up keys.
  const fingerprint=field(region,fingerprintName),setup=button(region,setupName);
  if(account.deviceId){
    // The automatic signed status opens existing keys; do not click a transient
    // disabled setup button while the already enrolled device is loading.
    await expect(fingerprint).toBeVisible({timeout:30000});
  }else{
    await expect(setup).toBeEnabled({timeout:30000});await setup.click();
    await expect(fingerprint).toBeVisible({timeout:30000});
  }await expect(button(region,refreshName)).toBeEnabled({timeout:30000});
  const value=await fingerprint.inputValue();assert.match(value,/^[A-Za-z0-9_-]{43}$/);
  const [device]=await db.nativeMlsDevice.findMany({where:{ownerId:account.ownerId,revokedAt:null},select:{id:true}});assert.ok(device);
  if(account.deviceId){assert.equal(device.id,account.deviceId);assert.equal(value,account.fingerprint);}
  account.fingerprint=value;account.deviceId=device.id;
}
async function confirmAccount(account){
  const grant=await trpc(account,"account.stepUp",{method:"password",secret:password});assert.equal(grant.confirmed,true);
}
async function authorizeGroup(accounts,{restart=false}={}){
  const [owner,...peers]=accounts;await confirmAccount(owner);await refresh(owner);
  if(restart){await button(nativeRegion(owner.page),restartName).click();await expect(nativeRegion(owner.page).getByText("A new generation needs fresh verification. Earlier encrypted history is not copied. Ordinary messages remain disabled.",{exact:true})).toBeVisible();}
  const requestButton=restart?restartName:requestName;
  await expect(button(nativeRegion(owner.page),requestButton)).toBeDisabled();
  await selectRoster(owner,accounts);
  await expect(button(nativeRegion(owner.page),requestButton)).toBeDisabled(); // no independent fingerprints yet
  if(peers.length>1){
    await field(nativeRegion(owner.page),peerFingerprintName+": "+peers[0].deviceId).fill(peers[0].fingerprint);
    await expect(button(nativeRegion(owner.page),requestButton)).toBeDisabled();
  }
  await approve(owner,requestButton,accounts);
  for(const peer of peers){await refresh(peer);await approve(peer,agreeName,accounts);await expect(field(peer.page,writeName)).toHaveCount(0);}
  await expect(field(owner.page,writeName)).toHaveCount(0);
  await approve(owner,agreeName,accounts);await waitReady(accounts);
  for(const account of accounts)await expect(button(account.page,closeName)).toHaveCount(0);
}
async function proveOptimizedOperation(account,operation){
  const start=account.accountRequests.length;
  await operation();
  const actual=account.accountRequests.slice(start);
  assert.ok(actual.includes("/api/secure-messages/mls/conversation-v3/challenge")&&actual.includes("/api/secure-messages/mls/conversation-v3/execute"),"existing device operation uses actual signed V3 challenge/execute");
  assert.ok(!actual.some(path=>path==="/api/secure-messages/mls/device/challenge"||path==="/api/secure-messages/mls/device/complete"),"existing V3 device operation must omit redundant enrollment proof round trip");
}
async function sendAttachment(account,file){
  const region=nativeRegion(account.page),chooser=account.page.waitForEvent("filechooser");
  await button(region,"Attach a file").click();
  await (await chooser).setFiles({name:file.name,mimeType:"text/plain",buffer:Buffer.from(file.body)});
  const selection=region.getByRole("group").filter({hasText:file.name});
  await expect(selection).toBeVisible();
  await selection.getByRole("button",{name:/^Send:/}).click();
  await expect(selection).toHaveCount(0);
  await expect(region.getByText(file.name,{exact:true})).toBeVisible({timeout:30000});
}
async function readAttachment(account,file){
  await refresh(account);const region=nativeRegion(account.page);
  await expect(region.getByText(file.name,{exact:true})).toBeVisible();
  const row=region.getByRole("listitem").filter({hasText:file.name});await expect(row).toHaveCount(1);
  const control=button(row,"Download file");await expect(control).toBeEnabled({timeout:30000});
  const [item]=await Promise.all([account.page.waitForEvent("download"),control.click()]);
  assert.equal(item.suggestedFilename(),file.name);
  const stream=await item.createReadStream(),parts=[];for await(const chunk of stream)parts.push(chunk);
  assert.equal(Buffer.concat(parts).toString("utf8"),file.body);
  await expect(button(region,refreshName)).toBeEnabled({timeout:30000});
}

async function openCanonical(account,conversationId,heading){
  await account.page.goto(web+"/messages/"+conversationId);
  await expect(account.page).toHaveURL(web+"/messages/"+conversationId);
  await expect(account.page.getByRole("heading",{name:heading,exact:true})).toBeVisible({timeout:30000});
}
async function sendLegacy(account,text){
  await expect(field(account.page,writeName)).toBeVisible({timeout:30000});
  await field(account.page,writeName).fill(text);await button(account.page,"Send").click();
  await expect(ordinaryRegion(account.page).getByText(text,{exact:true})).toBeVisible({timeout:30000});
  // Ordinary sending is optimistic. Do not start the operator transaction
  // until the actual server write has durably arrived, not just its bubble.
  const conversationId=new URL(account.page.url()).pathname.split("/").at(-1);
  await expect.poll(()=>db.message.count({where:{conversationId,content:text}}),{timeout:30000}).toBe(1);
}
async function ordinaryDm(account,peer){
  const result=await trpc(account,"chat.createDm",{userId:peer.ownerId});assert.equal(result.transport,"legacy");assert.equal(result.requestPending,false);return result.conversationId;
}
async function ordinaryGroup(owner,peers){
  const {conversationId}=await trpc(owner,"chat.createGroup",{name:groupName});
  const {token}=await trpc(owner,"chat.createInvite",{conversationId});
  for(const peer of peers)assert.equal((await trpc(peer,"chat.joinByInvite",{token})).conversationId,conversationId);
  return conversationId;
}
async function policy(){return db.nativeMlsExistingPolicy.findUniqueOrThrow({where:{id:"private-human-v1"}});}
async function freeze(){
  assert.equal((await policy()).state,"disabled");
  assert.equal(await db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`,1);
  assert.equal(await db.$executeRaw`UPDATE native_mls_existing_policy SET state='frozen' WHERE id='private-human-v1'`,1);
  const current=await policy();assert.equal(current.state,"frozen");assert.ok(current.frozenAt instanceof Date);return current;
}
async function convert(conversationId){
  return (await db.$queryRaw`SELECT incommon_convert_native_existing_required(${conversationId}) AS result`)[0].result;
}
async function marker(conversationId,expectedMembers,frozenAt){
  const thread=await db.conversation.findUniqueOrThrow({where:{id:conversationId},select:{plaintextWritesClosed:true}});assert.equal(thread.plaintextWritesClosed,true);
  const row=await db.nativeMlsExistingRequired.findUniqueOrThrow({where:{conversationId}});
  assert.equal(row.policyId,"private-human-v1");assert.equal(row.archiveClosedAt.getTime(),frozenAt.getTime());
  assert.ok(row.requiredAt>=frozenAt);assert.equal(row.predecessorGeneration,null);
  const audience=await db.nativeMlsExistingArchiveAudience.findMany({where:{conversationId},select:{userId:true,entitlementAtFence:true}});
  assert.deepEqual(audience.map(item=>item.userId).sort(),expectedMembers.map(item=>item.ownerId).sort());assert.ok(audience.every(item=>item.entitlementAtFence==="active"));
  assert.equal(await db.nativeMlsRequired.count({where:{conversationId}}),0,"existing archive marker is not a birth marker");
  assert.equal(await db.nativeMlsCutover.count({where:{conversationId}}),0,"global migration does not manufacture historical cutover votes");
  assert.equal(await db.nativeMlsCutoverApproval.count({where:{conversationId}}),0);
  return row;
}
async function assertExistingTransport(account,conversationId,converted){
  const detail=await trpc(account,"chat.getConversation",{conversationId},true);
  assert.equal(detail.transport,"native-policy-required");assert.equal(detail.plaintextWritesClosed,true);assert.equal(detail.nativePolicyConverted,converted);
  return detail;
}
async function assertPartial(account,conversationId){
  const detail=await assertExistingTransport(account,conversationId,false);assert.equal(detail.legacyArchiveVisible,false);
  assert.deepEqual((await trpc(account,"chat.messages",{conversationId},true)).items,[]);
  const page=account.page;
  await expect(page.locator('[data-native-required-thread="true"]').getByText(transitionTitle,{exact:true})).toBeVisible({timeout:30000});
  await expect(field(page,writeName)).toHaveCount(0);await expect(ordinaryRegion(page)).toHaveCount(0);
  await expect(nativeRegion(page)).toHaveCount(0);await expect(page.getByText(archiveName,{exact:true})).toHaveCount(0);
}
async function assertArchive(account,conversationId,texts){
  const detail=await assertExistingTransport(account,conversationId,true);assert.equal(detail.legacyArchiveVisible,true);
  const rows=(await trpc(account,"chat.messages",{conversationId},true)).items;
  for(const text of texts)assert.ok(rows.some(row=>row.content===text||row.poll?.question===text),"old approved published archive entry is visible");
  assert.ok(!rows.some(row=>[futureDraft,dueDraft].includes(row.content)),"scheduled drafts hidden from ordinary archive even to sender");
  const page=account.page,summary=page.locator("summary").filter({hasText:archiveName});
  await expect(summary).toHaveCount(1);
  const disclosure=summary.locator("xpath=..");if(await disclosure.getAttribute("open")===null)await summary.click();
  const archive=page.getByRole("region",{name:archiveName,exact:true});
  for(const text of texts)await expect(archive.getByText(text,{exact:true})).toBeVisible({timeout:30000});
  for(const text of [futureDraft,dueDraft,...canaries])await expect(archive.getByText(text,{exact:true})).toHaveCount(0);
  await expect(field(archive,writeName)).toHaveCount(0);await expect(button(archive,"Send")).toHaveCount(0);
  await summary.click();
}
async function assertHeld(account,conversationId,texts){
  const held=await trpc(account,"chat.heldLegacySchedules",{conversationId},true);
  const rows=Array.isArray(held)?held:held.items;
  assert.ok(Array.isArray(rows));assert.deepEqual(rows.map(row=>row.content).sort(),[...texts].sort());
  const page=account.page;
  if(texts.length){
    const summary=page.locator("summary").filter({hasText:heldTitle});await expect(summary).toHaveCount(1);
    if(await summary.locator("xpath=..").getAttribute("open")===null)await summary.click();
    for(const text of texts)await expect(page.getByText(text,{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText("Canceled draft — not sent",{exact:true})).toHaveCount(texts.length);
    await summary.click();
  }else{
    const summary=page.locator("summary").filter({hasText:heldTitle});await expect(summary).toHaveCount(1);
    if(await summary.locator("xpath=..").getAttribute("open")===null)await summary.click();
    await expect(page.getByText("No canceled scheduled drafts.",{exact:true})).toBeVisible({timeout:30000});
    for(const text of [futureDraft,dueDraft])await expect(page.getByText(text,{exact:true})).toHaveCount(0);
    await summary.click();
  }
}
async function rejectOldWriters(account,conversationId,source,legacy,poll,{partial=false}={}){
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,clientMessageId:"blocked-"+suffix});
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,scheduledAt:new Date(Date.now()+60_000).toISOString()});
  await expectClosed(account,"chat.sendMessage",{conversationId,poll:{question:bypassText,options:["Yes","No"]}});
  await expectClosed(account,"upload.createPresignedUpload",{purpose:"chat",conversationId,contentType:"image/png",size:64});
  await expectClosed(account,"chat.forwardMessage",{conversationId,messageId:source.id});
  const denyArchiveMutation=async(method,input)=>{
    if(!partial)return expectClosed(account,method,input);
    // During the gap there is not yet a readable archive. Its message lookup
    // must be forbidden before ordinary mutation denial; either explicit
    // forbidden or precondition-failed is legitimate, never a successful write.
    const reply=await rawTrpc(account,method,input);
    assert.ok(reply.status===403&&reply.body.error?.data?.code==="FORBIDDEN"||reply.status===412&&reply.body.error?.data?.code==="PRECONDITION_FAILED",method);
  };
  if(legacy){
    await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,replyToId:legacy.id});
    await denyArchiveMutation("chat.editMessage",{messageId:legacy.id,content:bypassText});
    await denyArchiveMutation("chat.react",{messageId:legacy.id,emoji:"👍"});
    await denyArchiveMutation("chat.pinMessage",{messageId:legacy.id,pinned:true});
    const receipt=await db.messageMeta.findUniqueOrThrow({where:{messageId:legacy.id},select:{clientMessageId:true}});assert.ok(receipt.clientMessageId);
    await expectClosed(account,"chat.sendMessage",{conversationId,clientMessageId:receipt.clientMessageId,content:oldText});
  }
  if(poll)await denyArchiveMutation("chat.voteChatPoll",{messageId:poll.id,optionIndex:0});
}
async function staleCanonicalReply(account,conversationId,oldDetail){
  // Replay only the genuinely observed pre-freeze conversation-detail DTO to
  // the real browser query, not writer/authorization responses. The durable
  // local closure high-water mark must prevent resurrecting the ordinary UI.
  const page=account.page,key="incommon:thread-closed:v1:"+JSON.stringify([account.ownerId,conversationId]);
  await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),key),{timeout:30000}).toBe("native-policy-required");
  let replayed=0;
  const handle=async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==api)return route.fallback();
    const procedures=decodeURIComponent(url.pathname.slice("/trpc/".length)).split(","),index=procedures.indexOf("chat.getConversation");
    if(index<0)return route.fallback();
    const response=await route.fetch();const body=await response.json();
    const item=Array.isArray(body)?body[index]:body;
    if(!item?.result)return route.fulfill({response});
    item.result.data=oldDetail;replayed++;
    return route.fulfill({response,json:body});
  };
  await page.route(api+"/trpc/**",handle);
  try{
    await page.reload();await expect.poll(()=>replayed,{timeout:30000}).toBeGreaterThan(0);
    await expect(page.locator('[data-native-required-thread="true"]').getByText(transitionTitle,{exact:true})).toBeVisible({timeout:30000});
    await expect(ordinaryRegion(page)).toHaveCount(0);await expect(field(page,writeName)).toHaveCount(0);
  }finally{await page.unroute(api+"/trpc/**",handle);}
  await page.reload();await assertPartial(account,conversationId);
}
async function memberRemove(owner,peer,conversationId){
  const summary=owner.page.locator("summary").filter({hasText:/^3 members$/});await expect(summary).toHaveCount(1);
  if(await summary.locator("xpath=..").getAttribute("open")===null)await summary.click();
  const row=owner.page.getByRole("region",{name:"3 members",exact:true}).getByRole("listitem").filter({hasText:peer.name});
  await button(row,"Remove from conversation").click();
  await button(row.getByRole("group",{name:"Remove "+peer.name+" from the conversation",exact:true}),"Remove from conversation").click();
  await expect.poll(async()=> (await db.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{conversationId,userId:peer.ownerId}}})).status,{timeout:30000}).toBe("removed");
}

try {
  const a=await makeAccount("existinga"),b=await makeAccount("existingb",true),c=await makeAccount("existingc");const accounts=[a,b,c];
  assert.equal((await policy()).state,"disabled");
  const birth=await db.nativeMlsCreationPolicy.findUniqueOrThrow({where:{id:"private-human"}});assert.equal(birth.enabled,false);
  // Actual old-compatible API creation and real ordinary composer before the
  // operator freeze. New-build stronger-only hints remain fail closed.
  const dm=await ordinaryDm(a,b),partial=await ordinaryDm(a,c),group=await ordinaryGroup(a,[b,c]);
  const {conversationId:channel}=await trpc(a,"chat.createChannel",{name:channelName,isPublic:true});
  await openCanonical(a,dm,b.name);await sendLegacy(a,oldText);await openCanonical(b,dm,a.name);await expect(ordinaryRegion(b.page).getByText(oldText,{exact:true})).toBeVisible();await sendLegacy(b,oldReply);
  const old=await db.message.findFirstOrThrow({where:{conversationId:dm,content:oldText},select:{id:true}});
  const poll=await trpc(a,"chat.sendMessage",{conversationId:dm,poll:{question:oldPoll,options:["Yes","No"]}});
  await openCanonical(a,group,groupName);await sendLegacy(a,oldGroup);await openCanonical(c,group,groupName);await expect(ordinaryRegion(c.page).getByText(oldGroup,{exact:true})).toBeVisible();
  await openCanonical(a,partial,c.name);await sendLegacy(a,oldPartial);
  await openCanonical(a,channel,channelName);await sendLegacy(a,oldChannel);
  const source=await db.message.findFirstOrThrow({where:{conversationId:channel,content:oldChannel},select:{id:true}});
  const future=await trpc(a,"chat.sendMessage",{conversationId:dm,content:futureDraft,scheduledAt:new Date(Date.now()+15*60_000).toISOString()});
  const due=await trpc(a,"chat.sendMessage",{conversationId:dm,content:dueDraft,scheduledAt:new Date(Date.now()+1_500).toISOString()});
  await delay(1_700);const dueRecord=await db.message.findUniqueOrThrow({where:{id:due.id},select:{scheduledAt:true}});assert.ok(dueRecord.scheduledAt<=new Date());
  for(const item of [due,future])assert.equal((await db.messageMeta.findUniqueOrThrow({where:{messageId:item.id},select:{publishedAt:true}})).publishedAt,null,"worker-disabled scheduled draft remains unpublished");
  // Preserve a real old DTO and an already-open ordinary composer for the
  // immediately-effective policy fence and later stale-response regression.
  await openCanonical(a,dm,b.name);await expect(field(a.page,writeName)).toBeVisible();
  await openCanonical(b,dm,a.name);await expect(field(b.page,writeName)).toBeVisible();
  const stale=await trpc(a,"chat.getConversation",{conversationId:dm},true);assert.equal(stale.transport,"legacy");assert.equal(stale.plaintextWritesClosed,false);
  const frozen=await freeze();
  // No physical row marker yet; global policy must stop old direct API writes
  // and hide the legacy composer during a partially migrated state.
  assert.equal(await db.nativeMlsExistingRequired.count(),0);
  await rejectOldWriters(a,dm,source,old,poll,{partial:true});await rejectOldWriters(a,group,source);await rejectOldWriters(a,partial,source);
  await a.page.bringToFront();await assertPartial(a,dm);await staleCanonicalReply(a,dm,stale);
  await b.page.bringToFront();await assertPartial(b,dm);
  await openCanonical(c,group,groupName);await assertPartial(c,group);
  await openCanonical(a,channel,channelName);assert.equal((await trpc(a,"chat.getConversation",{conversationId:channel},true)).transport,"legacy");await sendLegacy(a,"Excluded public channel still ordinary "+suffix);
  console.log("Global existing-conversation freeze: pre-marker writes denied, old UI/stale DTO cannot restore ordinary composer, excluded public channel still writable.");
  // Existing signed-in users receive a one-time informational introduction;
  // seeing/acknowledging it must not enroll a cryptographic device or create keys.
  for(const account of [a,b]){
    await account.page.goto(web+"/home");
    const intro=account.page.getByRole("region",{name:"Get ready for encrypted private messages",exact:true});
    await expect(intro).toBeVisible({timeout:30000});
    await expect(intro.getByText(/remain server-readable/)).toBeVisible();
    await expect(intro.getByText(/History backups are unavailable in this build/)).toBeVisible();
    const count=account.deviceRequests.length;
    await expect(button(intro,"Close")).toBeVisible();await button(intro,"Close").click();
    await expect(intro).toHaveCount(0);await account.page.reload();await expect(account.page.getByRole("main")).toBeVisible();
    await expect(intro).toHaveCount(0);
    assert.equal(account.deviceRequests.length,count);
    assert.equal(await db.nativeMlsDevice.count({where:{ownerId:account.ownerId}}),0);
    assert.equal(await account.page.evaluate(key=>localStorage.getItem(key),"incommon:native-policy-intro:"+JSON.stringify([account.ownerId,"private-human-v1"])),"seen");
  }
  await c.page.goto(web+"/home");
  const intro=c.page.getByRole("region",{name:"Get ready for encrypted private messages",exact:true});
  await expect(intro).toBeVisible({timeout:30000});
  await intro.getByRole("link",{name:"Set up encryption",exact:true}).click();
  await expect(c.page).toHaveURL(web+"/secure-messages?native=true&devices=true");
  assert.equal(await db.nativeMlsDevice.count({where:{ownerId:c.ownerId}}),0);
  console.log("Existing-account introduction: explicit close persists per browser/account, setup link merely navigates, no device enrollment or recovery key generated.");


  // Materialize the distinct archive/required marker per thread, idempotently.
  // Keep the third historical DM unconverted for the separate real flags-OFF
  // restart phase; no global completion claim is made until that test.
  assert.equal(await convert(dm),"converted");assert.equal(await convert(dm),"already");const dmMarker=await marker(dm,[a,b],frozen.frozenAt);
  const canceled=await db.nativeMlsCanceledSchedule.findMany({where:{conversationId:dm},select:{messageId:true,senderId:true,policyId:true}});
  assert.deepEqual(canceled.map(row=>row.messageId).sort(),[future.id,due.id].sort());assert.ok(canceled.every(row=>row.senderId===a.ownerId&&row.policyId==="private-human-v1"));
  for(const item of [due,future])assert.equal((await db.messageMeta.findUniqueOrThrow({where:{messageId:item.id},select:{publishedAt:true}})).publishedAt,null);
  await openCanonical(a,dm,b.name);await openCanonical(b,dm,a.name);
  for(const account of [a,b])await assertArchive(account,dm,[oldText,oldReply,oldPoll]);
  await assertHeld(a,dm,[futureDraft,dueDraft]);await assertHeld(b,dm,[]);
  await rejectOldWriters(a,dm,source,old,poll);
  await openCanonical(c,group,groupName);await assertPartial(c,group);assert.equal(await db.nativeMlsExistingRequired.count({where:{conversationId:group}}),0);
  // Reopen the already-converted old DM through its real profile Message
  // action: identity and immutable archive must be preserved, not replaced.
  await a.page.goto(web+"/profile/"+b.ownerId);await button(a.page,"Message").click();await expect(a.page).toHaveURL(web+"/messages/"+dm);
  for(const account of [a,b])await readyDevice(account);
  await authorizeGroup([a,b]);await proveOptimizedOperation(a,()=>send(a,dmText));await refresh(b);await expect(nativeRegion(b.page).getByText(dmText,{exact:true})).toBeVisible();
  await send(b,dmReply);await refresh(a);await expect(nativeRegion(a.page).getByText(dmReply,{exact:true})).toBeVisible();
  await sendAttachment(a,files[0]);await readAttachment(b,files[0]);await sendAttachment(b,files[1]);await readAttachment(a,files[1]);
  await b.page.reload();await refresh(b);for(const text of [dmText,dmReply,files[0].name,files[1].name])await expect(nativeRegion(b.page).getByText(text,{exact:true})).toBeVisible();
  for(const account of [a,b])await assertArchive(account,dm,[oldText,oldReply,oldPoll]);await assertHeld(b,dm,[]);
  assert.equal((await marker(dm,[a,b],frozen.frozenAt)).requiredAt.getTime(),dmMarker.requiredAt.getTime());
  console.log("Converted existing DM: distinct archive marker and immutable audience, future and due-unpublished sender-only canceled drafts, real verified native text and file transfer both directions/reload.");

  assert.equal(await convert(group),"converted");const groupMarker=await marker(group,accounts,frozen.frozenAt);
  for(const account of accounts){await openCanonical(account,group,groupName);await assertArchive(account,group,[oldGroup]);await readyDevice(account);}
  await authorizeGroup(accounts);await send(a,groupText);for(const account of [b,c]){await refresh(account);await expect(nativeRegion(account.page).getByText(groupText,{exact:true})).toBeVisible();}
  await send(c,groupReply);for(const account of [a,b]){await refresh(account);await expect(nativeRegion(account.page).getByText(groupReply,{exact:true})).toBeVisible();}
  await sendAttachment(c,files[2]);await readAttachment(a,files[2]);await readAttachment(b,files[2]);
  await b.page.reload();await refresh(b);await expect(nativeRegion(b.page).getByText(files[2].name,{exact:true})).toBeVisible();
  if(env.NATIVE_MLS_SCREENSHOT_DIR){await a.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-existing-desktop.png"),fullPage:true,animations:"disabled"});await field(nativeRegion(b.page),writeName).scrollIntoViewIfNeeded();await b.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-existing-mobile.png"),fullPage:true,animations:"disabled"});}
  assert.ok(await b.page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1);assert.ok((await field(nativeRegion(b.page),writeName).boundingBox()).width>=250);
  await memberRemove(a,c,group);
  const generation=await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId:group,generation:1}},select:{generation:true,groupId:true,rosterHash:true,state:true}});assert.equal(generation.state,"invalidated");
  const {state:_,...oldHead}=generation;
  await assert.rejects(c.page.evaluate(async ({ownerId,conversationId,expectedHead,text,expectedNativeRequiredLegacyPolicy})=>{const {nativeGroup}=await import("/src/lib/e2ee/native-group.ts");return nativeGroup(ownerId,conversationId,{kind:"send",text,expectedHead,requireNativeRequiredLegacy:true,expectedNativeRequiredLegacyPolicy});},{ownerId:c.ownerId,conversationId:group,expectedHead:oldHead,text:removedAttempt,expectedNativeRequiredLegacyPolicy:{policyId:groupMarker.policyId,archiveClosedAt:groupMarker.archiveClosedAt.toISOString()}}));
  assert.equal((await rawTrpc(c,"chat.messages",{conversationId:group},true)).status,403);
  for(const account of [a,b]){await refresh(account);await expect(field(account.page,writeName)).toHaveCount(0);}
  await authorizeGroup([a,b],{restart:true});await send(a,successorText);await refresh(b);await expect(nativeRegion(b.page).getByText(successorText,{exact:true})).toBeVisible();
  for(const account of [a,b]){for(const text of [groupText,groupReply,files[2].name])await expect(nativeRegion(account.page).getByText(text,{exact:true})).toHaveCount(0);await assertArchive(account,group,[oldGroup]);}
  assert.equal((await marker(group,accounts,frozen.frozenAt)).requiredAt.getTime(),groupMarker.requiredAt.getTime());
  assert.deepEqual((await db.nativeMlsV3Generation.findMany({where:{conversationId:group},select:{generation:true,state:true,leafCount:true},orderBy:{generation:"asc"}})).map(item=>[item.generation,item.state,item.leafCount]),[[1,"invalidated",3],[2,"active",2]]);
  assert.equal(await db.nativeMlsCutoverApproval.count({where:{conversationId:{in:[dm,group]}}}),0);assert.equal(await db.nativeMlsRequired.count(),0);
  assert.deepEqual((await db.message.findMany({where:{conversationId:dm},select:{id:true},orderBy:{id:"asc"}})).map(row=>row.id),[old.id,poll.id,future.id,due.id,(await db.message.findFirstOrThrow({where:{conversationId:dm,content:oldReply},select:{id:true}})).id].sort());
  assert.equal(await db.message.count({where:{conversationId:group}}),1);
  const events=await db.nativeMlsV3Envelope.findMany({where:{conversationId:{in:[dm,group]}},select:{bytes:true,welcome:true}});
  for(const item of events)for(const bytes of [item.bytes,item.welcome].filter(Boolean))assert.ok(!canaries.some(text=>Buffer.from(bytes,"base64url").includes(Buffer.from(text))));
  const media=await db.nativeMlsMediaObject.findMany({where:{conversationId:{in:[dm,group]}}});assert.equal(media.length,3);assert.ok(!canaries.some(text=>JSON.stringify(media).includes(text)));
  assert.deepEqual(uploadKinds,["application/octet-stream","application/octet-stream","application/octet-stream"]);
  assert.ok(!requests.some(request=>request.containsCanary));assert.deepEqual(unexpected,[]);
  const errorRows=await db.errorLog.findMany({select:{message:true,stack:true,path:true}});assert.ok(!canaries.some(text=>JSON.stringify(errorRows).includes(text)));
  assert.match(env.NATIVE_MLS_LOCAL_API_LOG_FILE??"",/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/api\.log$/);assert.equal(await realpath(env.NATIVE_MLS_LOCAL_API_LOG_FILE),env.NATIVE_MLS_LOCAL_API_LOG_FILE);
  const logs=await readFile(env.NATIVE_MLS_LOCAL_API_LOG_FILE);assert.ok(!canaries.some(text=>logs.includes(Buffer.from(text))));
  // A separate fresh browser and real flags-OFF API/Vite restart reuses the
  // same synthetic database, not session tokens or private key material.
  assert.match(env.NATIVE_MLS_EXISTING_MANIFEST??"",/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/existing\.json$/);
  await writeFile(env.NATIVE_MLS_EXISTING_MANIFEST,JSON.stringify({email:a.email,ownerId:a.ownerId,peerB:b.ownerId,peerBName:b.name,peerC:c.ownerId,peerCName:c.name,dm,group,partial,channel,groupName,channelName,oldText,oldReply,oldPoll,oldGroup,oldPartial,oldChannel,futureDraft,dueDraft,canaries,frozenAt:frozen.frozenAt.toISOString()}),{mode:0o600,flag:"wx"});
  assert.equal((await policy()).state,"frozen");assert.equal(await db.nativeMlsExistingRequired.count({where:{conversationId:partial}}),0);
  console.log("Native existing rejected-operation summary: "+JSON.stringify(statuses));
  console.log("Native existing canonical browser ON phase passed: global freeze, partial UI/stale response, distinct archive markers, sender-only canceled schedules, real native text and files, removal and fresh generation, no ordinary fallback. Flags-OFF phase follows.");
} catch(error){
  console.log("Native existing fixture diagnostics: "+JSON.stringify({recentRejected:statuses.slice(-12),uploadCount:uploadKinds.length,objects:await db.nativeMlsMediaObject.findMany({select:{generation:true,state:true}}).catch(()=>[]),events:await db.nativeMlsV3Envelope.findMany({select:{generation:true,kind:true},orderBy:[{generation:"asc"},{seq:"asc"}]}).catch(()=>[])}));
  throw error;
} finally { await browser.close(); await db.$disconnect(); }
