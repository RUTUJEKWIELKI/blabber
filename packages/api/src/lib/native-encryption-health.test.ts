import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeEncryptionHealth, recordNativeEncryptionRuntime } from "./native-encryption-health";

const base = { required:true, dmAdmission:true, groupAdmission:true, rooms:3, awaitingCutover:2,
  oversizedGroups:0, expiredSetup:0, nearCapacity:0, terminalCapacity:0, consentWithoutDevice:0 };

test("admin encryption health projects counts, not arbitrary fields; awaiting consent is not a failure", async () => {
  recordNativeEncryptionRuntime({dm:true,group:true,files:true});
  const result = await nativeEncryptionHealth({$queryRaw:async () => [{...base, secret:"must-not-return", deviceId:"must-not-return"}]});
  assert.deepEqual(result, {available:true,counts:base,runtime:{dm:true,group:true,files:true},warnings:[]});
});

test("diagnostic lists genuine degraded policy/expired/capacity/device conditions without resetting anything", async () => {
  recordNativeEncryptionRuntime({dm:true,group:false,files:false});
  const values = {...base,dmAdmission:false,groupAdmission:false,oversizedGroups:1,expiredSetup:2,nearCapacity:2,terminalCapacity:1,consentWithoutDevice:3};
  const result = await nativeEncryptionHealth({$queryRaw:async () => [values]});
  assert.equal(result.available,true);
  assert.deepEqual(result.warnings,["dmAdmission","groupAdmission","runtime","expiredSetup","oversizedGroups","nearCapacity","terminalCapacity","consentWithoutDevice"]);
});

test("unavailable, malformed, missing policies are explicit; no false ready or raw errors", async () => {
  for(const payload of [[],[{}],[{...base, rooms:-1}],[{...base,required:"true"}],[base,base]]) {
    assert.deepEqual(await nativeEncryptionHealth({$queryRaw:async () => payload}),{available:false,warnings:["unavailable"]});
  }
  assert.deepEqual(await nativeEncryptionHealth({$queryRaw:async () => {throw Error("secret");}}),{available:false,warnings:["unavailable"]});
});

test("timed-out read is coalesced until settlement, then recovers on fresh real data", async () => {
  let resolve!: (v:unknown)=>void; let reads=0;
  const db={$queryRaw:async () => {reads++;return reads===1?new Promise(r=>{resolve=r;}):[base];}};
  const hold=setInterval(()=>{},1000);
  try {
    const results=await Promise.all([nativeEncryptionHealth(db,10),nativeEncryptionHealth(db,10)]);
    assert.equal(reads,1); assert.ok(results.every(x=>!x.available));
    resolve([base]); await new Promise(r=>setImmediate(r));
    assert.equal((await nativeEncryptionHealth(db)).available,true); assert.equal(reads,2);
  } finally {clearInterval(hold);}
});
