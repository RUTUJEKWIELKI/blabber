// Native-required private DM and group creation in canonical Messages.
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
assert.equal(env.E2EE_NATIVE_MLS_REQUIRED_PILOT,"true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_REQUIRED_PILOT,"true");
assert.equal(env.NATIVE_MLS_LOCAL_REQUIRED_SMOKE,"1");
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
const dmText="Native required DM text "+suffix, dmReply="Native required DM reply "+suffix;
const groupText="Native required three-member text "+suffix, groupReply="Native required three-member reply "+suffix;
const successorText="Native required successor text "+suffix;
const removedAttempt="Removed member cannot send "+suffix;
const file={name:"Native required attachment "+suffix+".txt",body:"Native required encrypted file body "+suffix};
const canaries=[dmText,dmReply,groupText,groupReply,successorText,removedAttempt,file.name,file.body];
const uploadKinds=[];
const unexpected=[];
const requests=[];
const statuses=[], allDeviceRequests=[];
const oldText="Legacy ordinary message "+suffix;
const oldReply="Legacy ordinary reply after policy "+suffix;
const bypassText="Legacy writer denied "+suffix;
const groupName="Disposable required private group";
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
  return {...account,page,context,deviceRequests,accountRequests,name:"Native "+label,username:label+"_"+suffix};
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
  assert.equal(reply.status,412,method+" must deny legacy operation on native-required thread");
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
const requestName="Create encrypted group",agreeName="Verify and approve devices",restartName="Start a new encrypted test conversation";
const closeName="Approve closing ordinary messages";
const ordinaryRegion=page=>page.getByRole("region",{name:"Messages",exact:true});
async function createDmThroughProfile(account,peer){
  await account.page.goto(web+"/profile/"+peer.ownerId);
  await expect(account.page.getByRole("button",{name:"Message",exact:true})).toBeVisible({timeout:30000});
  await account.page.getByRole("button",{name:"Message",exact:true}).click();
  await expect(account.page).toHaveURL(/\/messages\/[^/?]+$/,{timeout:30000});
  return decodeURIComponent(new URL(account.page.url()).pathname.slice("/messages/".length));
}
async function openCanonical(account,conversationId,heading){
  await account.page.goto(web+"/messages/"+conversationId);
  await expect(account.page).toHaveURL(web+"/messages/"+conversationId);
  await expect(account.page.getByRole("heading",{name:heading,exact:true})).toBeVisible({timeout:30000});
}
async function createGroupThroughMessages(account){
  await account.page.goto(web+"/messages");
  await button(account.page,"Create").click();
  await account.page.getByRole("menuitem",{name:"New group",exact:true}).click();
  const dialog=account.page.getByRole("dialog",{name:"New group",exact:true});
  await dialog.getByLabel("Group name",{exact:true}).fill(groupName);
  await button(dialog,"Create").click();
  await expect(account.page).toHaveURL(/\/messages\/[^/?]+$/,{timeout:30000});
  return decodeURIComponent(new URL(account.page.url()).pathname.slice("/messages/".length));
}
async function acceptDmRequest(account,sender,conversationId){
  const pending=await trpc(account,"chat.listRequests",undefined,true);
  assert.ok(pending.items.some(item=>item.id===conversationId),"zero-plaintext native request is discoverable in the real inbox");
  const thread=account.page.locator("[data-native-required-thread=true]");
  await expect(thread.getByText("Accepting joins the conversation only. Encryption still requires device verification.",{exact:true})).toBeVisible({timeout:30000});
  await button(thread,"Accept").click();
  await expect.poll(async()=> (await db.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{conversationId,userId:account.ownerId}}})).status,{timeout:30000}).toBe("active");
}
async function inviteThroughRequiredGroup(owner,peer,conversationId){
  const page=owner.page, summary=page.locator("summary").filter({hasText:/^1 member$/});
  await expect(summary).toHaveCount(1);
  const disclosure=summary.locator("xpath=..");
  if(await disclosure.getAttribute("open")===null)await summary.click();
  const search=page.getByLabel("Invite people",{exact:true});await expect(search).toBeVisible();await search.fill(peer.username);
  await button(page,"Invite people: "+peer.name).click();
  await expect.poll(()=>db.conversationJoinRequest.count({where:{conversationId,recipientId:peer.ownerId,status:"pending"}}),{timeout:30000}).toBe(1);
}
async function acceptGroupInvitation(account,conversationId){
  await account.page.goto(web+"/messages");
  const inbox=account.page.getByRole("region",{name:"Group and channel invitations",exact:true});
  const row=inbox.getByRole("listitem").filter({hasText:groupName});
  await expect(row).toBeVisible({timeout:30000});await button(row,"Accept").click();
  await expect.poll(async()=> (await db.conversationParticipant.findUnique({where:{conversationId_userId:{conversationId,userId:account.ownerId}}}))?.status,{timeout:30000}).toBe("active");
}
async function marker(conversationId){
  const thread=await db.conversation.findUniqueOrThrow({where:{id:conversationId},select:{plaintextWritesClosed:true}});
  assert.equal(thread.plaintextWritesClosed,true);
  const row=await db.nativeMlsRequired.findUniqueOrThrow({where:{conversationId}});
  assert.ok(row.requiredAt instanceof Date);
  assert.equal(await db.nativeMlsCutover.count({where:{conversationId}}),0,"new required threads have no cutover marker");
  assert.equal(await db.nativeMlsCutoverApproval.count({where:{conversationId}}),0,"no legacy cutover votes for a thread that never had ordinary writes");
  assert.equal(await db.message.count({where:{conversationId}}),0,"required thread contains no ordinary messages");
  return row;
}
async function expectRequired(account,conversationId,{canSend=false}={}){
  const detail=await trpc(account,"chat.getConversation",{conversationId},true);
  assert.equal(detail.transport,"native-required");assert.equal(detail.plaintextWritesClosed,true);assert.equal(detail.legacyArchiveVisible,false);
  assert.deepEqual((await trpc(account,"chat.messages",{conversationId},true)).items,[]);
  const page=account.page;
  await expect(page.locator("[data-native-required-thread=true]").getByText("Encryption required",{exact:true})).toBeVisible({timeout:30000});
  await expect(page.getByText("No ordinary message history exists for this conversation.",{exact:true})).toBeVisible();
  await expect(page.getByText(archiveName,{exact:true})).toHaveCount(0);
  await expect(ordinaryRegion(page)).toHaveCount(0);
  await expect(button(page,closeName)).toHaveCount(0);
  if(canSend){await expect(field(page,writeName)).toHaveCount(1);await expect(field(nativeRegion(page),writeName)).toBeVisible();}
  else await expect(field(page,writeName)).toHaveCount(0);
}
async function rejectOldWriters(account,conversationId,source){
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,clientMessageId:"blocked-"+suffix});
  await expectClosed(account,"chat.sendMessage",{conversationId,content:bypassText,scheduledAt:new Date(Date.now()+60_000).toISOString()});
  await expectClosed(account,"chat.sendMessage",{conversationId,poll:{question:bypassText,options:["Yes","No"]}});
  await expectClosed(account,"upload.createPresignedUpload",{purpose:"chat",conversationId,contentType:"image/png",size:64});
  await expectClosed(account,"chat.forwardMessage",{conversationId,messageId:source.id});
}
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
  const download=account.page.waitForEvent("download");await button(region,"Download file").click();
  const item=await download;assert.equal(item.suggestedFilename(),file.name);
  const stream=await item.createReadStream(),parts=[];for await(const chunk of stream)parts.push(chunk);
  assert.equal(Buffer.concat(parts).toString("utf8"),file.body);
  await expect(button(region,refreshName)).toBeEnabled({timeout:30000});
}

try {
  const a=await makeAccount("requireda"),b=await makeAccount("requiredb",true),c=await makeAccount("requiredc");
  const accounts=[a,b,c];
  // The new creation policy is intentionally off in the migrated disposable
  // database. Prepare a genuine historical ordinary conversation using the
  // actual API's old-client input and ordinary composer, not a fabricated
  // message row. A new stronger-only client hint cannot silently create legacy.
  const [before]=await db.$queryRaw`SELECT enabled,"enabledAt" FROM native_mls_creation_policy WHERE id='private-human'`;
  assert.deepEqual(before,{enabled:false,enabledAt:null});
  await expectClosed(a,"chat.createDm",{userId:c.ownerId,requireNative:true});
  assert.equal(await db.conversation.count({where:{type:"dm"}}),0,"disabled policy plus stronger-only hint must not create a plaintext thread");
  const legacy=await trpc(a,"chat.createDm",{userId:c.ownerId});assert.equal(legacy.transport,"legacy");const oldId=legacy.conversationId;
  await openCanonical(a,oldId,c.name);
  await expect(field(a.page,writeName)).toBeVisible();await field(a.page,writeName).fill(oldText);await button(a.page,"Send").click();
  await expect(ordinaryRegion(a.page).getByText(oldText,{exact:true})).toBeVisible({timeout:30000});
  await openCanonical(c,oldId,a.name);await expect(ordinaryRegion(c.page).getByText(oldText,{exact:true})).toBeVisible();
  const source=await db.message.findFirstOrThrow({where:{conversationId:oldId,content:oldText},select:{id:true}});
  assert.equal(await db.nativeMlsRequired.count(),0);

  // Simulate the explicit one-way operator enablement only against this fresh
  // synthetic database. The regular UI and all subsequent HTTP writers remain
  // the actual application running with its normal authorization middleware.
  assert.equal(await db.$executeRaw`UPDATE native_mls_creation_policy SET enabled=true WHERE id='private-human'`,1);
  const [enabled]=await db.$queryRaw`SELECT enabled,"enabledAt" FROM native_mls_creation_policy WHERE id='private-human'`;
  assert.equal(enabled.enabled,true);assert.ok(enabled.enabledAt instanceof Date);
  assert.equal(await createDmThroughProfile(a,c),oldId,"reopening an existing pre-policy DM preserves its original identity");
  const historical=await trpc(a,"chat.getConversation",{conversationId:oldId},true);
  assert.equal(historical.transport,"legacy");assert.equal(historical.plaintextWritesClosed,false);
  await expect(ordinaryRegion(a.page).getByText(oldText,{exact:true})).toBeVisible();
  await field(a.page,writeName).fill(oldReply);await button(a.page,"Send").click();
  await expect(ordinaryRegion(c.page).getByText(oldReply,{exact:true})).toBeVisible({timeout:30000});

  // Recipient's real privacy setting forces an ordinary message-request
  // relationship. The request itself cannot carry plaintext or start MLS
  // without this recipient's explicit acceptance.
  const setting=await trpc(b,"chat.updateChatPrivacy",{chatWhoCanMessage:"following"});assert.equal(setting.chatWhoCanMessage,"following");
  const dm=await createDmThroughProfile(a,b);
  assert.notEqual(dm,oldId);const dmMarker=await marker(dm);assert.ok(dmMarker.requiredAt>=enabled.enabledAt);
  assert.equal((await db.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{conversationId:dm,userId:b.ownerId}}})).status,"request");
  await expectRequired(a,dm);await openCanonical(b,dm,a.name);await expectRequired(b,dm);await rejectOldWriters(a,dm,source);await expectClosed(b,"chat.sendMessage",{conversationId:dm,content:bypassText});
  await acceptDmRequest(b,a,dm);
  await openCanonical(a,dm,b.name);await openCanonical(b,dm,a.name);
  for(const account of [a,b]){await readyDevice(account);await expectRequired(account,dm);}
  assert.notEqual(a.fingerprint,b.fingerprint);assert.ok(a.deviceRequests.length>=2&&b.deviceRequests.length>=2,"initial enrollment used the separate device proof endpoints");
  await authorizeGroup([a,b]);
  for(const account of [a,b])await expectRequired(account,dm,{canSend:true});
  await proveOptimizedOperation(a,()=>refresh(a));await proveOptimizedOperation(a,()=>send(a,dmText));await refresh(b);await expect(nativeRegion(b.page).getByText(dmText,{exact:true})).toBeVisible();
  await proveOptimizedOperation(b,()=>send(b,dmReply));await refresh(a);await expect(nativeRegion(a.page).getByText(dmReply,{exact:true})).toBeVisible();
  await b.page.reload();await refresh(b);await expect(nativeRegion(b.page).getByText(dmReply,{exact:true})).toBeVisible();
  await expectRequired(b,dm,{canSend:true});await marker(dm);await rejectOldWriters(a,dm,source);
  assert.deepEqual((await db.nativeMlsV3Envelope.findMany({where:{conversationId:dm},select:{kind:true},orderBy:{seq:"asc"}})).map(item=>item.kind),["commit","application","application"]);
  console.log("Native-required DM passed: genuine privacy request with explicit acceptance and no ordinary text; both devices verified; canonical native text/reload; existing-device V3 operations omit the redundant device challenge and complete pair.");

  // From the first group creation there is no ordinary writer, even while
  // alone. Invite addressed recipients through the actual owner controls and
  // let each recipient explicitly accept through the ordinary invitations UI.
  for(const account of [b,c])assert.equal((await trpc(account,"account.setGroupInvitePreference",{userId:account.ownerId,audience:"everyone"})).audience,"everyone");
  const group=await createGroupThroughMessages(a);const groupMarker=await marker(group);
  await expectRequired(a,group);await expect(a.page.getByText("Waiting for at least one other member to accept.",{exact:true})).toBeVisible({timeout:30000});await rejectOldWriters(a,group,source);
  assert.equal(await db.conversationParticipant.count({where:{conversationId:group,status:"active"}}),1);
  for(const peer of [b,c])await inviteThroughRequiredGroup(a,peer,group);
  assert.equal(await db.conversationParticipant.count({where:{conversationId:group,status:"active"}}),1,"invites must not silently add members");
  for(const peer of [b,c]){
    const pending=await rawTrpc(peer,"chat.getConversation",{conversationId:group},true);assert.equal(pending.status,403);
    await acceptGroupInvitation(peer,group);
  }
  assert.equal(await db.conversationParticipant.count({where:{conversationId:group,status:"active"}}),3);
  for(const account of accounts){await openCanonical(account,group,groupName);await readyDevice(account);await expectRequired(account,group);}
  assert.equal(new Set(accounts.map(account=>account.deviceId)).size,3);
  await authorizeGroup(accounts);
  for(const account of accounts)await expectRequired(account,group,{canSend:true});
  await proveOptimizedOperation(a,()=>send(a,groupText));for(const account of [b,c]){await refresh(account);await expect(nativeRegion(account.page).getByText(groupText,{exact:true})).toBeVisible();}
  await send(c,groupReply);for(const account of [a,b]){await refresh(account);await expect(nativeRegion(account.page).getByText(groupReply,{exact:true})).toBeVisible();}
  await sendAttachment(a,file);await readAttachment(b,file);await readAttachment(c,file);
  await b.page.reload();await refresh(b);await expect(nativeRegion(b.page).getByText(file.name,{exact:true})).toBeVisible();
  await expectRequired(b,group,{canSend:true});await marker(group);await rejectOldWriters(a,group,source);
  assert.equal((await db.nativeMlsMediaObject.findFirstOrThrow({where:{conversationId:group}})).state,"attached");
  assert.deepEqual(uploadKinds,["application/octet-stream"]);
  const mobileWidth=await field(nativeRegion(b.page),writeName).boundingBox();assert.ok(mobileWidth&&mobileWidth.width>=250);
  assert.ok(await b.page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1, "canonical required group fits mobile");
  if(env.NATIVE_MLS_SCREENSHOT_DIR){await a.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-required-desktop.png"),fullPage:true,animations:"disabled"});await b.page.screenshot({path:join(env.NATIVE_MLS_SCREENSHOT_DIR,"native-mls-required-mobile.png"),fullPage:true,animations:"disabled"});}
  console.log("Native-required group passed: created empty with no plaintext writer, real addressed invitations accepted separately, three verified devices, real text and opaque attached file on desktop/mobile.");

  // Removing a member closes the current MLS generation, not the immutable
  // required marker. The sender must establish a fresh group before writing.
  const membersSummary=a.page.locator("summary").filter({hasText:/^3 members$/});await expect(membersSummary).toHaveCount(1);
  if(await membersSummary.locator("xpath=..").getAttribute("open")===null)await membersSummary.click();
  const memberList=a.page.getByRole("region",{name:"3 members",exact:true});
  const row=memberList.getByRole("listitem").filter({hasText:c.name});
  await button(row,"Remove from conversation").click();
  await button(row.getByRole("group",{name:"Remove "+c.name+" from the conversation",exact:true}),"Remove from conversation").click();
  await expect.poll(async()=> (await db.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{conversationId:group,userId:c.ownerId}}})).status,{timeout:30000}).toBe("removed");
  const generation=await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId:group,generation:1}},select:{generation:true,groupId:true,rosterHash:true,state:true}});
  assert.equal(generation.state,"invalidated");
  const {state:_,...oldHead}=generation;
  await assert.rejects(c.page.evaluate(async ({ownerId,conversationId,expectedHead,text})=>{const {nativeGroup}=await import("/src/lib/e2ee/native-group.ts");return nativeGroup(ownerId,conversationId,{kind:"send",text,expectedHead});},{ownerId:c.ownerId,conversationId:group,expectedHead:oldHead,text:removedAttempt}));
  assert.equal((await rawTrpc(c,"chat.messages",{conversationId:group},true)).status,403);
  for(const account of [a,b]){await refresh(account);await expectRequired(account,group);}
  await authorizeGroup([a,b],{restart:true});
  await send(a,successorText);await refresh(b);await expect(nativeRegion(b.page).getByText(successorText,{exact:true})).toBeVisible();
  for(const account of [a,b]){
    for(const text of [groupText,groupReply,file.name])await expect(nativeRegion(account.page).getByText(text,{exact:true})).toHaveCount(0);
    await expectRequired(account,group,{canSend:true});
  }
  assert.equal((await marker(group)).requiredAt.getTime(),groupMarker.requiredAt.getTime());
  assert.equal((await marker(dm)).requiredAt.getTime(),dmMarker.requiredAt.getTime());
  assert.equal((await db.nativeMlsMediaObject.findFirstOrThrow({where:{conversationId:group}})).state,"retired");
  assert.deepEqual((await db.nativeMlsV3Generation.findMany({where:{conversationId:group},select:{generation:true,state:true,leafCount:true},orderBy:{generation:"asc"}})).map(item=>[item.generation,item.state,item.leafCount]),[[1,"invalidated",3],[2,"active",2]]);
  const legacyRows=await db.message.findMany({where:{conversationId:oldId},select:{content:true},orderBy:{createdAt:"asc"}});
  assert.deepEqual(legacyRows.map(row=>row.content),[oldText,oldReply]);
  assert.equal(await db.nativeMlsRequired.count(),2);
  // New private text/filenames must exist only in the actual clients' local
  // protected state; neither transport nor server logs may contain canaries.
  const opaqueEvents=await db.nativeMlsV3Envelope.findMany({where:{conversationId:{in:[dm,group]}},select:{bytes:true,welcome:true}});
  for(const event of opaqueEvents)for(const bytes of [event.bytes,event.welcome].filter(Boolean))assert.ok(!canaries.some(text=>Buffer.from(bytes,"base64url").includes(Buffer.from(text))));
  const mediaRows=await db.nativeMlsMediaObject.findMany({where:{conversationId:group}});assert.equal(mediaRows.length,1);
  assert.ok(!canaries.some(text=>JSON.stringify(mediaRows).includes(text)));
  assert.ok(!requests.some(request=>request.containsCanary));assert.deepEqual(unexpected,[]);
  const errors=await db.errorLog.findMany({select:{message:true,stack:true,path:true}});assert.ok(!canaries.some(text=>JSON.stringify(errors).includes(text)));
  assert.match(env.NATIVE_MLS_LOCAL_API_LOG_FILE??"",/^\/tmp\/incommon-native-mls-fixture\.[A-Za-z0-9]+\/api\.log$/);
  const logPath=await realpath(env.NATIVE_MLS_LOCAL_API_LOG_FILE);assert.equal(logPath,env.NATIVE_MLS_LOCAL_API_LOG_FILE);
  const log=await readFile(logPath);assert.ok(!canaries.some(text=>log.includes(Buffer.from(text))));
  console.log("Native required rejected-operation summary: "+JSON.stringify(statuses));
  console.log("Native-required canonical Messages acceptance passed: initial persistent fence, true privacy request, addressed group invitations, verified native text/file and fresh generation, old legacy unchanged, no plaintext fallback or redundant established-device proof pair.");
} catch(error){
  console.log("Native required fixture diagnostics: "+JSON.stringify({recentRejected:statuses.slice(-12),uploadCount:uploadKinds.length,objects:await db.nativeMlsMediaObject.findMany({select:{generation:true,state:true}}).catch(()=>[]),events:await db.nativeMlsV3Envelope.findMany({select:{generation:true,kind:true},orderBy:[{generation:"asc"},{seq:"asc"}]}).catch(()=>[])}));
  throw error;
} finally { await browser.close(); await db.$disconnect(); }
