import assert from "node:assert/strict";
import test from "node:test";
import { nativeMlsDevicePilotOrigin } from "./native-mls-device";
import { nativeMlsDmV2PilotEnabled } from "./native-mls-dm-v2";

const origin="http://localhost:3001";
const env:NodeJS.ProcessEnv={NODE_ENV:"test",E2EE_NATIVE_MLS_DEVICE_PILOT:"true",E2EE_NATIVE_MLS_DM_PILOT:"true",
  E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",E2EE_NATIVE_MLS_WEB_ORIGIN:origin};
const active=(values:NodeJS.ProcessEnv,allowed=[origin])=>nativeMlsDmV2PilotEnabled(values,nativeMlsDevicePilotOrigin(values,allowed));
test("native restart registration is explicit, loopback-only, and never preview or production",()=>{
  assert.equal(active(env),true);
  for(const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT","E2EE_NATIVE_MLS_DM_PILOT","E2EE_NATIVE_MLS_DM_RESTART_PILOT"]){
    assert.equal(active({...env,[key]:undefined}),false);
    assert.equal(active({...env,[key]:"false"}),false);
  }
  for(const mode of [undefined,"production","staging"])assert.equal(active({...env,NODE_ENV:mode}),false);
  for(const mode of ["production","preview"])assert.equal(active({...env,VERCEL_ENV:mode}),false);
  assert.equal(active(env,["http://localhost:3002"]),false);
  assert.equal(active({...env,E2EE_NATIVE_MLS_WEB_ORIGIN:"https://public.example"},["https://public.example"]),false);
  assert.equal(active({...env,E2EE_NATIVE_MLS_WEB_ORIGIN:"http://127.0.0.1:38320"},["http://127.0.0.1:38320"]),true);
  assert.equal(nativeMlsDmV2PilotEnabled(env,undefined),false);
});
