import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import { createSharedRateLimiter } from "@blabber/api/lib/rate-limit";
import { registerNativeMlsProductionLifecycle } from "./native-mls-production-lifecycle";
import { registerNativeMlsProductionGroupLifecycle } from "./native-mls-production-group-lifecycle";
import { registerNativeMlsFilePreference } from "./native-mls-production-files";

const origin="https://www.incommon.rocks", host="www.incommon.rocks";
const actor={userId:"owner-test",sessionId:"session-test"};
const base={expectedOwnerId:actor.userId};
const headers={host,origin,"content-type":"application/json"};
const routes = [
  {register:registerNativeMlsProductionLifecycle, endpoint:"production-admission", payload:base, ownerLimit:40},
  {register:registerNativeMlsProductionGroupLifecycle, endpoint:"production-group-admission", payload:{...base,conversationId:"room-test"},ownerLimit:40},
  {register:registerNativeMlsFilePreference, endpoint:"production-media-preference", payload:base, ownerLimit:36},
];

test("strict decision distinguishes exhausted quota and missing/malformed/failed Redis without any fallback", async () => {
  const options={name:"strict-test",limit:2,windowMs:60_000,requireRedis:true};
  assert.equal(await createSharedRateLimiter({...options,redis:null}).decide("scope"),"unavailable");
  for(const value of [null, true, 0, -1, "garbage", 1.1]) assert.equal(await createSharedRateLimiter({...options,redis:{eval:async()=>value}}).decide("scope"),"unavailable");
  assert.equal(await createSharedRateLimiter({...options,redis:{eval:async()=>{throw Error("synthetic");}}}).decide("scope"),"unavailable");
  const strict=createSharedRateLimiter({...options,redis:{eval:async()=>3}});
  assert.equal(await strict.decide("scope"),"limited"); assert.equal(await strict.allow("scope"),false);
  const ordinary=createSharedRateLimiter({...options,requireRedis:false,redis:null});
  assert.equal(await ordinary.decide("scope"),"allowed"); assert.equal(await ordinary.decide("scope"),"allowed");assert.equal(await ordinary.decide("scope"),"limited");
});

for(const route of routes) {
  test(`${route.endpoint}: failed counter is 503, actual quota 429; neither accesses protected storage`,async()=>{
    const app=Fastify();let sessions=0,transactions=0,mode="unavailable";
    const db={$transaction:async()=>{transactions++;throw Error("protected data must not be accessed");}} as never;
    route.register(app,{db,origin,session:async()=>{sessions++;return actor;},redis:{eval:async(_script,_n,key)=>{
      if(mode==="unavailable")throw Error("synthetic redis outage");
      if(mode==="ip")return 121;
      return String(key).includes("-ip:")?1:route.ownerLimit+1;
    }}});
    const call=()=>app.inject({method:"POST",url:"/api/secure-messages/mls/"+route.endpoint,headers,payload:route.payload});
    try {
      let res=await call();assert.equal(res.statusCode,503);assert.equal(res.headers["retry-after"],"30");assert.deepEqual(res.json(),{error:"rate_limit_unavailable"});assert.equal(sessions,0);
      mode="ip";res=await call();assert.equal(res.statusCode,429);assert.equal(res.headers["retry-after"],"60");assert.deepEqual(res.json(),{error:"rate_limited"});assert.equal(sessions,0);
      mode="owner";res=await call();assert.equal(res.statusCode,429);assert.equal(res.headers["retry-after"],"60");assert.equal(sessions,1);assert.equal(transactions,0);
    } finally {await app.close();}
  });
}

test("strict 400 ms Redis responses can succeed under unchanged quotas and fresh actor checks",{timeout:5000}, async()=>{
  const app=Fastify();let transactions=0,sessions=0,evals=0;
  const db={$transaction:async(cb:(tx:unknown)=>Promise<unknown>)=>{transactions++;return cb({$queryRaw:async()=>[{eligible:true,account_approved:false,accepting_new:true,can_device:false}]});}} as never;
  registerNativeMlsProductionLifecycle(app,{db,origin,session:async()=>{sessions++;return actor;},redis:{eval:async()=>{evals++;await new Promise(r=>setTimeout(r,400));return 1;}}});
  try {
    const res=await app.inject({method:"POST",url:"/api/secure-messages/mls/production-admission",headers,payload:base});
    assert.equal(res.statusCode,200);assert.equal(res.json().eligible,true);assert.equal(evals,2);assert.equal(sessions,1);assert.equal(transactions,1);
  } finally {await app.close();}
});
