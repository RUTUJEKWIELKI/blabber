import assert from "node:assert/strict";
import test from "node:test";
import { nativeMlsPreviewBirthCapability, nativeMlsPreviewConfiguration, verifyNativeMlsPreviewAdmission, type NativeMlsPreviewAdmission } from "./native-mls-preview";
import { nativeMlsDevicePilotOrigin } from "./native-mls-device";
import { nativeMlsDmV2PilotEnabled } from "./native-mls-dm-v2";
import { nativeMlsDmV3PilotEnabled, nativeMlsExistingPolicyPilotEnabled, nativeMlsRequiredPilotEnabled, nativeMlsCutoverPilotEnabled, nativeMlsWide16PilotEnabled } from "./native-mls-dm-v3";
import { nativeMlsMediaV3PilotEnabled, nativeMlsMediaV2PilotEnabled } from "./native-mls-media";
import { nativeMlsHistoryArchivePilotEnabled } from "./native-mls-history-archive";

const databaseId = "1".repeat(32), databaseName = `incommon_e2ee_preview_${databaseId}`;
const origin = "https://synthetic-build-001.vercel.app";
const config: NodeJS.ProcessEnv = {
  NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: new URL(origin).hostname,
  E2EE_NATIVE_MLS_PREVIEW_PILOT: "true", E2EE_NATIVE_MLS_PREVIEW_DB_ID: databaseId, E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET: "2".repeat(64),
  E2EE_NATIVE_MLS_DEVICE_PILOT: "true", E2EE_NATIVE_MLS_DM_PILOT: "true", E2EE_NATIVE_MLS_DM_RESTART_PILOT: "true",
  E2EE_NATIVE_MLS_GROUP_PILOT: "true", E2EE_NATIVE_MLS_REQUIRED_PILOT: "true", WORKER_DISABLED: "true",
  CORS_ORIGIN: "https://preview.invalid", BETTER_AUTH_URL: "https://preview.invalid", POLAR_SUCCESS_URL: "https://preview.invalid",
  BETTER_AUTH_SECRET: "preview-only-use-separate-auth-secret", POLAR_ACCESS_TOKEN: "preview-no-polar",
  DATABASE_URL: `postgresql://${databaseName}:fixture-not-a-credential@ep-fixture.example.test/${databaseName}?sslmode=require&channel_binding=require`
};
const expected = {databaseName, databaseRole: databaseName, webOrigin: origin};
// Pure setup fixtures: no real hosted environment or provider is contacted.
const fakeDb = (rows: unknown[]) => ({ $queryRaw: async () => rows } as never);

test("hosted config is exact, disposable, independently opted-in; ordinary production stays unchanged", () => {
  assert.equal(nativeMlsPreviewConfiguration(config)?.origin, origin);
  assert.equal(nativeMlsPreviewConfiguration({ ...config, E2EE_NATIVE_MLS_WEB_ORIGIN: origin })?.origin, origin);
  assert.equal(nativeMlsPreviewConfiguration({ ...config, VERCEL_ENV: "production" }), undefined);
  assert.equal(nativeMlsPreviewConfiguration({ ...config, E2EE_NATIVE_MLS_PREVIEW_PILOT: undefined }), undefined);
  for (const extra of [
    { NODE_ENV: "test" }, { VERCEL: undefined }, { VERCEL_ENV: "development" }, { VERCEL_TARGET_ENV: "production" },
    { VERCEL_URL: "incommon.rocks" }, { VERCEL_URL: "a.vercel.app.evil.test" }, { VERCEL_URL: "https://a.vercel.app" },
    { E2EE_NATIVE_MLS_WEB_ORIGIN: origin+"/" }, { E2EE_NATIVE_MLS_WEB_ORIGIN: "https://www.incommon.rocks" },
    { CORS_ORIGIN: `${origin},https://www.incommon.rocks` }, { BETTER_AUTH_URL: "https://www.incommon.rocks" },
    { BETTER_AUTH_SECRET: "inherited" }, { E2EE_NATIVE_MLS_PREVIEW_AUTH_SECRET: "short" }, { POLAR_ACCESS_TOKEN: "inherited" }, { POLAR_ACCESS_TOKEN: undefined }, { POLAR_ACCESS_TOKEN: "" },
    { DATABASE_URL: "postgresql://ordinary:fixture@ep.example.test/neondb?sslmode=require" },
    { DATABASE_URL: config.DATABASE_URL!.replace(`/${databaseName}?`, "/neondb?") },
    { DATABASE_URL: config.DATABASE_URL!.replace(`${databaseName}:`, "ordinary:") },
    { DATABASE_URL: config.DATABASE_URL!+"&options=override" }, { DATABASE_URL: config.DATABASE_URL!+"&sslmode=disable" },
    { DATABASE_URL: config.DATABASE_URL!.replace("sslmode=require", "sslmode=disable") },
    { DATABASE_URL_POOLED: "inherited" }, { DATABASE_URL_UNPOOLED: "inherited" }, { POSTGRES_URL: "inherited" }, { NEON_AUTH_BASE_URL: "inherited" },
    { E2EE_NATIVE_MLS_PREVIEW_DB_ID: "" }, { REDIS_URL: "inherited" }, { SMTP_HOST: "inherited" }, { S3_BUCKET: "inherited" },
    { GOOGLE_CLIENT_ID: "inherited" }, { PASSKEY_RP_ID: "inherited" }, { VAPID_PRIVATE_KEY: "inherited" }, { WORKER_DISABLED: "false" },
    { E2EE_NATIVE_MLS_PRODUCTION_PILOT: "true" }, { E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT: "true" }, { E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT: "true" },
    { E2EE_NATIVE_MLS_CUTOVER_PILOT: "true" }, { E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT: "true" },
    { E2EE_NATIVE_MLS_MEDIA_PILOT: "true" }, { E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT: "true" }, { E2EE_MATRIX_BOUND_ENABLED: "true" }
  ]) assert.throws(() => nativeMlsPreviewConfiguration({ ...config, ...extra }), /NATIVE_MLS_PREVIEW_ISOLATION_REQUIRED/);
});

test("canonical production group and file extensions never mount on the isolated preview",()=>{
  for(const key of ["E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT","E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT"]){
    assert.ok(nativeMlsPreviewConfiguration({...config,[key]:"false"}));
    for(const value of ["true","1","TRUE"])assert.throws(()=>nativeMlsPreviewConfiguration({...config,[key]:value}),/NATIVE_MLS_PREVIEW_ISOLATION_REQUIRED/);
  }
});

test("real DB marker/role verification is mandatory before creating the limited preview capability", async () => {
  const scope = nativeMlsPreviewConfiguration(config)!;
  for (const invalid of [[], [expected, expected], [{...expected, databaseName:"neondb"}], [{...expected, databaseRole:"neondb_owner"}], [{...expected, webOrigin:"https://other.vercel.app"}]]) {
    await assert.rejects(verifyNativeMlsPreviewAdmission(scope, fakeDb(invalid)), /NATIVE_MLS_PREVIEW_ISOLATION_REQUIRED/);
  }
  await assert.rejects(verifyNativeMlsPreviewAdmission(scope, { $queryRaw: async () => { throw Error("sensitive-provider-error"); } } as never), error => error instanceof Error && !error.message.includes("sensitive-provider-error"));
  assert.equal(nativeMlsDevicePilotOrigin(config, [origin]), undefined);
  assert.equal(nativeMlsDevicePilotOrigin(config, [origin], { origin, databaseName, databaseId } as NativeMlsPreviewAdmission), undefined);
  const proof = await verifyNativeMlsPreviewAdmission(scope, fakeDb([expected]));
  assert.equal(nativeMlsDevicePilotOrigin(config, [origin], proof), origin);
  assert.equal(nativeMlsDevicePilotOrigin(config, [origin, "https://other.vercel.app"], proof), undefined);
  assert.equal(nativeMlsDmV2PilotEnabled(config, origin), false);
  assert.equal(nativeMlsDmV3PilotEnabled(config, origin, proof), true);
  assert.equal(nativeMlsRequiredPilotEnabled(config, origin, proof), true);
  assert.equal(nativeMlsDmV3PilotEnabled(config, origin), false);
  assert.equal(nativeMlsDmV3PilotEnabled({ ...config, VERCEL_ENV: "production" }, origin, proof), false);
  assert.equal(nativeMlsDmV3PilotEnabled({ ...config, E2EE_NATIVE_MLS_PREVIEW_PILOT: "false" }, origin, proof), false);
  for(const key of ["E2EE_NATIVE_MLS_DEVICE_PILOT", "E2EE_NATIVE_MLS_DM_PILOT", "E2EE_NATIVE_MLS_DM_RESTART_PILOT", "E2EE_NATIVE_MLS_GROUP_PILOT"]) assert.equal(nativeMlsDmV3PilotEnabled({ ...config, [key]: "false" }, origin, proof), false);
  assert.equal(nativeMlsRequiredPilotEnabled({ ...config, E2EE_NATIVE_MLS_REQUIRED_PILOT: "false" }, origin, proof), false);
  assert.equal(nativeMlsDmV3PilotEnabled(config, "https://other.vercel.app", proof), false);
  assert.equal(nativeMlsDmV3PilotEnabled({ ...config, E2EE_NATIVE_MLS_PREVIEW_DB_ID: "3".repeat(32) }, origin, proof), false);
  assert.equal(nativeMlsExistingPolicyPilotEnabled({ ...config, E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT: "true" }, origin), false);
  assert.equal(nativeMlsWide16PilotEnabled({ ...config, E2EE_NATIVE_MLS_V3_CAPACITY_16_PILOT: "true" }, origin), false);
  assert.equal(nativeMlsCutoverPilotEnabled({ ...config, E2EE_NATIVE_MLS_CUTOVER_PILOT: "true" }, origin), false);
  assert.equal(nativeMlsMediaV2PilotEnabled({ ...config, E2EE_NATIVE_MLS_MEDIA_PILOT: "true" }, origin), false);
  assert.equal(nativeMlsMediaV3PilotEnabled({ ...config, E2EE_NATIVE_MLS_GROUP_MEDIA_PILOT: "true" }, origin), false);
  assert.equal(nativeMlsHistoryArchivePilotEnabled({ ...config, E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT: "true" }, origin), false);
});

test("preview birth context uses only authenticated exact-origin POST and the verified server admission", async () => {
  const proof=await verifyNativeMlsPreviewAdmission(nativeMlsPreviewConfiguration(config)!,fakeDb([expected]));
  const req={authenticated:true,method:"POST",origin,requiredEnabled:true};
  assert.deepEqual(nativeMlsPreviewBirthCapability(config,proof,req),{origin,databaseId});
  for(const extra of [{authenticated:false},{method:"GET"},{origin:undefined},{origin:"https://other.vercel.app"},{origin:[origin]},{requiredEnabled:false}]) {
    assert.equal(nativeMlsPreviewBirthCapability(config,proof,{...req,...extra}),undefined);
  }
  assert.equal(nativeMlsPreviewBirthCapability(config,undefined,req),undefined);
  assert.equal(nativeMlsPreviewBirthCapability(config,{origin,databaseId,databaseName},req),undefined);
  assert.equal(nativeMlsPreviewBirthCapability({...config,VERCEL_ENV:"production"},proof,req),undefined);
});
