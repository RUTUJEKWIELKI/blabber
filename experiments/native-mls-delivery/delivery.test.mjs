import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {makeFixture} from "./fixture.mjs";
test("unmounted transport against a disposable PostgreSQL engine",async t=>{
  const pgBin=process.env.MLS_TEST_PG_BIN;
  const native=pgBin ? await (await import("./native-test-database.mjs")).startTestDatabase(pgBin) : undefined;
  const f=await makeFixture(native); t.after(()=>f.close());
  const request=id=>f.as({account:id,device:id+"-1"});
  const alice=request("alice"), bob=request("bob"), carol=request("carol"), outsider=request("dana");
  const wrong=f.as({account:"alice",device:"bob-1"});
  const url="/groups/group:alpha/envelopes";
  const send=(request,payload)=>request({method:"POST",url,payload});
  const fixtureBytes=()=>randomBytes(72).toString("base64"); // transport test values, not MLS messages
  const body={kind:"application",epoch:"0",receipt:randomUUID(),bytes:fixtureBytes()};
  await t.test("only an enrolled owner/device can read and write; client cannot choose actor",async()=>{
    for(const peer of [outsider,wrong]){
      assert.equal((await peer({method:"GET",url})).statusCode,404);
      assert.equal((await send(peer,{...body,account:"alice",device:"alice-1"})).statusCode,404);
    }
    assert.equal((await send(alice,body)).json().seq,"1");
    assert.equal((await bob({method:"GET",url})).json().events[0].bytes,body.bytes);
  });
  await t.test("identical retry is idempotent and conflicting receipts fail",async()=>{
    assert.equal((await send(alice,body)).json().seq,"1");
    assert.equal((await send(alice,{...body,bytes:fixtureBytes()})).statusCode,409);
  });
  await t.test("one-use key packages are consumed only by the roster coordinator",async()=>{
    const bytes=fixtureBytes();
    assert.equal((await bob({method:"POST",url:"/packages",payload:{bytes}})).statusCode,200);
    const claim={method:"POST",url:"/groups/group:alpha/claim/bob-1"};
    assert.equal((await carol(claim)).statusCode,404);
    const results=await Promise.all([alice(claim),alice(claim)]);
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
    assert.equal(results.find(r=>r.statusCode===200).json().bytes,bytes);
    assert.equal((await bob({method:"POST",url:"/packages",payload:{bytes}})).statusCode,409);
    assert.equal((await alice({...claim,url:"/groups/group:alpha/claim/dana-1"})).statusCode,404);
  });
  let commit;
  await t.test("a commit and recipient-specific Welcome are atomic and retry-safe",async()=>{
    commit={kind:"commit",epoch:"0",receipt:randomUUID(),bytes:fixtureBytes(),welcomes:[{device:"bob-1",bytes:fixtureBytes()}]};
    assert.equal((await send(alice,commit)).json().seq,"2");
    assert.equal((await send(alice,commit)).json().seq,"2");
    assert.equal((await send(alice,{...commit,welcomes:[]})).statusCode,409);
    assert.equal((await bob({method:"GET",url:url+"?after=1"})).json().events[0].welcome,commit.welcomes[0].bytes);
    assert.equal((await carol({method:"GET",url:url+"?after=1"})).json().events[0].welcome,null);
    assert.equal((await send(bob,{...body,receipt:randomUUID()})).statusCode,409);
    assert.equal((await send(bob,{...body,receipt:randomUUID(),epoch:"1"})).json().seq,"3");
  });
  await t.test("only one same-epoch competing commit advances the stream",async()=>{
    const results=await Promise.all([alice,bob].map(peer=>send(peer,{...commit,epoch:"1",receipt:randomUUID(),welcomes:[]})));
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
    assert.equal((await f.db.query("SELECT seq::text,epoch::text FROM lab_group")).rows[0].seq,"4");
  });
  await t.test("reject malformed bytes, out-of-roster Welcome, and negative cursor",async()=>{
    assert.equal((await send(alice,{...body,bytes:"invalid bytes + space"})).statusCode,400);
    assert.equal((await send(alice,{...commit,receipt:randomUUID(),epoch:"2",welcomes:[{device:"dana-1",bytes:fixtureBytes()}]})).statusCode,400);
    assert.equal((await alice({method:"GET",url:url+"?after=-1"})).statusCode,400);
  });
  await t.test("device retirement fences the entire fixed roster, not just the removed sender",async()=>{
    await f.db.query("UPDATE lab_device SET revoked=true WHERE id='bob-1'");
    assert.equal((await bob({method:"GET",url})).statusCode,404);
    assert.equal((await send(alice,{...body,receipt:randomUUID(),epoch:"2"})).statusCode,409);
    assert.equal((await carol({method:"GET",url})).statusCode,409);
  });
});
