// Real browser MLS + maintained file-WASM + mounted Fastify + Better Auth +
// disposable PostgreSQL + synthetic local private storage. No external host.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chromium } from "@playwright/test";
import { createPrismaClient } from "@blabber/db";
const env=process.env;
for(const flag of ["CI","E2EE_NATIVE_MLS_DEVICE_PILOT","E2EE_NATIVE_MLS_DM_PILOT","E2EE_NATIVE_MLS_DM_RESTART_PILOT","E2EE_NATIVE_MLS_MEDIA_PILOT","VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT","VITE_E2EE_NATIVE_MLS_MEDIA_PILOT"])assert.equal(env[flag],"true");
assert.equal(env.NODE_ENV,"test");assert.equal(env.NATIVE_MLS_LOCAL_MEDIA_SMOKE,"1");assert.equal(env.S3_ENDPOINT,"http://127.0.0.1:38349");
const api=new URL(env.BETTER_AUTH_URL).origin,web=new URL(env.CORS_ORIGIN).origin,dbUrl=new URL(env.DATABASE_URL);
for(const target of [api,web,dbUrl])assert.ok(["localhost","127.0.0.1"].includes(new URL(target).hostname));assert.equal(dbUrl.pathname,"/blabber_test");assert.equal(dbUrl.username,"blabber");
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const db=createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const browser=await chromium.launch({executablePath:env.NATIVE_MLS_CHROMIUM_PATH,headless:true,args:["--disable-gpu","--disable-dev-shm-usage","--no-sandbox"]});
const suffix=randomBytes(4).toString("hex"),name="private-artwork-"+suffix+".svg",mime="image/svg+xml",body="<svg>Opaque native attachment canary "+suffix+"</svg>";
const canaries=[name,mime,body],outside=[],leaks=[],statuses=[],uploads=[];
const prefix="/api/secure-messages/mls/",blank=web+"/native-mls-browser-acceptance.local.html";
async function account(label){
  const context=await browser.newContext({serviceWorkers:"block"});await context.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());if(![web,api].includes(url.origin)){outside.push(true);return route.abort();}
    if(url.origin===api){const data=req.postDataBuffer()??Buffer.alloc(0);const observed=data.toString("utf8")+JSON.stringify(req.headers())+req.url();
      if(canaries.some(marker=>observed.includes(marker)))leaks.push(url.pathname);
      if(url.pathname===prefix+"media-v2/upload")uploads.push({opaque:req.headers()["content-type"]==="application/octet-stream",length:data.length});}
    return route.continue();
  });
  const page=await context.newPage();page.on("response",response=>{const url=new URL(response.url());if(url.origin===api&&url.pathname.startsWith(prefix)&&response.status()>=400)statuses.push([url.pathname,response.status()]);});
  await page.goto(blank);
  const ownerId=await page.evaluate(async({api,label,suffix})=>{
    const result=await fetch(api+"/api/auth/sign-up/email",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Native media "+label,email:label+"-"+suffix+"@example.test",username:label+"_"+suffix,password:"Disposable-native-media-test1234"})});
    const data=await result.json();if(!result.ok||!data.user?.id)throw Error("Synthetic signup failed: "+result.status+" "+String(data.code??"").slice(0,100));return data.user.id;
  },{api,label,suffix});return {context,page,ownerId};
}
async function dm(a,peerId){return a.page.evaluate(async({api,peerId})=>{const r=await fetch(api+"/trpc/chat.createDm",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:peerId})});const data=await r.json();if(!r.ok||!data.result?.data?.conversationId)throw Error("Synthetic DM failed");return data.result.data.conversationId;},{api,peerId});}
async function call(a,conversationId,action){
  try{return await a.page.evaluate(async({ownerId,conversationId,action,name,mime,body})=>{
    const {nativeDm}=await import("/src/lib/e2ee/native-dm.ts");
    const actual=action.kind==="sendAttachment"?{...action,file:new File([body],name,{type:mime})}:action;
    const result=await nativeDm(ownerId,conversationId,actual);
    const {download,...safe}=result;
    return {...safe,...(download?{download:{name:download.name,type:download.blob.type,contentMatches:(await download.blob.text())===body}}:{})};
  },{ownerId:a.ownerId,conversationId,action,name,mime,body});}
  catch(error){throw new Error("Native media browser "+action.kind+" failed: "+String(error?.message??error).slice(0,200)+", statuses "+JSON.stringify(statuses.slice(-3)));}
}
let a,b,conversationId;
try{
  a=await account("filealice");b=await account("filebob");conversationId=await dm(a,b.ownerId);assert.equal(await dm(b,a.ownerId),conversationId);
  let A=await call(a,conversationId,{kind:"enroll"}),B=await call(b,conversationId,{kind:"enroll"});
  const fpA=A.fingerprint,fpB=B.fingerprint;
  A=await call(a,conversationId,{kind:"refresh"});assert.equal(A.peers.find(p=>p.record.deviceId===B.self.deviceId)?.fingerprint,fpB);
  A=await call(a,conversationId,{kind:"request",peerDeviceId:B.self.deviceId,fingerprint:fpB,expectedHead:null});
  const head=A.status.restartFrom;assert.ok(head);
  B=await call(b,conversationId,{kind:"refresh"});assert.equal(B.peers.find(p=>p.record.deviceId===A.self.deviceId)?.fingerprint,fpA);
  A=await call(a,conversationId,{kind:"consent",peerDeviceId:B.self.deviceId,fingerprint:fpB,expectedHead:head});
  B=await call(b,conversationId,{kind:"consent",peerDeviceId:A.self.deviceId,fingerprint:fpA,expectedHead:head});
  for(let n=0;n<6;n++){B=await call(b,conversationId,{kind:"refresh"});A=await call(a,conversationId,{kind:"refresh"});if(A.canSend&&B.canSend)break;}
  assert.ok(A.canSend&&B.canSend&&A.locallyVerified&&B.locallyVerified);
  A=await call(a,conversationId,{kind:"sendAttachment",expectedHead:head});
  assert.deepEqual(A.messages.map(m=>m.attachment),[{name,size:Buffer.byteLength(body)}]);
  B=await call(b,conversationId,{kind:"refresh"});assert.deepEqual(B.messages.map(m=>m.attachment),[{name,size:Buffer.byteLength(body)}]);
  assert.equal(JSON.stringify(B.messages).includes("encryption"),false);assert.equal(JSON.stringify(B.messages).includes(mime),false);
  const seq=B.messages[0].seq;const restored=await call(b,conversationId,{kind:"downloadAttachment",seq,expectedHead:head});
  assert.deepEqual(restored.download,{name,type:"application/octet-stream",contentMatches:true});
  // Reopen the recipient browser document and its durable encrypted journal.
  await b.page.reload();B=await call(b,conversationId,{kind:"refresh"});assert.deepEqual(B.messages.map(m=>m.attachment),[{name,size:Buffer.byteLength(body)}]);
  assert.deepEqual((await call(b,conversationId,{kind:"downloadAttachment",seq,expectedHead:head})).download,{name,type:"application/octet-stream",contentMatches:true});
  const rows=await db.nativeMlsMediaObject.findMany({where:{conversationId}}),events=await db.nativeMlsDmV2Envelope.findMany({where:{conversationId,kind:"application"}});
  assert.equal(rows.length,1);assert.equal(rows[0].state,"attached");assert.equal(events.length,1);assert.deepEqual(events[0].attachmentIds,[rows[0].id]);
  for(const marker of canaries){assert.equal(JSON.stringify(rows).includes(marker),false);assert.equal(Buffer.from(events[0].bytes,"base64url").includes(Buffer.from(marker)),false);}
  assert.equal(await db.message.count({where:{conversationId}}),0);assert.deepEqual(uploads,[{opaque:true,length:Buffer.byteLength(body)}]);assert.deepEqual(leaks,[]);assert.deepEqual(outside,[]);
  // Actual signed generation restart on the same pair must retire the old
  // attached object. New/old scope checks prevent the old file from opening.
  A=await call(a,conversationId,{kind:"request",peerDeviceId:B.self.deviceId,fingerprint:fpB,expectedHead:head});assert.equal(A.status.generation,2);
  assert.equal((await db.nativeMlsMediaObject.findUniqueOrThrow({where:{id:rows[0].id}})).state,"retired");
  await assert.rejects(call(b,conversationId,{kind:"downloadAttachment",seq,expectedHead:head}));
  console.log("PASS native media: actual two-browser Better Auth, maintained MLS/file-WASM, authenticated opaque upload/download, encrypted journal reopen, generation retirement, no plaintext on server or external requests.");
}finally{
  await browser.close();if(conversationId)await db.conversation.deleteMany({where:{id:conversationId}});
  await db.user.deleteMany({where:{id:{in:[a?.ownerId,b?.ownerId].filter(Boolean)}}});await db.$disconnect();
}
