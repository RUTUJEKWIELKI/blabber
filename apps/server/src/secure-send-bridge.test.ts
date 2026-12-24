import assert from "node:assert/strict";
import test from "node:test";
import type { Database } from "@blabber/db";
import Fastify from "fastify";
import { assertCutoverGateway } from "./secure-cutover-gateway";
import { createSendUpstream, registerSecureSendBridge } from "./secure-send-bridge";

const origin="http://localhost:3001";
const relayOrigin="http://127.0.0.1:18009";
const mxid="@ic_"+"a".repeat(32)+":pilot.invalid";
const localRoom="!fixture123:pilot.invalid";
const fixtureToken="fixture-device-token";
const deviceId="INC_fixture";
// Synthetic protocol-shaped data for routing only, not a cryptographic test vector.
const envelope={algorithm:"m.megolm.v1.aes-sha2" as const,ciphertext:"Y2lwaGVydGV4dA",session_id:"c2Vzc2lvbg"};
const config={NODE_ENV:"test",E2EE_MATRIX_INTERNAL_ORIGIN:relayOrigin,E2EE_MATRIX_SERVER_NAME:"pilot.invalid"};

test("upstream pins exact private origin, carries only an ordinary bearer, and requires definitive results",async()=>{
  let sends=0;
  let response=Response.json({event_id:"$fixture"});
  const upstream=createSendUpstream(config,async(url,init)=>{
    assert.equal(new URL(String(url)).origin,relayOrigin);
    assert.equal(init?.credentials,"omit");
    assert.equal(init?.redirect,"error");
    assert.equal(new Headers(init?.headers).get("authorization"),"Bearer "+fixtureToken);
    if(init?.method==="GET"){
      assert.equal(String(url),relayOrigin+"/_matrix/client/v3/account/whoami");
      assert.equal(init.body,undefined);
      return Response.json({user_id:mxid,device_id:deviceId,is_guest:false});
    }
    sends++;
    assert.equal(String(url),relayOrigin+"/_matrix/client/v3/rooms/"+encodeURIComponent(localRoom)+"/send/m.room.encrypted/m123.0");
    assert.equal(init?.method,"PUT");
    assert.deepEqual(JSON.parse(String(init?.body)),envelope);
    return response;
  });
  const actor=await upstream.whoami(fixtureToken);
  assert.deepEqual(actor,{mxid,deviceId});
  assert.deepEqual(await upstream.send(fixtureToken,localRoom,"m123.0",envelope),{event_id:"$fixture"});
  response=Response.json({errcode:"M_LIMIT_EXCEEDED"},{status:429});
  assert.deepEqual(await upstream.send(fixtureToken,localRoom,"m123.0",envelope),{errcode:"M_LIMIT_EXCEEDED",status:429});
  response=Response.json({errcode:"M_UNKNOWN"},{status:503});
  await assert.rejects(upstream.send(fixtureToken,localRoom,"m123.0",envelope),/PRIVATE_RELAY_WRITE_UNCERTAIN/);
  assert.equal(sends,3);
  assert.throws(()=>createSendUpstream({...config,NODE_ENV:"production"}));
});

test("mapped bridge checks ordinary bounded envelope before any upstream or database operation",async t=>{
  const app=Fastify();t.after(()=>app.close());
  let checked=0;
  const db={
    async $transaction(fn:(tx:unknown)=>unknown){return fn({
      secureConversationGeneration:{async findUnique(){return null;}},
      secureInboxIdentity:{async findUnique(){return {ownerId:"fixture-owner",retiredAt:null};}},
    });},
  } as unknown as Database;
  registerSecureSendBridge(app,{db,webOrigin:origin,serverName:"pilot.invalid",redis:null,upstream:{
    async whoami(){checked++;return{mxid,deviceId};},
    async send(){assert.fail("unmapped data was forwarded");},
  }});
  const route="/_matrix/client/v3/rooms/"+encodeURIComponent(localRoom)+"/send/m.room.encrypted/m123.0";
  const send=(payload:unknown,url=route)=>app.inject({method:"PUT",url,headers:{origin,authorization:"Bearer "+fixtureToken,"content-type":"application/json"},payload:JSON.stringify(payload)});
  const limited=await send({...envelope,body:"not encrypted"});
  assert.equal(limited.statusCode,400);
  assert.equal(checked,0);
  assert.equal((await send(envelope)).statusCode,403);
  assert.equal(checked,1);
});

test("fenced gateway readiness marker uses fixed public URL and rejects missing or unexpected marker",async()=>{
  const readyFetcher:typeof fetch=async(url,options)=>{
    assert.equal(String(url),"http://127.0.0.1:18008/_incommon/managed-send-gate-v1");
    assert.equal(options?.redirect,"error");
    assert.equal(options?.credentials,"omit");
    return new Response("mapped-send-gate-v1");
  };
  await assertCutoverGateway("http://127.0.0.1:18008",readyFetcher);
  await assert.rejects(assertCutoverGateway("http://127.0.0.1:18008",async()=>new Response("Not found",{status:404})),/MANAGED_SEND_GATE_NOT_READY/);
});
