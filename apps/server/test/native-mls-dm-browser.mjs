// Browser acceptance of the unmounted native MLS candidate transport.
// Requires a fresh migrated localhost-only API and Vite frontend. This
// exercises the actual client state machine, not a mock cryptographic engine.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
assert.equal(env.CI,"true");
assert.equal(env.NODE_ENV,"test");
assert.equal(env.E2EE_NATIVE_MLS_DEVICE_PILOT,"true");
assert.equal(env.E2EE_NATIVE_MLS_DM_PILOT,"true");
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
const unexpected=[];
const requests=[];
const statuses=[];
const dropPackageAck = env.NATIVE_MLS_LOCAL_DROP_PACKAGE_ACK === "1";
const packageAttempts = [];
let droppedPackage = false;
const blank = web+"/native-mls-browser-acceptance.local.html";
async function makeAccount(label) {
  const context=await browser.newContext({serviceWorkers:"block"});
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(![web,api].includes(url.origin)){unexpected.push(url.origin);return route.abort();}
    if(url.origin===api&&route.request().method()==="POST"){
      const body=route.request().postData()??"";
      requests.push({path:url.pathname,containsCanary:body.includes(firstText)||body.includes(secondText)});
      if (dropPackageAck && url.pathname === "/api/secure-messages/mls/conversation/execute") {
        const operation = JSON.parse(body);
        if (operation.action === "publishPackage") {
          packageAttempts.push({payload:operation.payload,payloadDigest:operation.payloadDigest});
          if (!droppedPackage) {
            // Execute the real browser-origin request against Fastify and wait for
            // its successful response, then simulate losing ONLY the ACK.
            const response = await route.fetch({maxRedirects:0});
            assert.equal(response.status(),200,"the real server accepted the package publication");
            assert.deepEqual(await response.json(),{published:true});
            droppedPackage = true;
            return route.abort("connectionreset");
          }
        }
      }
    }
    return route.continue();
  });
  const page=await context.newPage();
  page.on("response",response=>{
    const url=new URL(response.url());if(url.origin!==api||!url.pathname.startsWith("/api/secure-messages/mls/"))return;
    if(response.status()>=400)statuses.push({path:url.pathname,status:response.status()});
  });
  page.on("requestfailed",request=>{const url=new URL(request.url());console.log("browser request failed",url.origin,url.pathname,request.failure()?.errorText);});
  page.on("console",message=>{if(message.type()==="error")console.log("browser console error",message.text().replace(/\?[^\s]+/g,"?[redacted]").slice(0,250));});
  await page.goto(blank);
  assert.equal(await page.evaluate(()=>location.origin),web);
  const account=await page.evaluate(async ({api,label,suffix})=>{
    const response=await fetch(api+"/api/auth/sign-up/email",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({name:"Native "+label,email:label+"-"+suffix+"@example.test",username:label+"_"+suffix,password:"Disposable-native-browser-test1234"})});
    const body=await response.json();if(!response.ok||!body.user?.id)throw Error("Local signup failed: "+response.status+" "+(body.code??""));
    return {ownerId:body.user.id};
  },{api,label,suffix});
  return {...account,page,context};
}
async function dm(account,peerId){
  return account.page.evaluate(async ({api,peerId})=>{
    const response=await fetch(api+"/trpc/chat.createDm",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:peerId})});
    const data=await response.json();if(!response.ok||typeof data.result?.data?.conversationId!=="string")throw Error("Local DM create failed: "+response.status+" "+(data.error?.message??""));
    return data.result.data;
  },{api,peerId});
}
async function call(account,conversationId,action){
  try {
    return await account.page.evaluate(async ({ownerId,conversationId,action})=>{
      const {nativeDm}=await import("/src/lib/e2ee/native-dm.ts");
      return nativeDm(ownerId,conversationId,action);
    },{ownerId:account.ownerId,conversationId,action});
  }catch(error){throw new Error("Native browser "+action.kind+" failed: "+String(error?.message??error).slice(0,350)+", latest rejected operation statuses "+JSON.stringify(statuses.slice(-3)));}
}
function state(snapshot,label){console.log(label+": "+snapshot.status.state+", canSend="+snapshot.canSend);}
let a,b,conversationId;
try{
  a=await makeAccount("nativealice");b=await makeAccount("nativebob");
  const thread=await dm(a,b.ownerId);conversationId=thread.conversationId;
  assert.equal(thread.requestPending,false);
  assert.equal((await dm(b,a.ownerId)).conversationId,conversationId,"canonical DM shared by both accounts");
  let A=await call(a,conversationId,{kind:"enroll"});state(A,"Alice enrolled");
  let B=await call(b,conversationId,{kind:"enroll"});state(B,"Bob enrolled");
  assert.notEqual(A.self.deviceId,B.self.deviceId);assert.notEqual(A.fingerprint,B.fingerprint);
  A=await call(a,conversationId,{kind:"refresh"});
  assert.equal(A.peers.find(p=>p.record.deviceId===B.self.deviceId)?.fingerprint,B.fingerprint,"compare independently displayed fingerprints");
  await assert.rejects(call(a,conversationId,{kind:"request",peerDeviceId:B.self.deviceId,fingerprint:"wrong-fingerprint"}));
  assert.equal((await call(a,conversationId,{kind:"refresh"})).status.state,"unrequested","incorrect fingerprint did not establish the pair");
  A=await call(a,conversationId,{kind:"request",peerDeviceId:B.self.deviceId,fingerprint:B.fingerprint});state(A,"Alice requested");
  assert.equal(A.status.state,"pending");
  assert.equal(A.canSend,false);
  const peerB=B.self, fpB=B.fingerprint, peerA=A.self,fpA=A.fingerprint;
  await assert.rejects(call(a,conversationId,{kind:"send",text:firstText}));
  B=await call(b,conversationId,{kind:"refresh"});
  assert.equal(B.peers.find(p=>p.record.deviceId===peerA.deviceId)?.fingerprint,fpA);
  B=await call(b,conversationId,{kind:"consent",peerDeviceId:peerA.deviceId,fingerprint:fpA});state(B,"Bob consented");
  assert.equal(B.canSend,false);
  A=await call(a,conversationId,{kind:"consent",peerDeviceId:peerB.deviceId,fingerprint:fpB});state(A,"Alice consented");
  assert.equal(A.canSend,false);
  let claimedPackage;
  if (dropPackageAck) {
    await assert.rejects(call(b,conversationId,{kind:"refresh"}),"the non-coordinator did not receive the successful KeyPackage publication ACK");
    assert.ok(droppedPackage);
    assert.equal(packageAttempts.length,1);
    // The coordinator deliberately gets ahead before the interrupted peer retries.
    A=await call(a,conversationId,{kind:"refresh"});
    assert.equal(A.status.state,"quarantined");
    assert.equal(A.canSend,false);
    claimedPackage=await db.nativeMlsDmPackage.findFirstOrThrow({where:{conversationId}});
    assert.ok(claimedPackage.claimedAt);
    assert.equal(await db.nativeMlsDmEnvelope.count({where:{conversationId}}),1);
    await b.page.reload();
  }
  for(let i=0;i<8;i++){
    B=await call(b,conversationId,{kind:"refresh"});state(B,"Bob refresh "+i);
    A=await call(a,conversationId,{kind:"refresh"});state(A,"Alice refresh "+i);
    if(A.status.state==="active"&&A.canSend&&B.status.state==="active"&&B.canSend)break;
  }
  assert.equal(A.status.state,"active");assert.equal(B.status.state,"active");
  assert.ok(A.canSend&&B.canSend&&A.locallyVerified&&B.locallyVerified);
  if (dropPackageAck) {
    assert.deepEqual(packageAttempts,[packageAttempts[0],packageAttempts[0]],"the peer retried the same exact authenticated package after reload");
    const after=await db.nativeMlsDmPackage.findMany({where:{conversationId}});
    assert.deepEqual(after,[claimedPackage],"historical acknowledgement did not reissue, extend, or replace the consumed package");
    assert.equal(await db.nativeMlsDmEnvelope.count({where:{conversationId}}),1,"the original commit was not duplicated");
    console.log("Lost KeyPackage publication ACK: real response dropped, coordinator committed, exact historical retry after reload acknowledged without replacement or expiry extension.");
  }
  A=await call(a,conversationId,{kind:"send",text:firstText});
  assert.ok(A.messages.some(message=>message.text===firstText));
  B=await call(b,conversationId,{kind:"refresh"});
  assert.ok(B.messages.some(message=>message.text===firstText&&message.deviceId===peerA.deviceId),"Bob decrypts Alice's real message");
  B=await call(b,conversationId,{kind:"send",text:secondText});
  A=await call(a,conversationId,{kind:"refresh"});
  assert.ok(A.messages.some(message=>message.text===secondText&&message.deviceId===peerB.deviceId),"Alice decrypts Bob's real response");
  await b.page.reload();
  B=await call(b,conversationId,{kind:"refresh"});
  assert.ok(B.canSend&&B.messages.some(message=>message.text===firstText)&&B.messages.some(message=>message.text===secondText),"Reload restores verified encrypted local history");
  const events=await db.nativeMlsDmEnvelope.findMany({where:{conversationId},select:{seq:true,kind:true,bytes:true,welcome:true},orderBy:{seq:"asc"}});
  assert.deepEqual(events.map(event=>event.kind),["commit","application","application"]);
  for(const event of events)for(const bytes of [event.bytes,event.welcome].filter(Boolean)){
    const decoded=Buffer.from(bytes,"base64url");
    assert.ok(!decoded.includes(Buffer.from(firstText))&&!decoded.includes(Buffer.from(secondText)),"no plaintext in server ciphertext or Welcome");
  }
  assert.equal(await db.message.count({where:{conversationId}}),0,"the ordinary message table does not receive encrypted text");
  assert.ok(!requests.some(request=>request.containsCanary),"no plaintext message in any outbound HTTP request");
  assert.deepEqual(unexpected,[],"no external browser request");
  console.log("Native MLS two-browser candidate: verified independent device fingerprints, consent+activation, encrypted Alice→Bob and Bob→Alice, reload, ciphertext-only server envelopes, no plaintext request.");
}finally{
  await browser.close();await db.$disconnect();
}
