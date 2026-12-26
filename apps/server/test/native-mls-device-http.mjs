// End-to-end session cookies from the real Better Auth + Fastify entrypoint.
// The process owns the local test server and uses only synthetic accounts.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes, webcrypto } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
assert.equal(env.CI, "true");
assert.equal(env.NODE_ENV, "test");
const api = new URL(env.BETTER_AUTH_URL).origin, web = new URL(env.CORS_ORIGIN).origin;
const database = new URL(env.DATABASE_URL);
for (const value of [api, web, database]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(value).hostname));
assert.equal(database.pathname, "/blabber_test");
assert.equal(database.username, "blabber");
assert.ok(new URL(api).port);
assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
const db = createPrismaClient({DATABASE_URL:env.DATABASE_URL});
const server=spawn(process.execPath,["--import","tsx","--import","../../packages/db/test/local-postgres.mjs","src/index.ts"],{
  stdio:["ignore","ignore","inherit"],env:{...env,PORT:new URL(api).port,SERVER_LISTEN_SCOPE:"local",BETA_INVITE_ONLY:"false",
    HIBP_CHECK_ENABLED:"false",REDIS_URL:"",S3_ENDPOINT:"",S3_BUCKET:"",E2EE_NATIVE_MLS_DEVICE_PILOT:"true",E2EE_NATIVE_MLS_WEB_ORIGIN:web},
});
const exited=once(server,"exit"), users=[];
const prefix="/api/secure-messages/mls/device/";
const suffix=randomBytes(5).toString("hex");
async function request(path,body,cookie,origin=web) {
  const url=new URL(path,api); assert.equal(url.origin,api);
  return fetch(url,{redirect:"manual",method:body===undefined?"GET":"POST",
    headers:{...(body===undefined?{}:{"Content-Type":"application/json",Origin:origin}),...(cookie?{Cookie:cookie}:{})},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
}
function status(res,want,label) {assert.equal(res.status,want,label);return res;}
async function signup(name) {
  const r=await request("/api/auth/sign-up/email",{name,email:name+"-"+suffix+"@example.test",username:name+"_"+suffix,
    password:"Disposable-native-test-password1234"});
  if(r.status!==200){const problem=await r.json().catch(()=>({})); throw new Error("Cannot create local fixture account: "+String(problem?.code??r.status).slice(0,100));}
  const cookie=r.headers.getSetCookie().map(s=>s.split(";")[0]).join("; "),{user}=await r.json();
  assert.ok(cookie);users.push(user.id);return {id:user.id,cookie};
}
try {
  let ready=false;
  for(let n=0;n<100;n++){
    if(server.exitCode!==null)throw new Error("Local server exited before health check");
    try{if((await request("/health")).ok){ready=true;break;}}catch{}
    await delay(250);
  }
  assert.ok(ready);
  const a=await signup("mlsown"),b=await signup("mlsoth");
  const key=await webcrypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  const bindingPublicKey=Buffer.from(await webcrypto.subtle.exportKey("raw",key.publicKey)).toString("base64url");
  const body={expectedOwnerId:a.id,operation:"enroll",bindingPublicKey};
  status(await request(prefix+"challenge",body),401,"guest rejected");
  status(await request(prefix+"challenge",body,b.cookie),403,"another account rejected");
  status(await request(prefix+"challenge",body,a.cookie,"http://127.0.0.1:12345"),403,"wrong origin rejected");
  const c=await status(await request(prefix+"challenge",body,a.cookie),200,"enrollment challenge").json();
  const mlsPublicKey=randomBytes(32).toString("base64url");
  const bytes=Buffer.from(JSON.stringify(["incommon:native-mls-device:v1",c.operation,c.origin,c.expectedOwnerId,c.challengeId,c.deviceId,
    c.accountUuid,c.expiresAt,c.bindingPublicKey,mlsPublicKey]),"utf8");
  const signature=Buffer.from(await webcrypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key.privateKey,bytes)).toString("base64url");
  const proof={expectedOwnerId:a.id,challengeId:c.challengeId,signature,mlsPublicKey};
  const admitted=await status(await request(prefix+"complete",proof,a.cookie),200,"binding possession proof").json();
  assert.deepEqual(admitted,{accountUuid:c.accountUuid,deviceId:c.deviceId,mlsPublicKey,credentialState:"candidate",bindingAuthenticated:true});
  status(await request(prefix+"complete",proof,a.cookie),409,"replay rejected");
  status(await request(prefix+"challenge",{expectedOwnerId:b.id,operation:"check",deviceId:c.deviceId},b.cookie),404,"foreign device rejected");
  // No candidate API grants membership or changes the existing plaintext transport.
  assert.equal(await db.secureInboxIdentity.count({where:{ownerId:a.id}}),0);
  assert.equal(await db.conversation.count({where:{createdById:a.id,plaintextWritesClosed:true}}),0);
  const pending=await status(await request(prefix+"challenge",{expectedOwnerId:a.id,operation:"check",deviceId:c.deviceId},a.cookie),200,"check challenge").json();
  await db.session.deleteMany({where:{userId:a.id}});
  status(await request(prefix+"complete",{expectedOwnerId:a.id,challengeId:pending.challengeId,signature},a.cookie),401,"deleted session rejected");
  assert.equal(await db.nativeMlsDeviceChallenge.count({where:{ownerId:a.id}}),0);
  console.log("Native MLS candidate: actual Better Auth session, Fastify HTTP and PostgreSQL checks passed.");
} finally {
  if(server.exitCode===null&&server.signalCode===null)server.kill("SIGTERM");
  await exited.catch(()=>{});
  await db.user.deleteMany({where:{id:{in:users}}});await db.$disconnect();
}
