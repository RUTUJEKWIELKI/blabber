import assert from "node:assert/strict";
import test from "node:test";
import { createInboxRelay } from "./secure-inbox-relay";

const config={NODE_ENV:"test",E2EE_MATRIX_BOUND_ENABLED:"true",E2EE_MATRIX_INTERNAL_ORIGIN:"http://127.0.0.1:18009",
  E2EE_MATRIX_PUBLIC_ORIGIN:"http://127.0.0.1:18008",E2EE_MATRIX_SERVER_NAME:"pilot.invalid",E2EE_MATRIX_AS_TOKEN:"x".repeat(48)};
const userId="@ic_"+"a".repeat(32)+":pilot.invalid";
const deviceId="INC_00000000-0000-4000-8000-000000000001";
const device={user_id:userId,device_id:deviceId,expires_in_ms:600_000,access_token:"test-only-user-token"};
test("bound login is off by default and rejects unsafe transports even with a service credential",()=>{
  assert.equal(createInboxRelay({}),undefined);
  for (const origin of ["http://outside.test","https://user:pw@outside.test","https://matrix.test/?a=b","https://matrix.test/login"])
    assert.throws(()=>createInboxRelay({...config,E2EE_MATRIX_INTERNAL_ORIGIN:origin}));
  assert.throws(()=>createInboxRelay({...config,NODE_ENV:"production"}));
  for (const origin of ["", "http://outside.test", "https://u:pw@matrix.test", "https://matrix.test/?x=1", "https://matrix.test/a", "https://matrix.test#x"])
    assert.throws(()=>createInboxRelay({...config,E2EE_MATRIX_PUBLIC_ORIGIN:origin}));
});
test("registration will never adopt an existing user and login only returns short ordinary sessions",async()=>{
  let calls=0;
  let result:unknown=device;
  let status=200;
  const relay=createInboxRelay(config,async(url,init)=>{
    ++calls;
    assert.equal(new URL(String(url)).origin,config.E2EE_MATRIX_INTERNAL_ORIGIN);
    assert.equal(init?.redirect,"error"); assert.equal(init?.credentials,"omit");
    return Response.json(result,{status});
  })!;
  assert.match(relay.newId(),/^@ic_[0-9a-f]{32}:pilot\.invalid$/);
  for(const other of ["@someone:pilot.invalid",userId+".elsewhere"])
    await assert.rejects(relay.login(other,deviceId));
  assert.equal(calls,0);
  assert.equal(await relay.login(userId,deviceId),device.access_token);
  for(const r of [{...device,access_token:config.E2EE_MATRIX_AS_TOKEN},{...device,expires_in_ms:undefined},
    {...device,expires_in_ms:600_001},{...device,device_id:"other"},{...device,refresh_token:"fixture"}]){
    result=r;
    await assert.rejects(relay.login(userId,deviceId));
  }
  status=400; result={errcode:"M_USER_IN_USE"};
  await assert.rejects(relay.register(userId));
  status=200;result={user_id:userId};
  await relay.register(userId);
});
