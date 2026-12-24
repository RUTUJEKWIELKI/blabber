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

test("the broker produces an exact empty sealed room and logs out its temporary device before exposing a room ID",async()=>{
  const roster=[userId,"@ic_"+"b".repeat(32)+":pilot.invalid"];
  const generationRef="g".repeat(43),roomId="!approved:pilot.invalid";
  const methods:string[]=[];
  let initial:Record<string,unknown>[]=[];
  let power:unknown;
  const relay=createInboxRelay(config,async(url,init)=>{
    const path=decodeURIComponent(new URL(String(url)).pathname);
    if(path==="/_incommon/managed-send-gate-v1") {
      methods.push("GET readiness");
      return new Response("mapped-send-gate-v1");
    }
    const leaf=path.split("/v3/")[1]!;
    methods.push(init?.method+" "+leaf);
    const body=typeof init?.body==="string"?JSON.parse(init.body):{};
    if(leaf==="login") return Response.json({...device,device_id:body.device_id});
    if(leaf==="createRoom") {
      assert.deepEqual(body.invite,[roster[1]]);
      assert.equal(body.creation_content["rocks.incommon.conversation_generation.v1"],generationRef);
      assert.deepEqual(body.creation_content["rocks.incommon.private_group.v1"],roster);
      assert.equal(body.creation_content["m.federate"],false);
      assert.equal(body.room_version,"11");
      initial=[{type:"m.room.create",state_key:"",content:{...body.creation_content,room_version:"11"}},...body.initial_state,
        {type:"m.room.member",state_key:roster[0],content:{membership:"join"}},
        {type:"m.room.member",state_key:roster[1],content:{membership:"invite"}}];
      return Response.json({room_id:roomId});
    }
    if(leaf.endsWith("/m.room.power_levels")) {
      assert.deepEqual(body.users,{});
      assert.deepEqual(body.events,{"m.room.encrypted":0});
      assert.equal(body.state_default,100);
      assert.equal(body.events_default,100);
      power=body;
      return Response.json({event_id:"$sealed"});
    }
    if(leaf.endsWith("/state")) return Response.json([...initial,{type:"m.room.power_levels",state_key:"",content:power}]);
    if(leaf==="logout") return Response.json({});
    assert.fail("Unexpected broker call");
  })!;
  assert.equal(await relay.createSealedRoom!(userId,[...roster].reverse(),generationRef),roomId);
  assert.deepEqual(methods,["GET readiness","POST login","POST createRoom","PUT rooms/"+roomId+"/state/m.room.power_levels","GET rooms/"+roomId+"/state","POST logout"]);
});

test("incomplete sealing is not an acknowledged room creation; temporary session is still logged out",async()=>{
  const roster=[userId,"@ic_"+"b".repeat(32)+":pilot.invalid"];
  let loggedOut=0;
  const relay=createInboxRelay(config,async(url,init)=>{
    const path=new URL(String(url)).pathname;
    if(path==="/_incommon/managed-send-gate-v1") return new Response("mapped-send-gate-v1");
    const body=typeof init?.body==="string"?JSON.parse(init.body):{};
    if(path.endsWith("/login"))return Response.json({...device,device_id:body.device_id});
    if(path.endsWith("/createRoom"))return Response.json({room_id:"!fixture:pilot.invalid"});
    if(path.endsWith("/m.room.power_levels"))return Response.json({event_id:"$fixture"});
    if(path.endsWith("/state"))return Response.json([]);
    if(path.endsWith("/logout")){loggedOut++;return Response.json({});}
    assert.fail("Unexpected broker call");
  })!;
  await assert.rejects(relay.createSealedRoom!(userId,roster,"g".repeat(43)),/unavailable/);
  assert.equal(loggedOut,1);
});

test("room creation remains disabled without the mapped send gateway readiness marker",async()=>{
  const roster=[userId,"@ic_"+"b".repeat(32)+":pilot.invalid"];
  let requests=0;
  const relay=createInboxRelay(config,async(url)=>{
    requests++;
    assert.equal(new URL(String(url)).pathname,"/_incommon/managed-send-gate-v1");
    return new Response("old pilot",{status:404});
  })!;
  await assert.rejects(relay.createSealedRoom!(userId,roster,"g".repeat(43)),/MANAGED_SEND_GATE_NOT_READY/);
  assert.equal(requests,1);
});
