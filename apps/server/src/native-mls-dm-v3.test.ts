import assert from "node:assert/strict";
import test from "node:test";
import { nativeMlsDevicePilotOrigin } from "./native-mls-device";
import { nativeMlsWide16RequestCapabilities, nativeMlsWide16PilotEnabled, nativeMlsDmV3PilotEnabled, nativeMlsCutoverPilotEnabled, nativeMlsRequiredPilotEnabled, nativeMlsExistingPolicyPilotEnabled } from "./native-mls-dm-v3";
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


test("ordinary native cutover has a separate default-off loopback gate", () => {
  const enabled = { ...env, E2EE_NATIVE_MLS_CUTOVER_PILOT: "true" };
  const check = (values: NodeJS.ProcessEnv, allowed = [origin]) =>
    nativeMlsCutoverPilotEnabled(values, nativeMlsDevicePilotOrigin(values, allowed));
  assert.equal(check(env), false);
  assert.equal(check(enabled), true);
  for (const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "E2EE_NATIVE_MLS_GROUP_PILOT", "E2EE_NATIVE_MLS_CUTOVER_PILOT"]) {
    assert.equal(check({ ...enabled, [key]: "false" }), false);
    assert.equal(check({ ...enabled, [key]: undefined }), false);
  }
  for (const VERCEL_ENV of ["production", "preview"]) {
    assert.equal(check({ ...enabled, NODE_ENV: "development", VERCEL_ENV }), false);
  }
  assert.equal(check({ ...enabled, NODE_ENV: "production" }), false);
  assert.equal(check(enabled, ["http://localhost:3002"]), false);
});


test("native-required creation gate is explicitly local, independent of historical cutover, and rejects ambiguous Matrix creation", () => {
  const enabled = { ...env, E2EE_NATIVE_MLS_REQUIRED_PILOT: "true" };
  const check = (values: NodeJS.ProcessEnv, allowed = [origin]) =>
    nativeMlsRequiredPilotEnabled(values, nativeMlsDevicePilotOrigin(values, allowed));
  assert.equal(check(env), false);
  assert.equal(check(enabled), true);
  assert.equal(nativeMlsCutoverPilotEnabled(enabled, nativeMlsDevicePilotOrigin(enabled, [origin])), false);
  for (const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "E2EE_NATIVE_MLS_GROUP_PILOT", "E2EE_NATIVE_MLS_REQUIRED_PILOT"]) {
    assert.equal(check({ ...enabled, [key]: "false" }), false);
    assert.equal(check({ ...enabled, [key]: undefined }), false);
  }
  for (const VERCEL_ENV of ["production", "preview"]) assert.equal(check({ ...enabled, NODE_ENV: "development", VERCEL_ENV }), false);
  assert.equal(check({ ...enabled, NODE_ENV: "production" }), false);
  assert.equal(check(enabled, ["http://localhost:3002"]), false);
  assert.equal(check({ ...enabled, E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED: "true" }), false);
});


test("existing mandatory native policy operator gate is separate, default-off, and local only", () => {
  const birth = { ...env, E2EE_NATIVE_MLS_REQUIRED_PILOT: "true" };
  const enabled = { ...birth, E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT: "true" };
  const check = (values: NodeJS.ProcessEnv, allowed = [origin]) =>
    nativeMlsExistingPolicyPilotEnabled(values, nativeMlsDevicePilotOrigin(values, allowed));
  assert.equal(check(env), false);
  assert.equal(check(birth), false);
  assert.equal(check(enabled), true);
  assert.equal(nativeMlsCutoverPilotEnabled(enabled, nativeMlsDevicePilotOrigin(enabled, [origin])), false);
  for (const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "E2EE_NATIVE_MLS_GROUP_PILOT", "E2EE_NATIVE_MLS_REQUIRED_PILOT", "E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT"]) {
    assert.equal(check({ ...enabled, [key]: "false" }), false);
    assert.equal(check({ ...enabled, [key]: undefined }), false);
  }
  for (const VERCEL_ENV of ["production", "preview"]) assert.equal(check({ ...enabled, NODE_ENV: "development", VERCEL_ENV }), false);
  assert.equal(check({ ...enabled, NODE_ENV: "production" }), false);
  assert.equal(check(enabled, ["http://localhost:3002"]), false);
  assert.equal(check({ ...enabled, E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED: "true" }), false);
});

test("wide group capacity requires existing-policy and all local gates, never a production shortcut", () => {
  const values = { ...env, E2EE_NATIVE_MLS_REQUIRED_PILOT: "true", E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT: "true", E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT: "true" };
  const enabled = (v: NodeJS.ProcessEnv) => nativeMlsWide16PilotEnabled(v, nativeMlsDevicePilotOrigin(v, [origin]));
  assert.equal(enabled(values), true);
  for (const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "E2EE_NATIVE_MLS_GROUP_PILOT", "E2EE_NATIVE_MLS_REQUIRED_PILOT", "E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT", "E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT"]) {
    assert.equal(enabled({ ...values, [key]: undefined }), false);
  }
  for (const VERCEL_ENV of ["preview", "production"]) assert.equal(enabled({ ...values, VERCEL_ENV }), false);
  assert.equal(enabled({ ...values, NODE_ENV: "production" }), false);
});

test("same-origin GET may advertise a wide group without making any originless request write-capable", () => {
  const values = { ...env, E2EE_NATIVE_MLS_REQUIRED_PILOT: "true", E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT: "true", E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT: "true" };
  const caps = (method: string, header: unknown, fetchSite: unknown, authenticated = true, config: NodeJS.ProcessEnv = values) =>
    nativeMlsWide16RequestCapabilities(config, nativeMlsDevicePilotOrigin(config, [origin]), { method, origin: header, fetchSite, authenticated });
  const off = { read: false, write: false };
  assert.deepEqual(caps("GET", undefined, "same-origin"), { read: true, write: false });
  assert.deepEqual(caps("POST", origin, "same-origin"), { read: true, write: true });
  for (const site of [undefined, "same-site", "cross-site", "none", ["same-origin"]]) assert.deepEqual(caps("GET", undefined, site), off);
  for (const header of ["null", "http://localhost:3077", [origin]]) assert.deepEqual(caps("GET", header, "same-origin"), off);
  for (const method of ["POST", "PUT", "HEAD"]) assert.deepEqual(caps(method, undefined, "same-origin"), off);
  assert.deepEqual(caps("GET", undefined, "same-origin", false), off);
  assert.deepEqual(caps("GET", undefined, "same-origin", true, env), off);
  assert.deepEqual(caps("GET", undefined, "same-origin", true, { ...values, VERCEL_ENV: "production" }), off);
});
