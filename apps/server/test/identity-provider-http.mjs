// Run from apps/server with the local-postgres preload against an already migrated,
// disposable CI database. The test owns its server process and synthetic accounts.
// It never connects to a relying party; callback destinations are inspected locally.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createPrismaClient } from "@blabber/db";

const env = process.env;
assert.equal(env.CI, "true");
assert.equal(env.NODE_ENV, "test");
assert.equal(env.INCOMMON_IDENTITY_ENABLED, "true");
const api = new URL(env.BETTER_AUTH_URL).origin;
const web = new URL(env.CORS_ORIGIN).origin;
const database = new URL(env.DATABASE_URL);
for (const url of [api, web, database]) assert.ok(["localhost", "127.0.0.1"].includes(new URL(url).hostname), "Local CI hosts only");
assert.equal(database.pathname, "/blabber_test");
assert.equal(database.username, "blabber");
const db = createPrismaClient({DATABASE_URL: env.DATABASE_URL});
const apiPort = new URL(api).port;
assert.ok(apiPort, "Explicit disposable server port required");
const server = spawn(process.execPath, ["--import", "tsx", "--import", "../../packages/db/test/local-postgres.mjs", "src/index.ts"], {
  stdio: ["ignore", "ignore", "inherit"], env: {...env, PORT: apiPort, SERVER_LISTEN_SCOPE: "local", BETA_INVITE_ONLY: "false",
    HIBP_CHECK_ENABLED: "false", REDIS_URL: "", S3_ENDPOINT: "", S3_BUCKET: ""},
});
const exited = once(server, "exit");
const issuer = api + "/api/auth";
const prefix = "/api/auth/oauth2/";
const callback = web + "/identity-client-test/callback"; // verifies loopback support on development/test only
const secret = () => randomBytes(32).toString("base64url");
const suffix = randomBytes(5).toString("hex");
const testUsers = [];
const registered = [];
let clientId;

async function request(path, {body, cookie, headers={}, method=body ? "POST" : "GET"}={}) {
  const url = new URL(path, api);
  assert.equal(url.origin, api, "Test must not fetch callback targets or other origins");
  const isJson = body !== undefined && !(body instanceof URLSearchParams);
  return fetch(url, {redirect:"manual", method, headers:{...(isJson ? {"Content-Type":"application/json",Origin:web} : {}),
    ...(cookie ? {Cookie:cookie} : {}), ...headers}, ...(body!==undefined ? {body:isJson ? JSON.stringify(body) : body} : {})});
}

function status(response, code, label) {
  assert.equal(response.status, code, label + ": HTTP " + response.status);
  return response;
}
async function signup(name) {
  const r=status(await request("/api/auth/sign-up/email",{body:{name,email:name+"-"+suffix+"@example.test",username:name+"_"+suffix,password:"Disposable-test-password1234"}}),200,"create synthetic account");
  const cookie=r.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
  const {user}=await r.json(); assert.ok(cookie);testUsers.push(user.id);
  return {id:user.id,cookie};
}
function attempt(scope="openid profile") {
  const verifier=secret(), state=secret(), nonce=secret();
  const params=new URLSearchParams({response_type:"code",client_id:clientId,redirect_uri:callback,scope,state,nonce,
    code_challenge_method:"S256",code_challenge:createHash("sha256").update(verifier).digest("base64url")});
  return {verifier,state,nonce,params};
}
async function next(response) {
  const raw=response.headers.get("location") ?? (status(response,200,"authorize response"), (await response.json()).url);
  assert.ok(raw);return new URL(raw,api);
}
const authorize=(a,cookie)=>request(prefix+"authorize?"+a.params,{cookie});
async function preview(a,user) {
  const u=await next(await authorize(a,user.cookie)); assert.equal(u.pathname,"/identity/consent");
  const oauth_query=u.search.slice(1);
  const review=await status(await request("/api/identity/preview",{cookie:user.cookie,body:{oauth_query}}),200,"preview").json();
  assert.equal(review.clientId,clientId);assert.equal(review.redirectUri,callback);assert.equal(review.account.id,user.id);
  return {oauth_query,ticket:review.consentTicket};
}
const decide=(review,user,accept,ticket=review.ticket)=>request(prefix+"consent",{
  cookie:user.cookie,body:{oauth_query:review.oauth_query,accept},headers:{"X-Identity-Consent":ticket},
});
function callbackCode(url,a) {
  assert.equal(url.origin+url.pathname,callback);assert.equal(url.searchParams.get("state"),a.state);
  const code=url.searchParams.get("code");assert.ok(code);return code;
}
function exchange(a,code,verifier=a.verifier) {
  return request(prefix+"token",{body:new URLSearchParams({grant_type:"authorization_code",code,client_id:clientId,redirect_uri:callback,code_verifier:verifier})});
}
const info=token=>request(prefix+"userinfo",{headers:{Authorization:"Bearer "+token}});
async function disconnect(user) {
  const {grants}=await status(await request("/api/identity/grants",{cookie:user.cookie}),200,"list grants").json();
  const g=grants.find(g=>g.clientId===clientId);assert.ok(g);
  status(await request("/api/identity/grants/"+g.id,{method:"DELETE",cookie:user.cookie,headers:{Origin:web}}),204,"disconnect");
}
try {
  let ready=false;
  for(let n=0;n<100;n++) {
    if(server.exitCode!==null) throw new Error("Local server exited before health check");
    try { if((await request("/health")).ok) {ready=true;break;} } catch { /* local process is starting */ }
    await delay(250);
  }
  assert.ok(ready);
  const discovery=await status(await request("/api/auth/.well-known/openid-configuration"),200,"discovery").json();
  assert.equal(discovery.issuer,issuer); assert.deepEqual(discovery.grant_types_supported,["authorization_code"]);
  const owner=await signup("idowner"), member=await signup("idmember"), other=await signup("idother");
  const added=await status(await request("/api/identity/apps",{cookie:owner.cookie,body:{name:"HTTP identity fixture",redirectUri:callback}}),201,"register local integration").json();
  clientId=added.clientId;registered.push(clientId);
  const a=attempt();const guest=await next(await authorize(a));assert.equal(guest.pathname,"/identity/login");
  const signIn=status(await request("/api/auth/sign-in/email",{body:{email:"idmember-"+suffix+"@example.test",
    password:"Disposable-test-password1234",oauth_query:guest.search.slice(1)}}),200,"sign in on anonymous OAuth transaction");
  const newCookie=signIn.headers.getSetCookie().map(s=>s.split(";")[0]).join("; ");
  assert.ok(newCookie,"sign-in must create its new server session");
  const afterLogin=await next(signIn);assert.equal(afterLogin.pathname,"/identity/consent","first sign-in reaches consent instead of looping back to login");
  member.cookie=newCookie;
  const fromLogin=await status(await request("/api/identity/preview",{cookie:newCookie,body:{oauth_query:afterLogin.search.slice(1)}}),200,"review using new cookie").json();
  assert.equal(fromLogin.account.id,member.id);
  const bad=attempt();bad.params.set("redirect_uri",callback+"/other");
  status(await authorize(bad,member.cookie),400,"unregistered redirect is rejected locally");
  const review=await preview(a,member);
  status(await decide(review,member,true,""),403,"missing consent review");
  status(await decide(review,other,true),403,"another session cannot reuse the approval ticket");
  const changed=await preview(attempt(),member);
  status(await decide(changed,member,true,review.ticket),403,"ticket cannot approve a different signed request");
  const reviewRow=await db.verification.findFirstOrThrow({where:{identifier:"incommon:oidc:consent-review:v1",value:{contains:changed.oauth_query}},select:{id:true,value:true}});
  assert.ok(!reviewRow.id.includes(changed.ticket) && !reviewRow.value.includes(changed.ticket),"raw review capability is not persisted");
  await db.verification.update({where:{id:reviewRow.id},data:{expiresAt:new Date(Date.now()-1000)}});
  status(await decide(changed,member,true),403,"expired review cannot issue a code");
  const [first,second]=await Promise.all([decide(review,member,false),decide(review,member,false)]);
  const decisions=[first,second].sort((a,b)=>a.status-b.status);
  status(decisions[1],403,"a concurrent duplicate decision cannot use the same ticket");
  const denied=await next(decisions[0]);
  assert.equal(denied.searchParams.get("error"),"access_denied");assert.equal(denied.searchParams.get("state"),a.state);assert.equal(denied.searchParams.has("code"),false);
  status(await decide(review,member,true),403,"a used rejection cannot be replayed as approval");
  const b=attempt();const ok=await preview(b,member);const code=callbackCode(await next(await decide(ok,member,true)),b);
  assert.ok((await exchange(b,code,secret())).status>=400,"wrong PKCE verifier fails");
  const tokens=await status(await exchange(b,code),200,"code exchange").json();
  assert.match(tokens.access_token,/^ic_identity_at_/);assert.equal(tokens.refresh_token,undefined);
  const [head,payload,sig]=tokens.id_token.split(".");const decode=part=>JSON.parse(Buffer.from(part,"base64url"));
  const header=decode(head),claims=decode(payload);
  const {keys}=await status(await request(discovery.jwks_uri),200,"JWKS").json();
  const key=keys.find(k=>k.kid===header.kid);
  assert.equal(header.alg,"RS256");assert.ok(key);
  assert.ok(verify("RSA-SHA256",Buffer.from(head+"."+payload),createPublicKey({key,format:"jwk"}),Buffer.from(sig,"base64url")));
  assert.equal(claims.iss,issuer);assert.equal(claims.aud,clientId);assert.equal(claims.sub,member.id);
  assert.equal(claims.nonce,b.nonce);assert.ok(claims.exp>Date.now()/1000);
  assert.equal(claims.email,undefined);
  const userInfo=await status(await info(tokens.access_token),200,"UserInfo").json();
  assert.equal(userInfo.sub,member.id);assert.equal(userInfo.email,undefined);
  assert.ok((await exchange(b,code)).status>=400,"authorization code cannot be replayed");

  // A deliberately expired code belonging only to this test account is not redeemable.
  const exp=attempt();const expCode=callbackCode(await next(await authorize(exp,member.cookie)),exp);
  const row=await db.verification.findFirst({where:{value:{contains:exp.nonce}},select:{id:true}});assert.ok(row);
  await db.verification.update({where:{id:row.id},data:{expiresAt:new Date(Date.now()-1000)}});
  assert.ok((await exchange(exp,expCode)).status>=400,"expired authorization code rejected");

  const accessAttempt=attempt();
  const activeCode=callbackCode(await next(await authorize(accessAttempt,member.cookie)),accessAttempt);
  const activeToken=await status(await exchange(accessAttempt,activeCode),200,"access before disconnect").json();
  status(await info(activeToken.access_token),200,"access is live before explicit disconnect");
  const pending=attempt("openid");const pendingCode=callbackCode(await next(await authorize(pending,member.cookie)),pending);
  await disconnect(member);
  assert.ok((await info(activeToken.access_token)).status>=400,"revoked access rejected");
  const fresh=attempt("openid");const newReview=await preview(fresh,member);
  const freshCode=callbackCode(await next(await decide(newReview,member,true)),fresh);
  const minimal=await status(await exchange(fresh,freshCode),200,"new approval succeeds").json();
  assert.deepEqual(await status(await info(minimal.access_token),200,"minimal claims").json(),{sub:member.id});
  assert.ok((await exchange(pending,pendingCode)).status>=400,"a new grant cannot resurrect a code issued before disconnect");

  const theirs=attempt("openid");const theirReview=await preview(theirs,other);
  const theirCode=callbackCode(await next(await decide(theirReview,other,true)),theirs);
  const theirToken=await status(await exchange(theirs,theirCode),200,"other member's grant").json();
  // Matches account-management revocation paths that directly delete the session.
  await db.session.deleteMany({where:{userId:member.id}});
  assert.equal((await info(minimal.access_token)).status,401,"session deletion invalidates its opaque token");
  status(await info(theirToken.access_token),200,"other member still signed in");
  console.log("Sign in with Incommon: real HTTP and PostgreSQL identity-provider checks passed.");
} finally {
  if(server.exitCode===null && server.signalCode===null) server.kill("SIGTERM");
  await exited.catch(()=>{});
  await db.oauthClient.deleteMany({where:{clientId:{in:registered}}});
  await db.user.deleteMany({where:{id:{in:testUsers}}});
  await db.$disconnect();
}
