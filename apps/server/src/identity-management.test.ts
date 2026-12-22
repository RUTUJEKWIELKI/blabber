import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";

import { bindIdentityVerificationGrant, identityAuthorizeParams, localIdentityCallbacks, identityAuthorization, identityConsentTicket, signedIdentityRequest, validIdentityCallback, validIdentityTicket } from "@blabber/auth/identity-provider";
import type { Database } from "@blabber/db";
import Fastify from "fastify";

import { registerIdentityManagement } from "./identity-management";

const web = "https://incommon.test";
const callback = "https://reader.test/identity/callback";
const clientId = "ic_id_" + "a".repeat(32);
const secret = "local-identity-test-secret-not-for-production";
const viewer = { origin: web, cookie: "viewer" };
const authorization = () => new URLSearchParams({
  client_id: clientId, redirect_uri: callback, response_type: "code", scope: "openid profile",
  state: "r".repeat(32), nonce: "n".repeat(32), code_challenge_method: "S256", code_challenge: "p".repeat(43),
});

test("authorization accepts only the identity code profile with transaction state, nonce and S256", () => {
  assert.deepEqual(identityAuthorization(authorization()), { clientId, redirectUri: callback, scopes: ["openid","profile"] });
  for (const [k,v] of [
    ["claims", "{}"], ["resource", "https://resource.test"], ["request_uri","https://reader.test/metadata"],
    ["access_token","not-an-option"], ["response_type","token"], ["scope","profile"], ["scope","openid email"],
    ["scope","openid offline_access"], ["scope","openid posts:read"], ["scope","openid openid"],
    ["code_challenge_method","plain"], ["code_challenge","short"], ["nonce",""], ["state",""],
    ["prompt","create"], ["response_mode","fragment"], ["sig","untrusted"], ["client_id","bot-client"],
  ]) {
    const p = authorization(); p.set(k!, v!);
    assert.equal(identityAuthorization(p), null, k);
  }
  for (const name of ["client_id", "state", "nonce", "scope", "redirect_uri"]) {
    const p=authorization(); p.append(name,p.get(name)!); assert.equal(identityAuthorization(p),null,name);
  }
  const p=authorization();p.set("scope","openid"); assert.deepEqual(identityAuthorization(p)?.scopes,["openid"]);
});

test("redirects are byte-exact HTTPS URLs, with exact loopback HTTP only in explicitly local development", () => {
  assert.equal(validIdentityCallback(callback, false),true);
  assert.equal(validIdentityCallback("http://localhost:3000/callback",true),true);
  assert.equal(validIdentityCallback("http://127.0.0.1:8080/",true),true);
  for (const uri of ["http://localhost:3000/callback","http://reader.test/","https://user@reader.test/path","https://reader.test/path?q=1","https://reader.test/path#frag","https://*.reader.test/path","https://reader.test/../path","https://reader.test/pa th"]) {
    assert.equal(validIdentityCallback(uri,false),false,uri);
  }
  for (const uri of ["http://localhost.reader.test/","http://127.0.0.2/","http://0.0.0.0/"]) assert.equal(validIdentityCallback(uri,true),false);
});

test("consent approval is bound to the reviewed session and exact signed parameters", async () => {
  const q = authorization().toString();
  const ticket = identityConsentTicket(secret,"session-a",q);
  assert.equal(validIdentityTicket(secret,"session-a",q,ticket),true);
  assert.equal(validIdentityTicket(secret,"session-b",q,ticket),false);
  assert.equal(validIdentityTicket(secret,"session-a",q+"&prompt=consent",ticket),false);
  assert.equal(validIdentityTicket(secret+"-different","session-a",q,ticket),false);
  const forged = (ticket[0] === "A" ? "B" : "A") + ticket.slice(1);
  assert.equal(validIdentityTicket(secret,"session-a",q,forged),false);
  for (const bad of [null, "", "a", "🌿".repeat(43), "a".repeat(44)]) assert.equal(validIdentityTicket(secret,"session-a",q,bad),false);
  assert.equal(await signedIdentityRequest({} as Database,q,secret),null);
});

type Client = {clientId:string;userId:string;name:string;redirectUris:string[];requirePKCE:boolean;skipConsent:boolean;tokenEndpointAuthMethod:string};
function fixture(t:TestContext, enabled=true) {
  const app=Fastify(); t.after(()=>app.close());
  const clients:Client[]=[];
  const grants = [{id:"grant",userId:"viewer",clientId,scopes:["openid"]}];
  const deletions: unknown[]=[];
  const db = {
    $queryRaw:async()=>[], $transaction:async(run:(tx:unknown)=>Promise<unknown>)=>run(db),
    user:{findUnique:async({where}:{where:{id:string}})=>({id:where.id,suspendedUntil:where.id==="suspended"?new Date(Date.now()+60_000):null})},
    accountState:{findUnique:async()=>null},accountDeletion:{findFirst:async()=>null},
    oauthClient:{
      create:async({data}:{data:Client})=>{ clients.push(data); return data; },
      count:async()=>clients.length, findMany:async({where}:{where:{userId:string}})=>clients.filter(c=>c.userId===where.userId),
      deleteMany:async({where}:{where:{userId:string;clientId:string}})=>{
        const i=clients.findIndex(c=>c.userId===where.userId&&c.clientId===where.clientId);
        if(i<0)return {count:0};clients.splice(i,1);return {count:1};
      },
    },
    oauthConsent:{findFirst:async({where}:{where:{userId:string;id:string}})=>grants.find(g=>g.userId===where.userId && g.id===where.id),deleteMany:async({where}: {where:unknown})=>deletions.push(["consent",where])},
    oauthAccessToken:{deleteMany:async({where}:{where:unknown})=>deletions.push(["access",where])},
    oauthRefreshToken:{deleteMany:async({where}:{where:unknown})=>deletions.push(["refresh",where])},
  };
  registerIdentityManagement(app,{db:db as unknown as Database,config:{enabled,secret,apiOrigin:web,webOrigins:[web],allowLocalRedirects:false},session:async(req)=>req.headers.cookie?{id:randomUUID(),userId:req.headers.cookie,name:"Test"}:null});
  return {app,clients,deletions};
}

test("app creation requires an active session, allowed Origin and minimal public PKCE registration",async t=>{
  const {app,clients}=fixture(t);const url="/api/identity/apps",payload={name:"Reader",redirectUri:callback};
  assert.equal((await app.inject({method:"POST",url,headers:{origin:web},payload})).statusCode,401);
  assert.equal((await app.inject({method:"POST",url,headers:{...viewer,origin:"https://another.test"},payload})).statusCode,403);
  assert.equal((await app.inject({method:"POST",url,headers:{...viewer,cookie:"suspended"},payload})).statusCode,401);
  assert.equal((await app.inject({method:"POST",url,headers:viewer,payload:{...payload,skipConsent:true}})).statusCode,400);
  const added=await app.inject({method:"POST",url,headers:viewer,payload});
  assert.equal(added.statusCode,201);
  assert.equal(clients[0]?.requirePKCE,true); assert.equal(clients[0]?.skipConsent,false); assert.equal(clients[0]?.tokenEndpointAuthMethod,"none");
  assert.deepEqual(Object.keys(added.json()).sort(),["clientId","name","redirectUri"]);
  const own=added.json().clientId;
  assert.match(own,/^ic_id_[A-Za-z0-9_-]{32}$/);
  assert.equal((await app.inject({method:"DELETE",url:url+"/"+own,headers:{...viewer,cookie:"other"}})).statusCode,404);
  assert.equal((await app.inject({method:"DELETE",url:url+"/"+own,headers:viewer})).statusCode,204);
});

test("disconnect only removes the signed-in member's grants and tokens for that client",async t=>{
  const {app,deletions}=fixture(t);const url="/api/identity/grants/grant";
  assert.equal((await app.inject({method:"DELETE",url,headers:{...viewer,cookie:"someone-else"}})).statusCode,404);
  assert.deepEqual(deletions,[]);
  assert.equal((await app.inject({method:"DELETE",url,headers:viewer})).statusCode,204);
  assert.deepEqual(deletions,["consent","access","refresh"].map(k=>[k,{clientId,userId:"viewer"}]));
});

test("disabled identity management is not registered, and previews require authentic server-issued requests",async t=>{
  const off=fixture(t,false); const url="/api/identity/request";
  assert.equal((await off.app.inject({method:"GET",url:"/api/identity/apps",headers:viewer})).statusCode,404);
  const {app}=fixture(t);const payload={oauth_query:authorization().toString()};
  assert.equal((await app.inject({method:"POST",url,headers:{origin:web},payload})).statusCode,400);
  assert.equal((await app.inject({method:"POST",url:"/api/identity/preview",headers:{origin:web},payload})).statusCode,401);
});


test("local HTTP callbacks require both a development environment and a loopback issuer", () => {
  for (const mode of ["test","development"]) {
    assert.equal(localIdentityCallbacks(mode,"http://127.0.0.1:3000"),true);
    assert.equal(localIdentityCallbacks(mode,"https://incommon.test"),false);
  }
  for(const mode of ["production",undefined,"preview"]) assert.equal(localIdentityCallbacks(mode,"http://localhost:3000"),false);
});

test("one-time identity codes keep their original approval identity across a disconnect/reconnect",async()=>{
  let id="first-grant";
  const db={oauthConsent:{findFirst:async()=>id?{id}:null}} as unknown as Database;
  const record=JSON.stringify({type:"authorization_code",query:{client_id:clientId,scope:"openid"},userId:"member"});
  const before=await bindIdentityVerificationGrant(db,record);
  assert.equal(JSON.parse(before!).incommonConsentId,"first-grant");
  id=""; await assert.rejects(bindIdentityVerificationGrant(db,record));
  id="other-grant";const after=await bindIdentityVerificationGrant(db,record);
  assert.notEqual(JSON.parse(before!).incommonConsentId,JSON.parse(after!).incommonConsentId);
  assert.equal(await bindIdentityVerificationGrant(db,"unrelated-verification"),undefined);
  assert.equal(await bindIdentityVerificationGrant(db,JSON.stringify({type:"email"})),undefined);
});


test("internal consent continuation validates its signed effective query; direct HTTP always validates the raw URL",()=>{
  const q = authorization();
  const effective = {...Object.fromEntries(q),ba_param:[...q.keys()]};
  const consent = new Request("https://incommon.test/api/auth/oauth2/consent", {method:"POST"});
  assert.deepEqual(identityAuthorization(identityAuthorizeParams({request:consent,query:effective,authorizeSettings:{}})),identityAuthorization(q));
  assert.equal(identityAuthorization(identityAuthorizeParams({request:consent,query:effective})),null);
  assert.equal(identityAuthorization(identityAuthorizeParams({request:consent,query:{...effective,scope:["openid","profile"]},authorizeSettings:{}})),null);
  const external=new Request("https://incommon.test/api/auth/oauth2/authorize?"+q+"&ba_param=client_id");
  assert.equal(identityAuthorization(identityAuthorizeParams({request:external,query:effective})),null);
});
