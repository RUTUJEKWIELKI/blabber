// Mounted V3 native encrypted media: three accounts and four independent browser device leaves.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
for (const key of ["CI", "E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT"]) assert.equal(env[key], "true");
assert.equal(env.NODE_ENV, "test");
assert.equal(env.E2EE_NATIVE_MLS_GROUP_PILOT, "true");
assert.equal(env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT, "true");
assert.equal(env.E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT,"true");assert.equal(env.VITE_E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT,"true");assert.equal(env.NATIVE_MLS_LOCAL_GROUP_MEDIA_SMOKE,"1");assert.equal(env.S3_ENDPOINT,"http://127.0.0.1:38349");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, dbUrl = new URL(env.DATABASE_URL);
for (const value of [api, web, dbUrl]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN, web); assert.equal(dbUrl.pathname, "/blabber_test"); assert.equal(dbUrl.username, "blabber");
assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({ DATABASE_URL: env.DATABASE_URL });
const browser = await chromium.launch({ headless: true, ...(env.NATIVE_MLS_CHROMIUM_PATH ? { executablePath: env.NATIVE_MLS_CHROMIUM_PATH } : {}), args: ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox"] });
const suffix = randomBytes(4).toString("hex"), password = "Disposable-native-group-test1234";
const oldText = "Private group first generation " + suffix, newText = "Private group survivor generation " + suffix, replyText = "Private group survivor reply " + suffix;
const oldReply = "Private group third account reply " + suffix;
const oldName="group-private-"+suffix+".svg",nextName="group-next-"+suffix+".svg",mime="image/svg+xml",oldBody="<svg>Private group attachment "+suffix+"</svg>",nextBody="<svg>Fresh group attachment "+suffix+"</svg>";
const canaries=[oldName,nextName,mime,oldBody,nextBody],unexpected=[],requests=[],rejected=[],uploads=[],globalDeviceRequests=[];
const devicePrefix = "/api/secure-messages/mls/device/", prefix = "/api/secure-messages/mls/conversation-v3/";
let sdkPath;

async function account(label, existing) {
  const context = await browser.newContext({ serviceWorkers: "block" }), deviceRequests = existing?.deviceRequests ?? [];
  await context.route("**/*", route => {
    const request=route.request(),url=new URL(request.url()),body=(request.postDataBuffer()??Buffer.alloc(0)).toString("latin1")+JSON.stringify(request.headers());
    if (![api, web].includes(url.origin)) { unexpected.push(url.origin); return route.abort(); }
    if (url.origin === web && url.pathname.endsWith("/corecrypto.js")) sdkPath = url.pathname + url.search;
    if (url.origin === api && request.method() === "POST" && url.pathname.startsWith(devicePrefix)) { deviceRequests.push(Date.now()); globalDeviceRequests.push(Date.now()); }
    if(url.origin===api){requests.push({containsCanary:canaries.some(text=>body.includes(text)||request.url().includes(encodeURIComponent(text)))});if(url.pathname==="/api/secure-messages/mls/media-v3/upload")uploads.push(request.headers()["content-type"]);}
    return route.continue();
  });
  const page = await context.newPage();
  page.on("response", response => { const url = new URL(response.url()); if (url.origin === api && url.pathname.startsWith("/api/secure-messages/mls/") && response.status() >= 400) rejected.push({ path: url.pathname, status: response.status() }); });
  await page.goto(web + "/native-mls-browser-acceptance.local.html"); assert.equal(await page.evaluate(() => location.origin), web);
  const email = existing?.email ?? (label + "-" + suffix + "@example.test");
  const session = await page.evaluate(async ({ api, label, suffix, password, email, existing }) => {
    const response = await fetch(api + "/api/auth/" + (existing ? "sign-in/email" : "sign-up/email"), { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(existing ? { email, password } : { name: "Group " + label, email, username: label + "_" + suffix, password }) });
    const result = await response.json(); if (!response.ok || !result.user?.id) throw Error("Synthetic account authentication failed: " + response.status);
    const session = await fetch(api + "/api/auth/get-session", { credentials: "include", cache: "no-store" }).then(response => response.json());
    if (session?.user?.id !== result.user.id || !session.session?.id) throw Error("Missing real authenticated session");
    return { ownerId: session.user.id, sessionId: session.session.id };
  }, { api, label, suffix, password, email, existing: Boolean(existing) });
  return { ...session, label, email, page, context, deviceRequests };
}
async function pace(acc) {
  const recent = acc.deviceRequests.filter(t => t > Date.now() - 60_000);
  const allRecent = globalDeviceRequests.filter(t => t > Date.now() - 60_000);
  const wait = Math.max(recent.length >= 26 ? recent[0] + 61_000 - Date.now() : 0, allRecent.length >= 110 ? allRecent[0] + 61_000 - Date.now() : 0);
  if (wait > 0) { console.log("Waiting for the local device proof rate budget to refill."); await delay(wait); }
}
async function call(acc, conversationId, action) {
  await pace(acc);
  try { return await acc.page.evaluate(async ({ownerId,conversationId,action,mime,oldName,nextName,oldBody,nextBody}) => {const {nativeGroup}=await import("/src/lib/e2ee/native-group.ts");const actual=action.kind==="sendAttachment"?{kind:"sendAttachment",expectedHead:action.expectedHead,file:new File([action.next?nextBody:oldBody],action.next?nextName:oldName,{type:mime})}:action;const {download,...safe}=await nativeGroup(ownerId,conversationId,actual);return {...safe,...(download?{download:{name:download.name,type:download.blob.type,contentMatches:(await download.blob.text())===(action.next?nextBody:oldBody)}}:{})};},{ownerId:acc.ownerId,conversationId,action,mime,oldName,nextName,oldBody,nextBody}); }
  catch (error) { throw Error("Native group " + action.kind + " failed: " + String(error?.message ?? error).slice(0, 300) + ", latest rejected operation statuses " + JSON.stringify(rejected.slice(-3))); }
}
async function post(acc, path, body) {
  if(path.startsWith(devicePrefix)) await pace(acc);
  return acc.page.evaluate(async ({ api, path, body }) => { const response = await fetch(api + path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; }, { api, path, body });
}
async function trpc(acc,method,body) { const result=await post(acc,"/trpc/"+method,body); if(result.status!==200)throw Error("Local "+method+" failed: "+result.status);return result.body.result.data; }
function head(snapshot) { return snapshot.status.restartFrom; }
function texts(snapshot) { return snapshot.messages.map(msg => msg.text); }
function member(snapshot, deviceId) { return snapshot.peers.find(peer => peer.record.deviceId === deviceId); }
function denied(response, description) { assert.ok([400,403,404,409].includes(response.status),description+": status "+response.status); }
function fingerprintsFor(selected, self) { return Object.fromEntries(selected.filter(state=>state.self.deviceId!==self.self.deviceId).map(state=>[state.self.deviceId,state.fingerprint])); }
function selectedIds(states) { return states.map(state=>state.self.deviceId).sort(); }
async function ready(accounts,id,states) {
  for(let round=0;round<10;round++){
    for(let i=accounts.length-1;i>=0;i--) if(!states[i].canSend) states[i]=await call(accounts[i],id,{kind:"refresh"});
    if(states.every(state=>state.canSend))break;
  }
  for(const snapshot of states){assert.equal(snapshot.status.state,"active");assert.ok(snapshot.canSend&&snapshot.locallyVerified);assert.deepEqual(head(snapshot),head(states[0]));}
  return states;
}
async function prepareMediaRead(acc,id,scope,attachmentId,receipt,seq){
  await pace(acc);
  return acc.page.evaluate(async({api,ownerId,id,scope,attachmentId,receipt,seq})=>{
    const {withNativeDevice,base64url}=await import("/src/lib/e2ee/native-dm-device.mjs");
    async function request(path,body){const response=await fetch(api+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!response.ok)throw Error("Proof preparation failed "+response.status);return response.json();}
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("/api/secure-messages/mls/device/challenge",body),complete:body=>request("/api/secure-messages/mls/device/complete",body)},async device=>{
      const payload=JSON.stringify({...scope,epoch:1,id:attachmentId,receipt,seq}),payloadDigest=base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload))));
      const selectors={expectedOwnerId:ownerId,deviceId:device.identity.deviceId,conversationId:id,action:"mediaRead",payloadDigest,payload};
      const offer=await request("/api/secure-messages/mls/media-v3/challenge",selectors);
      return {...selectors,challengeId:offer.challengeId,signature:await device.signOperation(offer,"mediaRead",id,payloadDigest,3)};
    });
  },{api,ownerId:acc.ownerId,id,scope,attachmentId,receipt,seq});
}
try {
  const a=await account("mediaa"),b=await account("mediab"),c=await account("mediac"),b2=await account("mediabtwo",b);
  const accounts=[a,b,b2,c];assert.equal(b.ownerId,b2.ownerId);assert.notEqual(b.sessionId,b2.sessionId);
  const {conversationId:id}=await trpc(a,"chat.createGroup",{name:"Disposable private media group"});
  const {token}=await trpc(a,"chat.createInvite",{conversationId:id});for(const acc of [b,c])assert.equal((await trpc(acc,"chat.joinByInvite",{token})).conversationId,id);
  let states=[];for(const acc of accounts)states.push(await call(acc,id,{kind:"enroll"}));
  for(let i=0;i<accounts.length;i++)states[i]=await call(accounts[i],id,{kind:"refresh"});
  const initial=states.map(state=>({self:state.self,fingerprint:state.fingerprint}));assert.equal(new Set(initial.map(x=>x.self.deviceId)).size,4);
  states[0]=await call(a,id,{kind:"request",selectedDeviceIds:selectedIds(initial),fingerprints:fingerprintsFor(initial,states[0]),expectedHead:null});
  const first=head(states[0]);assert.equal(first.generation,1);
  await assert.rejects(call(a,id,{kind:"sendAttachment",expectedHead:first}),"no upload before full independently confirmed MLS roster");
  for(let i=1;i<accounts.length;i++){states[i]=await call(accounts[i],id,{kind:"refresh"});states[i]=await call(accounts[i],id,{kind:"consent",fingerprints:fingerprintsFor(initial,states[i]),expectedHead:first});}
  states[0]=await call(a,id,{kind:"consent",fingerprints:fingerprintsFor(initial,states[0]),expectedHead:first});states=await ready(accounts,id,states);
  states[0]=await call(a,id,{kind:"sendAttachment",expectedHead:first});
  for(let i=1;i<accounts.length;i++)states[i]=await call(accounts[i],id,{kind:"refresh"});
  for(const [i,state] of states.entries()){
    assert.deepEqual(state.messages.map(message=>message.attachment),[{name:oldName,size:Buffer.byteLength(oldBody)}]);
    assert.equal(JSON.stringify(state.messages).includes("encryption"),false);
    if(i>0){const result=await call(accounts[i],id,{kind:"downloadAttachment",seq:state.messages[0].seq,expectedHead:first});assert.deepEqual(result.download,{name:oldName,type:"application/octet-stream",contentMatches:true});}
  }
  const oldObject=await db.nativeMlsMediaObject.findFirstOrThrow({where:{conversationId:id,protocol:3,generation:first.generation}});
  const oldEvent=await db.nativeMlsV3Envelope.findFirstOrThrow({where:{conversationId:id,generation:first.generation,kind:"application"}});
  assert.equal(oldObject.state,"attached");assert.deepEqual(oldEvent.attachmentIds,[oldObject.id]);
  const held=await prepareMediaRead(c,id,first,oldObject.id,oldEvent.receipt,oldEvent.seq);
  assert.equal((await trpc(a,"chat.removeMember",{conversationId:id,userId:c.ownerId})).removed,true);
  assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:oldObject.id}})).state,"retired");
  denied(await post(c,"/api/secure-messages/mls/media-v3/read",held),"removed member cannot use still-fresh signed media read");
  await assert.rejects(call(c,id,{kind:"downloadAttachment",seq:oldEvent.seq,expectedHead:first}),"removed member cannot use retained descriptor through native client");
  const survivors=accounts.slice(0,3),survivorIdentities=initial.slice(0,3);states=states.slice(0,3);
  for(let i=0;i<survivors.length;i++){states[i]=await call(survivors[i],id,{kind:"refresh"});assert.equal(states[i].canSend,false);assert.deepEqual(states[i].messages,[]);}
  states[0]=await call(a,id,{kind:"request",selectedDeviceIds:selectedIds(survivorIdentities),fingerprints:fingerprintsFor(survivorIdentities,states[0]),expectedHead:first});
  const next=head(states[0]);assert.equal(next.generation,2);assert.notEqual(next.groupId,first.groupId);
  for(let i=1;i<survivors.length;i++){states[i]=await call(survivors[i],id,{kind:"refresh"});states[i]=await call(survivors[i],id,{kind:"consent",fingerprints:fingerprintsFor(survivorIdentities,states[i]),expectedHead:next});}
  states[0]=await call(a,id,{kind:"consent",fingerprints:fingerprintsFor(survivorIdentities,states[0]),expectedHead:next});states=await ready(survivors,id,states);
  for(const state of states)assert.deepEqual(state.messages,[]);
  states[2]=await call(b2,id,{kind:"sendAttachment",expectedHead:next,next:true});
  for(let i=0;i<2;i++)states[i]=await call(survivors[i],id,{kind:"refresh"});
  for(let i=0;i<survivors.length;i++){
    await survivors[i].page.reload();states[i]=await call(survivors[i],id,{kind:"refresh"});
    assert.deepEqual(states[i].messages.map(message=>message.attachment),[{name:nextName,size:Buffer.byteLength(nextBody)}]);
    const restored=await call(survivors[i],id,{kind:"downloadAttachment",seq:states[i].messages[0].seq,expectedHead:next,next:true});
    assert.deepEqual(restored.download,{name:nextName,type:"application/octet-stream",contentMatches:true});
  }
  const nextObject=await db.nativeMlsMediaObject.findFirstOrThrow({where:{conversationId:id,protocol:3,generation:next.generation}});
  const nextEvent=await db.nativeMlsV3Envelope.findFirstOrThrow({where:{conversationId:id,generation:next.generation,kind:"application"}});
  assert.equal(nextObject.state,"attached");assert.notEqual(nextObject.id,oldObject.id);assert.deepEqual(nextEvent.attachmentIds,[nextObject.id]);
  const removed=initial[3].self,payload=JSON.stringify({...next,epoch:1,id:nextObject.id,receipt:nextEvent.receipt,seq:nextEvent.seq});
  denied(await post(c,"/api/secure-messages/mls/media-v3/challenge",{expectedOwnerId:c.ownerId,deviceId:removed.deviceId,conversationId:id,action:"mediaRead",payload,payloadDigest:createHash("sha256").update(payload).digest("base64url")}),"removed device cannot mint new group media proof");
  const rows=await db.nativeMlsMediaObject.findMany({where:{conversationId:id}});assert.equal(rows.length,2);
  for(const marker of canaries){assert.equal(JSON.stringify(rows).includes(marker),false);for(const event of [oldEvent,nextEvent])assert.equal(Buffer.from(event.bytes,"base64url").includes(Buffer.from(marker)),false);}
  assert.equal(await db.message.count({where:{conversationId:id}}),0);assert.deepEqual(uploads,["application/octet-stream","application/octet-stream"]);assert.ok(!requests.some(r=>r.containsCanary));assert.deepEqual(unexpected,[]);
  console.log("PASS native group media: actual 3 accounts / 4 verified device leaves, real MLS + maintained file-WASM, authenticated downloads across every current device, removal/restart retires old media, fresh 3-leaf generation with second device sender, durable reload, no external requests or plaintext transport.");
} finally {await browser.close();await db.$disconnect();}
