// Real V3 native MLS private group acceptance: three accounts and four independent devices.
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
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, dbUrl = new URL(env.DATABASE_URL);
for (const value of [api, web, dbUrl]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN, web); assert.equal(dbUrl.pathname, "/blabber_test"); assert.equal(dbUrl.username, "blabber");
assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({ DATABASE_URL: env.DATABASE_URL });
const browser = await chromium.launch({ headless: true, ...(env.NATIVE_MLS_CHROMIUM_PATH ? { executablePath: env.NATIVE_MLS_CHROMIUM_PATH } : {}), args: ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox"] });
const suffix = randomBytes(4).toString("hex"), password = "Disposable-native-group-test1234";
const oldText = "Private group first generation " + suffix, newText = "Private group survivor generation " + suffix, replyText = "Private group survivor reply " + suffix;
const oldReply = "Private group third account reply " + suffix;
const canaries = [oldText, oldReply, newText, replyText], unexpected = [], requests = [], rejected = [], globalDeviceRequests = [];
const devicePrefix = "/api/secure-messages/mls/device/", prefix = "/api/secure-messages/mls/conversation-v3/";
let sdkPath;

async function account(label, existing) {
  const context = await browser.newContext({ serviceWorkers: "block" }), deviceRequests = existing?.deviceRequests ?? [];
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url()), body = request.postData() ?? "";
    if (![api, web].includes(url.origin)) { unexpected.push(url.origin); return route.abort(); }
    if (url.origin === web && url.pathname.endsWith("/corecrypto.js")) sdkPath = url.pathname + url.search;
    if (url.origin === api && request.method() === "POST" && url.pathname.startsWith(devicePrefix)) { deviceRequests.push(Date.now()); globalDeviceRequests.push(Date.now()); }
    requests.push({ containsCanary: canaries.some(text => body.includes(text) || request.url().includes(encodeURIComponent(text))) });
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
  try { return await acc.page.evaluate(async ({ ownerId, conversationId, action }) => { const { nativeGroup } = await import("/src/lib/e2ee/native-group.ts"); return nativeGroup(ownerId, conversationId, action); }, { ownerId: acc.ownerId, conversationId, action }); }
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
async function prepareRead(acc,id,scope) {
  await pace(acc);
  return acc.page.evaluate(async ({api,ownerId,id,scope})=>{
    const {withNativeDevice,base64url}=await import("/src/lib/e2ee/native-dm-device.mjs");
    async function request(path,body){const response=await fetch(api+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!response.ok)throw Error("Proof preparation failed "+response.status);return response.json();}
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("/api/secure-messages/mls/device/challenge",body),complete:body=>request("/api/secure-messages/mls/device/complete",body)},async device=>{
      const payload=JSON.stringify({...scope,after:0}),payloadDigest=base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload))));
      const selectors={expectedOwnerId:ownerId,deviceId:device.identity.deviceId,conversationId:id,action:"read",payloadDigest};
      const offer=await request("/api/secure-messages/mls/conversation-v3/challenge",selectors);
      return {...selectors,challengeId:offer.challengeId,signature:await device.signOperation(offer,"read",id,payloadDigest,3),payload};
    });
  },{api,ownerId:acc.ownerId,id,scope});
}
async function groupRejectsCipher(acc,scope,bytes){
  await pace(acc);assert.ok(sdkPath);
  return acc.page.evaluate(async ({api,ownerId,groupId,bytes,sdkPath})=>{
    const {withNativeDevice,decodeBytes}=await import("/src/lib/e2ee/native-dm-device.mjs"),Wire=await import(sdkPath);
    async function request(path,body){const response=await fetch(api+"/api/secure-messages/mls/device/"+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!response.ok)throw Error("Retained member device proof failed "+response.status);return response.json();}
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("challenge",body),complete:body=>request("complete",body)},async device=>{
      const newId=await Wire.ConversationId.create(new TextEncoder().encode(groupId));if(!await device.engine.conversationExists(newId))throw Error("Expected actual retained MLS group");
      try{await device.engine.transaction(ctx=>ctx.decryptMessage(newId,decodeBytes(bytes)));return "unexpected decryption";}
      catch{return "retained MLS group rejected foreign ciphertext";}
    });
  },{api,ownerId:acc.ownerId,groupId:scope.groupId,bytes,sdkPath});
}

async function runBaseGroup(){
  const a=await account("groupa"),b=await account("groupb"),c=await account("groupc"),b2=await account("groupbsecond",b);
  const accounts=[a,b,b2,c];assert.equal(b.ownerId,b2.ownerId);assert.notEqual(b.sessionId,b2.sessionId);
  const {conversationId:id}=await trpc(a,"chat.createGroup",{name:"Disposable private MLS group"});
  const {token}=await trpc(a,"chat.createInvite",{conversationId:id});
  assert.ok(token);
  for(const acc of [b,c])assert.equal((await trpc(acc,"chat.joinByInvite",{token})).conversationId,id);
  const group=await db.conversation.findUniqueOrThrow({where:{id},include:{participants:true}});
  assert.equal(group.type,"group");assert.equal(group.isPublic,false);assert.equal(group.spaceId,null);assert.equal(group.participants.filter(p=>p.status==="active").length,3,"actual voluntary membership for three accounts");
  let states=[];
  for(const acc of accounts)states.push(await call(acc,id,{kind:"enroll"}));
  assert.equal(new Set(states.map(state=>state.self.deviceId)).size,4);assert.equal(new Set(states.map(state=>state.fingerprint)).size,4);
  assert.equal(states[1].self.accountUuid,states[2].self.accountUuid);assert.notEqual(states[1].self.bindingPublicKey,states[2].self.bindingPublicKey);assert.notEqual(states[1].self.mlsPublicKey,states[2].self.mlsPublicKey);
  for(let i=0;i<accounts.length;i++)states[i]=await call(accounts[i],id,{kind:"refresh"});
  const roster=selectedIds(states),initialIdentities=states.map(state=>({self:state.self,fingerprint:state.fingerprint}));
  for(const state of states){assert.equal(head(state),null);assert.equal(state.canSend,false);assert.deepEqual(texts(state),[]);assert.equal(state.status.eligibleMembers.length,3);for(const candidate of initialIdentities.filter(item=>item.self.deviceId!==state.self.deviceId)){assert.equal(state.restartCandidates.find(peer=>peer.record.deviceId===candidate.self.deviceId)?.fingerprint,candidate.fingerprint);}}
  const incomplete=initialIdentities.slice(0,3);
  await assert.rejects(call(a,id,{kind:"request",selectedDeviceIds:selectedIds(incomplete),fingerprints:fingerprintsFor(incomplete,states[0]),expectedHead:null}),"a current member account cannot be silently omitted");
  await assert.rejects(call(a,id,{kind:"request",selectedDeviceIds:roster,fingerprints:{...fingerprintsFor(initialIdentities,states[0]),[states[3].self.deviceId]:"A".repeat(43)},expectedHead:null}),"wrong independent device fingerprint refused");
  assert.equal(await db.nativeMlsV3Generation.count({where:{conversationId:id}}),0,"invalid selection did not allocate a group");
  states[0]=await call(a,id,{kind:"request",selectedDeviceIds:roster,fingerprints:fingerprintsFor(initialIdentities,states[0]),expectedHead:null});
  const first=head(states[0]);assert.equal(first.generation,1);assert.equal(states[0].status.state,"pending");assert.equal(states[0].canSend,false);assert.deepEqual(states[0].status.consentedDeviceIds,[]);
  for(let i=1;i<accounts.length;i++){states[i]=await call(accounts[i],id,{kind:"refresh"});assert.deepEqual(head(states[i]),first);assert.deepEqual(states[i].status.roster.map(record=>record.deviceId).sort(),roster);}
  for(let i=1;i<accounts.length;i++){states[i]=await call(accounts[i],id,{kind:"consent",fingerprints:fingerprintsFor(initialIdentities,states[i]),expectedHead:first});assert.equal(states[i].canSend,false);}
  await assert.rejects(call(a,id,{kind:"send",text:oldText,expectedHead:first}),"no plaintext fallback or application send without all selected leaves consenting");
  states[0]=await call(a,id,{kind:"consent",fingerprints:fingerprintsFor(initialIdentities,states[0]),expectedHead:first});
  states=await ready(accounts,id,states);
  const firstApprovals=await db.nativeMlsV3Approval.findMany({where:{conversationId:id,generation:1}});
  for(const action of ["consent","confirm"]) assert.deepEqual(firstApprovals.filter(proof=>proof.action===action).map(proof=>proof.deviceId).sort(),roster,"every leaf independently "+action+"ed");
  assert.equal(await db.nativeMlsV3Package.count({where:{conversationId:id,generation:1,claimedAt:{not:null}}}),3);
  const firstTags=firstApprovals.filter(proof=>proof.action==="confirm").map(proof=>JSON.parse(proof.payload).groupStateTag);
  assert.equal(firstTags.length,4);assert.ok(firstTags.every(tag=>typeof tag==="string"&&/^[A-Za-z0-9_-]{43}$/.test(tag)));assert.equal(new Set(firstTags).size,1,"actual MLS exporter confirmation tag agrees on all four leaves");
  states[0]=await call(a,id,{kind:"send",text:oldText,expectedHead:first});
  for(let i=1;i<accounts.length;i++)states[i]=await call(accounts[i],id,{kind:"refresh"});
  for(const state of states)assert.deepEqual(texts(state),[oldText]);
  states[3]=await call(c,id,{kind:"send",text:oldReply,expectedHead:first});
  for(let i=0;i<3;i++)states[i]=await call(accounts[i],id,{kind:"refresh"});
  for(const state of states)assert.deepEqual(texts(state),[oldText,oldReply]);
  const oldEvents=await db.nativeMlsV3Envelope.findMany({where:{conversationId:id,generation:1},orderBy:{seq:"asc"}});assert.deepEqual(oldEvents.map(event=>event.kind),["commit","application","application"]);
  const heldRead=await prepareRead(c,id,first),removedDevice=states[3].self;
  console.log("Initial true four-leaf MLS group: three independent accounts, two devices on one account, all equivalent decrypted text and individual signed consent/readiness.");

  // Ordinary membership removal must permanently retire this group and deny
  // pending proofs. A removed but still globally enrolled device keeps its
  // original local MLS keys, making the cryptographic test stronger.
  assert.equal((await trpc(a,"chat.removeMember",{conversationId:id,userId:c.ownerId})).removed,true);
  assert.equal((await db.conversationParticipant.findUniqueOrThrow({where:{conversationId_userId:{conversationId:id,userId:c.ownerId}}})).status,"removed");
  assert.equal((await db.nativeMlsV3Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId:id,generation:1}}})).state,"invalidated");
  denied(await post(c,prefix+"execute",heldRead),"removed member's still-unused old read proof");
  await assert.rejects(call(c,id,{kind:"refresh"}),"removed ordinary member cannot obtain native group status");
  const survivors=accounts.slice(0,3),survivorIdentities=initialIdentities.slice(0,3);
  states=states.slice(0,3);
  for(let i=0;i<survivors.length;i++){states[i]=await call(survivors[i],id,{kind:"refresh"});assert.equal(states[i].canSend,false);assert.deepEqual(texts(states[i]),[]);assert.equal(states[i].status.eligibleMembers.length,2);assert.ok(!states[i].restartCandidates.some(candidate=>candidate.record.deviceId===removedDevice.deviceId));}
  await assert.rejects(call(a,id,{kind:"request",selectedDeviceIds:roster,fingerprints:fingerprintsFor(initialIdentities,states[0]),expectedHead:first}),"removed member cannot remain selected");
  const nextRoster=selectedIds(survivorIdentities);
  states[0]=await call(a,id,{kind:"request",selectedDeviceIds:nextRoster,fingerprints:fingerprintsFor(survivorIdentities,states[0]),expectedHead:first});
  const next=head(states[0]);assert.equal(next.generation,2);assert.notEqual(next.groupId,first.groupId);assert.notEqual(next.rosterHash,first.rosterHash);assert.deepEqual(states[0].status.previous,first);assert.deepEqual(states[0].status.consentedDeviceIds,[]);
  for(let i=1;i<survivors.length;i++){states[i]=await call(survivors[i],id,{kind:"refresh"});assert.deepEqual(head(states[i]),next);assert.equal(states[i].canSend,false);}
  for(let i=1;i<survivors.length;i++){states[i]=await call(survivors[i],id,{kind:"consent",fingerprints:fingerprintsFor(survivorIdentities,states[i]),expectedHead:next});assert.equal(states[i].canSend,false);}
  states[0]=await call(a,id,{kind:"consent",fingerprints:fingerprintsFor(survivorIdentities,states[0]),expectedHead:next});states=await ready(survivors,id,states);
  for(const state of states)assert.deepEqual(texts(state),[],"fresh successor does not import former group history");
  const successorApprovals=await db.nativeMlsV3Approval.findMany({where:{conversationId:id,generation:2}});
  for(const action of ["consent","confirm"]) assert.deepEqual(successorApprovals.filter(proof=>proof.action===action).map(proof=>proof.deviceId).sort(),nextRoster);
  const nextTags=successorApprovals.filter(proof=>proof.action==="confirm").map(proof=>JSON.parse(proof.payload).groupStateTag);
  assert.equal(nextTags.length,3);assert.ok(nextTags.every(tag=>typeof tag==="string"&&/^[A-Za-z0-9_-]{43}$/.test(tag)));assert.equal(new Set(nextTags).size,1);assert.notEqual(nextTags[0],firstTags[0],"fresh generation has a distinct MLS exporter confirmation tag");
  states[0]=await call(a,id,{kind:"send",text:newText,expectedHead:next});
  for(let i=1;i<survivors.length;i++)states[i]=await call(survivors[i],id,{kind:"refresh"});
  for(const state of states)assert.deepEqual(texts(state),[newText]);
  states[2]=await call(b2,id,{kind:"send",text:replyText,expectedHead:next});
  for(let i=0;i<2;i++)states[i]=await call(survivors[i],id,{kind:"refresh"});
  const successorEvents=await db.nativeMlsV3Envelope.findMany({where:{conversationId:id,generation:2},orderBy:{seq:"asc"}});assert.deepEqual(successorEvents.map(event=>event.kind),["commit","application","application"]);
  assert.equal(await groupRejectsCipher(c,first,successorEvents[2].bytes),"retained MLS group rejected foreign ciphertext","removed account retains old MLS state but cannot decrypt the successor's genuine ciphertext");
  const payloadDigest=createHash("sha256").update(JSON.stringify({...next,after:0})).digest("base64url");
  denied(await post(c,prefix+"challenge",{expectedOwnerId:c.ownerId,deviceId:removedDevice.deviceId,conversationId:id,action:"read",payloadDigest}),"removed member cannot obtain successor ciphertext even though its account/device remains globally valid");
  for(let i=0;i<survivors.length;i++){await survivors[i].page.reload();states[i]=await call(survivors[i],id,{kind:"refresh"});assert.ok(states[i].canSend&&states[i].locallyVerified);assert.deepEqual(texts(states[i]),[newText,replyText]);}
  const generations=await db.nativeMlsV3Generation.findMany({where:{conversationId:id},orderBy:{generation:"asc"}});
  assert.deepEqual(generations.map(g=>[g.generation,g.state,g.ownerCount,g.leafCount]),[[1,"invalidated",3,4],[2,"active",2,3]]);
  assert.deepEqual(await db.nativeMlsV3Envelope.findMany({where:{conversationId:id,generation:1},orderBy:{seq:"asc"}}),oldEvents);
  assert.equal(await db.message.count({where:{conversationId:id}}),0,"no ordinary messages were created by MLS operations");
  for(const event of [...oldEvents,...successorEvents])for(const opaque of [event.bytes,event.welcome].filter(Boolean))assert.ok(!canaries.some(text=>Buffer.from(opaque,"base64url").includes(Buffer.from(text))),"no plaintext in server encrypted envelopes");
  assert.ok(!requests.some(request=>request.containsCanary),"no encrypted message text in outbound HTTP");assert.deepEqual(unexpected,[],"no external browser request");
  console.log("Native MLS group browser acceptance passed: real voluntary 3-account private group, four independently verified leaves including same-account second device, fresh unanimity, real bidirectional decrypted messages, ordinary membership removal invalidated old generation, fresh successor consent, removed device could not fetch/decrypt new ciphertext, survivors reload, no plaintext transport.");
}

try {
  if (env.NATIVE_MLS_LOCAL_WIDE16_SMOKE === "1") {
    const { runWideGroupAcceptance } = await import("./native-mls-wide-browser.mjs");
    await runWideGroupAcceptance({ env, db, web, account, call, trpc, post, head, texts, fingerprintsFor, selectedIds, suffix, password, canaries, requests, unexpected });
  } else {
    await runBaseGroup();
  }
} finally { await browser.close(); await db.$disconnect(); }
