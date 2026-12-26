// Real V2 native MLS replacement device. Only synthetic accounts and loopback APIs.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
for (const key of ["CI", "E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT"]) assert.equal(env[key], "true");
assert.equal(env.NODE_ENV, "test");
assert.notEqual(env.E2EE_NATIVE_MLS_GROUP_PILOT, "true");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin, dbUrl = new URL(env.DATABASE_URL);
for (const value of [api, web, dbUrl]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(value).hostname));
assert.equal(env.E2EE_NATIVE_MLS_WEB_ORIGIN, web); assert.equal(dbUrl.pathname, "/blabber_test"); assert.equal(dbUrl.username, "blabber");
assert.ok(process.execArgv.some(x => x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({ DATABASE_URL: env.DATABASE_URL });
const browser = await chromium.launch({ headless: true, ...(env.NATIVE_MLS_CHROMIUM_PATH ? { executablePath: env.NATIVE_MLS_CHROMIUM_PATH } : {}), args: ["--disable-gpu", "--disable-dev-shm-usage", "--no-sandbox"] });
const suffix = randomBytes(4).toString("hex"), password = "Disposable-native-replacement-test1234";
const oldText = "Native old device message " + suffix, newText = "Native replacement device message " + suffix, replyText = "Native retained peer reply " + suffix;
const canaries = [oldText, newText, replyText], unexpected = [], requests = [], rejected = [];
const devicePrefix = "/api/secure-messages/mls/device/", prefix = "/api/secure-messages/mls/conversation-v2/";
let sdkPath;

async function account(label, existing) {
  const context = await browser.newContext({ serviceWorkers: "block" }), deviceRequests = existing?.deviceRequests ?? [];
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url()), body = request.postData() ?? "";
    if (![api, web].includes(url.origin)) { unexpected.push(url.origin); return route.abort(); }
    if (url.origin === web && url.pathname.endsWith("/corecrypto.js")) sdkPath = url.pathname + url.search;
    if (url.origin === api && request.method() === "POST" && url.pathname.startsWith(devicePrefix)) deviceRequests.push(Date.now());
    requests.push({ containsCanary: canaries.some(text => body.includes(text) || request.url().includes(encodeURIComponent(text))) });
    return route.continue();
  });
  const page = await context.newPage();
  page.on("response", response => { const url = new URL(response.url()); if (url.origin === api && url.pathname.startsWith("/api/secure-messages/mls/") && response.status() >= 400) rejected.push({ path: url.pathname, status: response.status() }); });
  await page.goto(web + "/native-mls-browser-acceptance.local.html"); assert.equal(await page.evaluate(() => location.origin), web);
  const email = existing?.email ?? (label + "-" + suffix + "@example.test");
  const session = await page.evaluate(async ({ api, label, suffix, password, email, existing }) => {
    const response = await fetch(api + "/api/auth/" + (existing ? "sign-in/email" : "sign-up/email"), { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(existing ? { email, password } : { name: "Replacement " + label, email, username: label + "_" + suffix, password }) });
    const result = await response.json(); if (!response.ok || !result.user?.id) throw Error("Synthetic account authentication failed: " + response.status);
    const session = await fetch(api + "/api/auth/get-session", { credentials: "include", cache: "no-store" }).then(response => response.json());
    if (session?.user?.id !== result.user.id || !session.session?.id) throw Error("Missing real authenticated session");
    return { ownerId: session.user.id, sessionId: session.session.id };
  }, { api, label, suffix, password, email, existing: Boolean(existing) });
  return { ...session, label, email, page, context, deviceRequests };
}
async function pace(acc) {
  const recent = acc.deviceRequests.filter(t => t > Date.now() - 60_000);
  if (recent.length >= 26) { console.log("Waiting for the local device proof rate budget to refill."); await delay(Math.max(0, recent[0] + 61_000 - Date.now())); }
}
async function call(acc, conversationId, action) {
  await pace(acc);
  try { return await acc.page.evaluate(async ({ ownerId, conversationId, action }) => { const { nativeDm } = await import("/src/lib/e2ee/native-dm.ts"); return nativeDm(ownerId, conversationId, action); }, { ownerId: acc.ownerId, conversationId, action }); }
  catch (error) { throw Error("Native replacement " + action.kind + " failed: " + String(error?.message ?? error).slice(0, 300) + ", latest rejected operation statuses " + JSON.stringify(rejected.slice(-3))); }
}
async function post(acc, path, body) {
  if(path.startsWith(devicePrefix)) await pace(acc);
  return acc.page.evaluate(async ({ api, path, body }) => { const response = await fetch(api + path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; }, { api, path, body });
}
async function canonicalDm(a,b) { const result=await post(a,"/trpc/chat.createDm",{userId:b.ownerId}); assert.equal(result.status,200); assert.equal(result.body.result.data.requestPending,false); return result.body.result.data.conversationId; }
function head(snapshot) { return snapshot.status.restartFrom; }
function texts(snapshot) { return snapshot.messages.map(msg => msg.text); }
function member(snapshot, deviceId) { return snapshot.peers.find(peer => peer.record.deviceId === deviceId); }
function denied(response, description) { assert.ok([400,403,404,409].includes(response.status),description+": status "+response.status); }
async function ready(a,b,id,A,B) {
  let delayedPackage=false;
  for(let i=0;i<8;i++){
    B=await call(b,id,{kind:"refresh"});
    if(head(B)?.generation===2&&B.status.hasPackage&&!delayedPackage){
      // Regression: the Wire JS duration is milliseconds. Waiting longer
      // than the former unintended 3.6-second lifetime must still succeed;
      // the backend's tighter admission expiry remains fully enforced.
      delayedPackage=true;await delay(5_100);
      console.log("Deliberately delayed successor KeyPackage admission beyond the former 3.6-second bug.");
    }
    A=await call(a,id,{kind:"refresh"});
    const summarize=state=>({state:state.status.state,consent:state.status.consentedDeviceIds.length,confirm:state.status.confirmedDeviceIds.length,package:state.status.hasPackage,localBlocked:state.locallyBlocked,transitionPending:state.transitionPending,verified:state.locallyVerified,send:state.canSend});
    console.log("Generation "+head(A)?.generation+" round "+i+": "+JSON.stringify([summarize(A),summarize(B)]));
    if(A.canSend&&B.canSend)break;
  }
  if(!A.canSend||!B.canSend) console.log("Latest native API rejections: "+JSON.stringify(rejected.slice(-15)));
  for(const snapshot of [A,B]){assert.equal(snapshot.status.state,"active");assert.ok(snapshot.canSend&&snapshot.locallyVerified);}
  assert.deepEqual(head(A),head(B));if(head(A)?.generation===2)assert.ok(delayedPackage,"successor admission must include the explicit expiry regression delay");return [A,B];
}
async function prepareRead(acc,id,scope) {
  await pace(acc);
  return acc.page.evaluate(async ({api,ownerId,id,scope})=>{
    const {withNativeDevice,base64url}=await import("/src/lib/e2ee/native-dm-device.mjs");
    async function request(path,body){const response=await fetch(api+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!response.ok)throw Error("Proof preparation failed "+response.status);return response.json();}
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("/api/secure-messages/mls/device/challenge",body),complete:body=>request("/api/secure-messages/mls/device/complete",body)},async device=>{
      const payload=JSON.stringify({...scope,after:0}),payloadDigest=base64url(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(payload))));
      const selectors={expectedOwnerId:ownerId,deviceId:device.identity.deviceId,conversationId:id,action:"read",payloadDigest};
      const offer=await request("/api/secure-messages/mls/conversation-v2/challenge",selectors);
      return {...selectors,challengeId:offer.challengeId,signature:await device.signOperation(offer,"read",id,payloadDigest,2),payload};
    });
  },{api,ownerId:acc.ownerId,id,scope});
}
async function beginRetainedOldGroupProbe(acc,scope){
  await pace(acc);assert.ok(sdkPath);
  // Hold a real, already-authenticated old local MLS engine *inside* its
  // supported callback while another browser revokes its key. Never clone or
  // export the engine/keys. Supply only later ciphertext to the waiting callback.
  const probe=acc.page.evaluate(async ({api,ownerId,groupId,sdkPath})=>{
    const {withNativeDevice,decodeBytes}=await import("/src/lib/e2ee/native-dm-device.mjs"),Wire=await import(sdkPath);
    async function request(path,body){const response=await fetch(api+"/api/secure-messages/mls/device/"+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!response.ok)throw Error("Old device proof failed "+response.status);return response.json();}
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("challenge",body),complete:body=>request("complete",body)},async device=>{
      const oldId=await Wire.ConversationId.create(new TextEncoder().encode(groupId));
      if(!await device.engine.conversationExists(oldId))throw Error("Expected actual retained old group state");
      try{
        const bytes=await new Promise(resolve=>{globalThis.__replacementFixtureCipher=resolve;});
        try{await device.engine.transaction(ctx=>ctx.decryptMessage(oldId,decodeBytes(bytes)));return "unexpected decryption";}
        catch{return "revoked device retained old group but rejected new ciphertext";}
      }finally{delete globalThis.__replacementFixtureCipher;}
    });
  },{api,ownerId:acc.ownerId,groupId:scope.groupId,sdkPath});
  // If the enclosing browser fixture fails before releasing this promise,
  // browser.close() will terminate it, not leave an unhandled rejection.
  probe.catch(()=>{});
  await acc.page.waitForFunction(()=>typeof globalThis.__replacementFixtureCipher==="function",{},{timeout:30000});
  return async bytes=>{await acc.page.evaluate(bytes=>globalThis.__replacementFixtureCipher(bytes),bytes);return probe;};
}
async function newGroupCannotDecryptOld(acc,scope,bytes){
  await pace(acc);assert.ok(sdkPath);
  return acc.page.evaluate(async ({api,ownerId,groupId,bytes,sdkPath})=>{
    const {withNativeDevice,decodeBytes}=await import("/src/lib/e2ee/native-dm-device.mjs"),Wire=await import(sdkPath);
    async function request(path,body){const response=await fetch(api+"/api/secure-messages/mls/device/"+path,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});if(!response.ok)throw Error("Replacement device proof failed "+response.status);return response.json();}
    return withNativeDevice({mode:"check",ownerId,challenge:body=>request("challenge",body),complete:body=>request("complete",body)},async device=>{
      const newId=await Wire.ConversationId.create(new TextEncoder().encode(groupId));if(!await device.engine.conversationExists(newId))throw Error("Expected actual replacement MLS group");
      try{await device.engine.transaction(ctx=>ctx.decryptMessage(newId,decodeBytes(bytes)));return "unexpected decryption";}
      catch{return "new device group rejected old ciphertext";}
    });
  },{api,ownerId:acc.ownerId,groupId:scope.groupId,bytes,sdkPath});
}

try{
  const old=await account("replaceold"),peer=await account("replacepeer");
  const id=await canonicalDm(old,peer);assert.equal(await canonicalDm(peer,old),id);
  let A=await call(old,id,{kind:"enroll"}),B=await call(peer,id,{kind:"enroll"});
  const oldDevice=A.self,oldFingerprint=A.fingerprint,peerDevice=B.self,peerFingerprint=B.fingerprint;
  A=await call(old,id,{kind:"refresh"});assert.equal(member(A,peerDevice.deviceId)?.fingerprint,peerFingerprint);
  A=await call(old,id,{kind:"request",peerDeviceId:peerDevice.deviceId,fingerprint:peerFingerprint,expectedHead:null});
  const first=head(A);assert.equal(first.generation,1);
  B=await call(peer,id,{kind:"refresh"});assert.equal(member(B,oldDevice.deviceId)?.fingerprint,oldFingerprint);
  B=await call(peer,id,{kind:"consent",peerDeviceId:oldDevice.deviceId,fingerprint:oldFingerprint,expectedHead:first});
  A=await call(old,id,{kind:"consent",peerDeviceId:peerDevice.deviceId,fingerprint:peerFingerprint,expectedHead:first});[A,B]=await ready(old,peer,id,A,B);
  A=await call(old,id,{kind:"send",text:oldText,expectedHead:first});B=await call(peer,id,{kind:"refresh"});assert.deepEqual(texts(A),[oldText]);assert.deepEqual(texts(B),[oldText]);
  const oldEvents=await db.nativeMlsDmV2Envelope.findMany({where:{conversationId:id,generation:1},orderBy:{seq:"asc"}});
  assert.deepEqual(oldEvents.map(event=>event.kind),["commit","application"]);
  const heldRead=await prepareRead(old,id,first),retainedProbe=await beginRetainedOldGroupProbe(old,first);
  console.log("Initial paired device retained real MLS group and an unspent read proof.");

  const replacement=await account("replacement",old);assert.equal(replacement.ownerId,old.ownerId);assert.notEqual(replacement.sessionId,old.sessionId);
  // Age this disposable test session only, so actual production step-up code is exercised.
  await db.session.update({where:{id:replacement.sessionId,userId:replacement.ownerId},data:{createdAt:new Date(Date.now()-11*60_000)}});
  const revoke={expectedOwnerId:old.ownerId,deviceId:oldDevice.deviceId};
  await assert.rejects(call(replacement,id,{kind:"refresh"}),"login alone may not restore a native device");
  const staleRevoke=await post(replacement,devicePrefix+"revoke",revoke);assert.equal(staleRevoke.status,403);assert.equal(staleRevoke.body.error,"step_up_required");
  assert.equal((await db.nativeMlsDevice.findUniqueOrThrow({where:{id:oldDevice.deviceId}})).revokedAt,null);
  const wrongStepUp=await post(replacement,"/trpc/account.stepUp",{method:"password",secret:"wrong-disposable-password"});assert.equal(wrongStepUp.status,403);
  const confirmed=await post(replacement,"/trpc/account.stepUp",{method:"password",secret:password});assert.equal(confirmed.status,200);assert.equal(confirmed.body.result.data.confirmed,true);assert.equal(confirmed.body.result.data.via,"grant");
  const foreign=await post(peer,devicePrefix+"revoke",revoke);assert.equal(foreign.status,403,"unrelated account cannot revoke another owner's device");
  const revoked=await post(replacement,devicePrefix+"revoke",revoke);assert.equal(revoked.status,200);assert.deepEqual(revoked.body,{revoked:true});
  assert.ok((await db.nativeMlsDevice.findUniqueOrThrow({where:{id:oldDevice.deviceId}})).revokedAt);
  assert.equal((await db.nativeMlsDmV2Generation.findUniqueOrThrow({where:{conversationId_generation:{conversationId:id,generation:1}}})).state,"invalidated");
  denied(await post(old,prefix+"execute",heldRead),"formerly unused old signed read proof is now revoked");
  denied(await post(old,devicePrefix+"challenge",{expectedOwnerId:old.ownerId,deviceId:oldDevice.deviceId,operation:"check"}),"revoked device cannot receive fresh PoP challenge");
  console.log("Actual password step-up required before revocation; old encryption admission and pending read proof revoked.");

  let N=await call(replacement,id,{kind:"enroll"});const newDevice=N.self,newFingerprint=N.fingerprint;
  assert.equal(newDevice.expectedOwnerId,oldDevice.expectedOwnerId);assert.equal(newDevice.accountUuid,oldDevice.accountUuid);
  assert.notEqual(newDevice.deviceId,oldDevice.deviceId);assert.notEqual(newDevice.bindingPublicKey,oldDevice.bindingPublicKey);assert.notEqual(newDevice.mlsPublicKey,oldDevice.mlsPublicKey);assert.notEqual(newFingerprint,oldFingerprint);
  assert.deepEqual(head(N),first);assert.equal(N.canSend,false);assert.deepEqual(texts(N),[]);
  B=await call(peer,id,{kind:"refresh"});assert.equal(B.canSend,false);assert.deepEqual(texts(B),[]);assert.ok(!B.restartCandidates.some(candidate=>candidate.record.deviceId===oldDevice.deviceId));
  assert.equal(N.restartCandidates.find(candidate=>candidate.record.deviceId===peerDevice.deviceId)?.fingerprint,peerFingerprint);
  N=await call(replacement,id,{kind:"request",peerDeviceId:peerDevice.deviceId,fingerprint:peerFingerprint,expectedHead:first});const next=head(N);
  assert.equal(next.generation,2);assert.notEqual(next.groupId,first.groupId);assert.notEqual(next.rosterHash,first.rosterHash);assert.deepEqual(N.status.previous,first);
  assert.deepEqual(N.status.consentedDeviceIds,[]);assert.equal(N.canSend,false);assert.deepEqual(texts(N),[]);
  B=await call(peer,id,{kind:"refresh"});assert.equal(member(B,newDevice.deviceId)?.fingerprint,newFingerprint);assert.ok(!B.status.roster.some(member=>member.deviceId===oldDevice.deviceId));
  await assert.rejects(call(peer,id,{kind:"consent",peerDeviceId:newDevice.deviceId,fingerprint:oldFingerprint,expectedHead:next}),"old identity pin cannot approve the replacement key");
  B=await call(peer,id,{kind:"refresh"});assert.deepEqual(B.status.consentedDeviceIds,[]);assert.equal(B.canSend,false);
  B=await call(peer,id,{kind:"consent",peerDeviceId:newDevice.deviceId,fingerprint:newFingerprint,expectedHead:next});assert.equal(B.canSend,false);
  N=await call(replacement,id,{kind:"consent",peerDeviceId:peerDevice.deviceId,fingerprint:peerFingerprint,expectedHead:next});[N,B]=await ready(replacement,peer,id,N,B);
  assert.deepEqual(texts(N),[]);assert.deepEqual(texts(B),[]);
  assert.equal(await newGroupCannotDecryptOld(replacement,next,oldEvents[1].bytes),"new device group rejected old ciphertext");
  N=await call(replacement,id,{kind:"send",text:newText,expectedHead:next});B=await call(peer,id,{kind:"refresh"});assert.deepEqual(texts(N),[newText]);assert.deepEqual(texts(B),[newText]);
  B=await call(peer,id,{kind:"send",text:replyText,expectedHead:next});
  const successorEvents=await db.nativeMlsDmV2Envelope.findMany({where:{conversationId:id,generation:2},orderBy:{seq:"asc"}});
  assert.deepEqual(successorEvents.map(event=>event.kind),["commit","application","application"]);
  assert.equal(await retainedProbe(successorEvents[2].bytes),"revoked device retained old group but rejected new ciphertext");
  const raw=JSON.stringify({...next,after:0}),payloadDigest=createHash("sha256").update(raw).digest("base64url");
  denied(await post(old,prefix+"challenge",{expectedOwnerId:old.ownerId,deviceId:oldDevice.deviceId,conversationId:id,action:"read",payloadDigest}),"revoked old device cannot fetch current ciphertext");
  await assert.rejects(call(old,id,{kind:"refresh"}),"revoked old browser cannot authenticate or reopen a conversation");
  await replacement.page.reload();N=await call(replacement,id,{kind:"refresh"});await peer.page.reload();B=await call(peer,id,{kind:"refresh"});
  for(const state of [N,B]){assert.ok(state.canSend&&state.locallyVerified);assert.deepEqual(texts(state),[newText,replyText]);assert.deepEqual(head(state),next);}
  console.log("Both cryptographic boundaries passed: replacement cannot decrypt old ciphertext, revoked browser retaining old keys cannot decrypt new ciphertext.");

  const generations=await db.nativeMlsDmV2Generation.findMany({where:{conversationId:id},orderBy:{generation:"asc"}});
  assert.deepEqual(generations.map(group=>[group.generation,group.state]),[[1,"invalidated"],[2,"active"]]);
  assert.deepEqual(await db.nativeMlsDmV2Envelope.findMany({where:{conversationId:id,generation:1},orderBy:{seq:"asc"}}),oldEvents);
  assert.equal(await db.message.count({where:{conversationId:id}}),0,"no ordinary plaintext message created");
  for(const event of [...oldEvents,...successorEvents])for(const opaque of [event.bytes,event.welcome].filter(Boolean))assert.ok(!canaries.some(text=>Buffer.from(opaque,"base64url").includes(Buffer.from(text))),"no plaintext in server encrypted envelopes");
  assert.ok(!requests.some(request=>request.containsCanary),"no encrypted message text in outbound HTTP");assert.deepEqual(unexpected,[],"no external browser request");
  console.log("Native MLS replacement device browser acceptance passed: step-up revocation, actual new binding and MLS keys, independent replacement verification, fresh generation, old messages absent, revoked device cannot fetch/decrypt new ciphertext, real successor messages both ways and reload.");
}finally{await browser.close();await db.$disconnect();}
