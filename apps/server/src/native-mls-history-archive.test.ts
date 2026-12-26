import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import { join } from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { createPrismaClient } from "@blabber/db";
import { nativeMlsHistoryArchivePilotEnabled, registerNativeMlsHistoryArchive } from "./native-mls-history-archive";

const origin = "http://localhost:3001";
const env = { NODE_ENV:"test", E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT:"true", E2EE_NATIVE_MLS_DEVICE_PILOT:"true", E2EE_NATIVE_MLS_DM_PILOT:"true", E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true" };
test("history archive pilot requires a canonical HTTP or HTTPS loopback origin, and stays disabled on hosted deployments", () => {
  for (const local of [origin, "http://127.0.0.1:3001", "https://localhost:3001", "https://127.0.0.1:3001"]) {
    assert.equal(nativeMlsHistoryArchivePilotEnabled(env,local), true);
    assert.equal(nativeMlsHistoryArchivePilotEnabled({...env,NODE_ENV:"production"},local),false);
    for(const mode of ["production","preview"]) assert.equal(nativeMlsHistoryArchivePilotEnabled({...env,VERCEL_ENV:mode},local),false);
    for(const flag of ["E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT","E2EE_NATIVE_MLS_DEVICE_PILOT","E2EE_NATIVE_MLS_DM_PILOT","E2EE_NATIVE_MLS_DM_RESTART_PILOT"]) {
      assert.equal(nativeMlsHistoryArchivePilotEnabled({...env,[flag]:undefined},local),false);
    }
  }
  for(const other of ["https://external.example","http://external.example","https://localhost.example",
    "https://127.0.0.2:3001","https://127.1:3001","https://LOCALHOST:3001","https://localhost:3001/",
    "https://localhost:3001/path","https://localhost:3001?q=1","https://localhost:3001#x",
    "https://fixture@localhost:3001","https://localhost:443","https://[::1]:3001","ftp://localhost:3001","about:blank"]) {
    assert.equal(nativeMlsHistoryArchivePilotEnabled(env,other),false,other);
  }
  assert.equal(nativeMlsHistoryArchivePilotEnabled(env),false);
});

for (const origin of ["http://localhost:3001", "https://localhost:3001"]) test(`opaque account archive at ${origin} has strict current-session access, revision fence, exact receipt and deletion tombstone`, {
  skip: process.env.RUN_NATIVE_MLS_HISTORY_ARCHIVE_PG !== "1",
}, async t => {
  assert.equal(process.env.CI,"true"); assert.equal(process.env.NODE_ENV,"test");
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname,"/blabber_test"); assert.equal(url.username,"blabber");
  assert.ok(process.execArgv.some(x=>x.endsWith("/db/test/local-postgres.mjs")));
  const db = createPrismaClient({DATABASE_URL:url.href});
  // The HTTPS case exercises actual TLS on an ephemeral loopback listener,
  // trusting only this one synthetic certificate. No global TLS bypass.
  const tlsDir = origin.startsWith("https:") ? await mkdtemp("/tmp/incommon-native-archive-https.") : null;
  let cert: Buffer | undefined, key: Buffer | undefined;
  if (tlsDir) {
    t.after(async()=>rm(tlsDir,{recursive:true,force:true}));
    const certPath=join(tlsDir,"cert.pem"),keyPath=join(tlsDir,"key.pem");
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
      "-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",keyPath,"-out",certPath],{cwd:tlsDir,stdio:"ignore"});
    [cert,key]=await Promise.all([readFile(certPath),readFile(keyPath)]);
  }
  // HTTP and HTTPS instances retain the same exact origin/session ACL.
  // Keep the common inject helper typed for either Fastify server variant.
  const app = cert&&key ? Fastify({https:{cert,key}}) : Fastify();
  const accounts = [randomUUID(),randomUUID()], users = new Map<string,{userId:string;sessionId:string}>();
  for (const [i,id] of accounts.entries()) {
    await db.user.create({data:{id,name:`Archive fixture ${i}`,email:id+"@example.test"}});
    const sessionId=randomUUID();
    await db.session.create({data:{id:sessionId,userId:id,token:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}});
    users.set(String(i),{userId:id,sessionId});
  }
  t.after(async()=>{await app.close();await db.user.deleteMany({where:{id:{in:accounts}}});await db.$disconnect();});
  registerNativeMlsHistoryArchive(app,{db,origin,session:async req=>users.get(String(req.headers["x-fixture-actor"]))??null});
  const send=(action:string,data:object, actor=0, requestOrigin=origin)=>app.inject({method:"POST",
    url:"/api/secure-messages/mls/history-archive/"+action,headers:{origin:requestOrigin,"x-fixture-actor":String(actor)},payload:data});
  const a=accounts[0]!, b=accounts[1]!, status={expectedOwnerId:a};
  const initial=await send("status",status); assert.equal(initial.statusCode,200); assert.equal(initial.json().revision,0); assert.equal(initial.json().present,false);
  if(cert) {
    const listener = await app.listen({host:"127.0.0.1",port:0});
    const endpoint = new URL("/api/secure-messages/mls/history-archive/status",listener);
    assert.equal(endpoint.protocol,"https:");
    assert.equal(endpoint.hostname,"127.0.0.1");
    const tlsStatus = (requestOrigin:string) => new Promise<{status?:number; body:unknown}>((resolve,reject)=>{
      const body=JSON.stringify(status);
      const req=httpsRequest(endpoint,{method:"POST",ca:cert,timeout:5000,headers:{
        origin:requestOrigin,"x-fixture-actor":"0","Content-Type":"application/json","Content-Length":Buffer.byteLength(body),
      }},response=>{
        response.setEncoding("utf8");let data="";
        response.on("data",chunk=>{data+=chunk;});
        response.on("error",reject);
        response.on("end",()=>{try{resolve({status:response.statusCode,body:JSON.parse(data)});}catch(error){reject(error);}});
      });
      req.on("error",reject);
      req.on("timeout",()=>req.destroy(new Error("Disposable HTTPS archive request timed out")));
      req.end(body);
    });
    const real = await tlsStatus(origin);
    assert.equal(real.status,200);assert.deepEqual(real.body,initial.json());
    assert.equal((await tlsStatus("http://localhost:3001")).status,403);
  }
  assert.equal((await send("status",status,99)).statusCode,401);
  assert.equal((await send("status",status,1)).statusCode,403);
  assert.equal((await send("status",status,0,"https://foreign.example")).statusCode,403);
  assert.equal((await send("status",status,0,origin.startsWith("https:") ? "http://localhost:3001" : "https://localhost:3001")).statusCode,403);
  assert.equal((await send("status",status,0,origin.replace(":3001",":3002"))).statusCode,403);
  assert.equal((await send("read",status)).statusCode,404);
  const opaque = (tail:Buffer)=>
    Buffer.concat([Buffer.from("age-encryption.org/v1\n-> mlkem768x25519 "),tail]).toString("base64url");
  // Random synthetic bytes exercise the server's opaque storage boundary. The
  // separate browser age tests prove actual authentication/encryption.
  const bytes=opaque(randomBytes(256)); const first={...status,expectedRevision:0,receipt:randomUUID(),ciphertext:bytes};
  assert.equal((await send("save",{...first,recoveryKey:"never transmit a key"})).statusCode,400);
  const saved=await send("save",first); assert.equal(saved.statusCode,200); assert.equal(saved.json().revision,1);
  assert.equal((await send("save",first)).json().revision,1);
  assert.equal((await send("save",{...first,ciphertext:opaque(randomBytes(256))})).statusCode,409);
  const read=await send("read",status); assert.equal(read.statusCode,200); assert.equal(read.json().ciphertext,bytes);
  const other=await send("status",{expectedOwnerId:b},1); assert.equal(other.json().present,false);
  const second=await Promise.all([0,1].map(()=>send("save",{...status,expectedRevision:1,receipt:randomUUID(),ciphertext:opaque(randomBytes(256))})));
  assert.deepEqual(second.map(r=>r.statusCode).sort(),[200,409]);
  assert.equal((await send("status",status)).json().revision,2);
  const del={...status,expectedRevision:2,receipt:randomUUID(),confirm:"delete_history_archive"};
  const deleted=await send("delete",del); assert.equal(deleted.statusCode,200); assert.equal(deleted.json().revision,3); assert.equal(deleted.json().present,false);
  assert.equal((await send("delete",del)).json().revision,3);
  assert.equal((await send("read",status)).statusCode,404);
  assert.equal((await send("save",first)).statusCode,409);
  const row=await db.nativeMlsHistoryArchive.findUnique({where:{ownerId:a}});
  assert.equal(row?.revision,3);assert.equal(row?.ciphertext,null);
  await assert.rejects(db.$executeRaw`UPDATE "native_mls_history_archive" SET revision=1 WHERE "ownerId"=${a}`);
  const stale=users.get("0")!;
  await db.session.update({where:{id:stale.sessionId},data:{createdAt:new Date(Date.now()-3600_000)}});
  assert.equal((await send("status",status)).statusCode,403);
  await db.session.delete({where:{id:stale.sessionId}});
  assert.equal((await send("status",status)).statusCode,401);
});
