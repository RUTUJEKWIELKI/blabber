import assert from "node:assert/strict";
import test from "node:test";
import { nativeMlsDevicePilotOrigin, nativeMlsDeviceTranscript } from "./native-mls-device";

test("native device candidate endpoints are default-off, production-denied, and origin-pinned", () => {
  const local = "http://127.0.0.1:38318", prod = "https://www.incommon.rocks";
  const config = { NODE_ENV: "test", E2EE_NATIVE_MLS_DEVICE_PILOT: "true", E2EE_NATIVE_MLS_WEB_ORIGIN: local };
  assert.equal(nativeMlsDevicePilotOrigin({}, [local]), undefined);
  assert.equal(nativeMlsDevicePilotOrigin({ ...config, NODE_ENV: undefined }, [local]), undefined);
  assert.equal(nativeMlsDevicePilotOrigin({ ...config, NODE_ENV: "production" }, [local]), undefined);
  for (const VERCEL_ENV of ["production", "preview"]) {
    assert.equal(nativeMlsDevicePilotOrigin({ ...config, VERCEL_ENV }, [local]), undefined);
    assert.equal(nativeMlsDevicePilotOrigin({ ...config, NODE_ENV: "development", VERCEL_ENV }, [local]), undefined);
  }
  assert.equal(nativeMlsDevicePilotOrigin({ ...config, E2EE_NATIVE_MLS_WEB_ORIGIN: prod }, [local]), undefined);
  assert.equal(nativeMlsDevicePilotOrigin({ ...config, E2EE_NATIVE_MLS_WEB_ORIGIN: local + "/" }, [local + "/"]), undefined);
  assert.equal(nativeMlsDevicePilotOrigin(config, [local, prod]), local);
  assert.equal(nativeMlsDevicePilotOrigin({ ...config, E2EE_NATIVE_MLS_WEB_ORIGIN: prod }, [prod]), prod);
});
test("device proof uses the fixed domain label, recipient, operation, origin and expiry tuple", () => {
  const c = { id: "challenge", purpose: "enroll", deviceId: "device", ownerId: "owner", bindingPublicKey: "binding",
    origin: "https://preview.example.test", expiresAt: new Date("2026-12-24T16:00:00.001Z") };
  assert.deepEqual(JSON.parse(nativeMlsDeviceTranscript(c, "account", "mls")),
    ["incommon:native-mls-device:v1", "enroll", c.origin, "owner", "challenge", "device", "account",
      "2026-12-24T16:00:00.001Z", "binding", "mls"]);
});
