import assert from "node:assert/strict";
import test from "node:test";
import { nativeMlsDevicePilotOrigin } from "./native-mls-device";
import { nativeMlsDmV3PilotEnabled } from "./native-mls-dm-v3";
const origin="http://localhost:3001";
const env:NodeJS.ProcessEnv={NODE_ENV:"test",E2EE_NATIVE_MLS_DEVICE_PILOT:"true",E2EE_NATIVE_MLS_DM_PILOT:"true",
  E2EE_NATIVE_MLS_DM_RESTART_PILOT:"true",E2EE_NATIVE_MLS_GROUP_PILOT:"true",E2EE_NATIVE_MLS_WEB_ORIGIN:origin};
const active=(values:NodeJS.ProcessEnv,allowed=[origin])=>nativeMlsDmV3PilotEnabled(values,nativeMlsDevicePilotOrigin(values,allowed));
test("native group registration requires all explicit local candidate gates, never preview or production",()=>{
  assert.equal(active(env),true);
  for(const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT","E2EE_NATIVE_MLS_DM_PILOT","E2EE_NATIVE_MLS_DM_RESTART_PILOT","E2EE_NATIVE_MLS_GROUP_PILOT"]){
    assert.equal(active({...env,[key]:undefined}),false);assert.equal(active({...env,[key]:"false"}),false);
  }
  for(const mode of [undefined,"production","staging"])assert.equal(active({...env,NODE_ENV:mode}),false);
  for(const mode of ["production","preview"])assert.equal(active({...env,VERCEL_ENV:mode}),false);
  assert.equal(active(env,["http://localhost:3002"]),false);
  assert.equal(active({...env,E2EE_NATIVE_MLS_WEB_ORIGIN:"https://public.example"},["https://public.example"]),false);
  assert.equal(active({...env,E2EE_NATIVE_MLS_WEB_ORIGIN:"http://127.0.0.1:38320"},["http://127.0.0.1:38320"]),true);
});
