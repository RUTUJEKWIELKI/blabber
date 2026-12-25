// Actual Better Auth signup, browser WebCrypto + Rust/WASM and Fastify HTTP + disposable PostgreSQL.
// This exercises candidate enrollment only; no real user, directory trust or ordinary conversation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import { createPrismaClient } from "@blabber/db";
const env = process.env;
assert.equal(env.CI, "true");
assert.equal(env.NODE_ENV, "test");
const api = new URL(env.BETTER_AUTH_URL).origin,
  web = new URL(env.CORS_ORIGIN).origin,
  database = new URL(env.DATABASE_URL);
for (const address of [new URL(api), new URL(web), database])
  assert.equal(address.hostname, "127.0.0.1");
assert.equal(database.pathname, "/blabber_test");
assert.equal(database.username, "blabber");
assert.ok(
  new URL(api).port &&
    new URL(web).port &&
    api !== web &&
    new URL(api).protocol === "http:" &&
    new URL(web).protocol === "http:",
);
assert.ok(
  process.execArgv.some((x) => x.endsWith("/db/test/local-postgres.mjs")),
);
const experiment = new URL(
    "../../../experiments/native-mls-delivery/browser/",
    import.meta.url,
  ),
  requireExperiment = createRequire(new URL("package.json", experiment));
const { chromium } = requireExperiment("playwright-core");
const sdk = new URL(
  "node_modules/@wireapp/core-crypto/dist/corecrypto.js",
  experiment,
);
// Refuse checked-out deployment env files; the child receives only synthetic/local config.
for (const root of [
  new URL("../", import.meta.url),
  new URL("../../../", import.meta.url),
])
  for (const name of [".env", ".env.local", ".env.test", ".env.test.local"])
    assert.ok(
      !existsSync(new URL(name, root)),
      "Run only in a clean fixture checkout without deployment environment files",
    );
const assets = new Map([
  [
    "/native-device.mjs",
    [new URL("native-device.mjs", experiment), "application/javascript"],
  ],
  ...["corecrypto.js", "worker.js", "core_crypto_ffi.wasm"].map((file) => [
    "/wire/" + file,
    [
      new URL(file, sdk),
      file.endsWith(".wasm") ? "application/wasm" : "application/javascript",
    ],
  ]),
]);
// Only these known experimental test files are exposed on a loopback-only origin.
const pageServer = createServer(async (req, res) => {
  if (req.url === "/") {
    res
      .writeHead(200, { "Content-Type": "text/html" })
      .end(
        "<!doctype html><title>Local native MLS candidate acceptance</title>",
      );
    return;
  }
  const asset = assets.get(req.url);
  if (!asset) {
    res.writeHead(404).end();
    return;
  }
  try {
    res
      .writeHead(200, { "Content-Type": asset[1] })
      .end(await readFile(asset[0]));
  } catch {
    res.end();
  }
});
const db = createPrismaClient({ DATABASE_URL: env.DATABASE_URL });
const userIds = [],
  externalRequests = [];
let app, browser, exited;
async function startUser(name) {
  const context = await browser.newContext();
  await context.route("**/*", async (route) => {
    const origin = new URL(route.request().url()).origin;
    if (![api, web].includes(origin)) {
      externalRequests.push(origin);
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(web);
  const suffix = randomBytes(5).toString("hex");
  const actual = await page.evaluate(
    async ({ api, name, suffix }) => {
      const response = await fetch(api + "/api/auth/sign-up/email", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email: `${name}-${suffix}@example.test`,
          username: `${name}_${suffix}`,
          password: "Disposable-native-browser-password-1234",
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw Error("Local signup failed " + (result.code ?? response.status));
      return result.user.id;
    },
    { api, name, suffix },
  );
  assert.ok(actual);
  userIds.push(actual);
  return { id: actual, context, page };
}
async function device(client, mode) {
  return client.page.evaluate(
    async ({ api, mode, ownerId }) => {
      const { withNativeDevice, peerFingerprint } =
        await import("/native-device.mjs");
      const request = async (action, body) => {
        const response = await fetch(
          api + "/api/secure-messages/mls/device/" + action,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        if (!response.ok)
          throw Error("Local native endpoint rejected " + response.status);
        return response.json();
      };
      return withNativeDevice(
        {
          mode,
          ownerId,
          challenge: (body) => request("challenge", body),
          complete: (body) => request("complete", body),
        },
        async (device) => ({
          identity: device.identity,
          fingerprint: await peerFingerprint(device.identity),
        }),
      );
    },
    { api, mode, ownerId: client.id },
  );
}
try {
  assert.equal(
    await db.user.count(),
    0,
    "Require a fresh disposable fixture database",
  );
  await new Promise((ok, fail) => {
    pageServer.once("error", fail);
    pageServer.listen(Number(new URL(web).port), "127.0.0.1", ok);
  });
  app = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "../../packages/db/test/local-postgres.mjs",
      "src/index.ts",
    ],
    {
      stdio: ["ignore", "ignore", "inherit"],
      env: {
        PATH: env.PATH,
        HOME: env.HOME,
        LD_LIBRARY_PATH: env.LD_LIBRARY_PATH,
        CI: "true",
        NODE_ENV: "test",
        DATABASE_URL: env.DATABASE_URL,
        BETTER_AUTH_URL: api,
        CORS_ORIGIN: web,
        BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
        POLAR_ACCESS_TOKEN: "local-disposable-test-polar-token",
        POLAR_SUCCESS_URL: web,
        PORT: new URL(api).port,
        SERVER_LISTEN_SCOPE: "local",
        BETA_INVITE_ONLY: "false",
        HIBP_CHECK_ENABLED: "false",
        REDIS_URL: "",
        S3_ENDPOINT: "",
        S3_BUCKET: "",
        SMTP_HOST: "",
        SMTP_FROM: "",
        E2EE_MATRIX_BOUND_ENABLED: "false",
        E2EE_MATRIX_CONVERSATION_CUTOVER_ENABLED: "false",
        INCOMMON_IDENTITY_ENABLED: "false",
        E2EE_NATIVE_MLS_DEVICE_PILOT: "true",
        E2EE_NATIVE_MLS_WEB_ORIGIN: web,
      },
    },
  );
  exited = once(app, "exit");
  let ready = false;
  for (let n = 0; n < 100; n++) {
    if (app.exitCode !== null)
      throw Error("Local Fastify exited before health check");
    try {
      if ((await fetch(api + "/health")).ok) {
        ready = true;
        break;
      }
    } catch {}
    await delay(250);
  }
  assert.ok(ready);
  browser = await chromium.launch({
    executablePath: env.CHROMIUM_EXECUTABLE_PATH || undefined,
    headless: true,
  });
  const alice = await startUser("mlsba"),
    bob = await startUser("mlsbb");
  const a = await device(alice, "enroll"),
    b = await device(bob, "enroll");
  assert.equal(a.identity.expectedOwnerId, alice.id);
  assert.equal(b.identity.expectedOwnerId, bob.id);
  assert.notEqual(a.identity.accountUuid, b.identity.accountUuid);
  assert.notEqual(a.identity.mlsPublicKey, b.identity.mlsPublicKey);
  for (const entry of [a, b]) {
    const saved = await db.nativeMlsDevice.findUnique({
      where: { id: entry.identity.deviceId },
      include: { identity: true },
    });
    assert.ok(saved && !saved.revokedAt);
    assert.equal(saved.ownerId, entry.identity.expectedOwnerId);
    assert.equal(saved.identity.accountUuid, entry.identity.accountUuid);
    assert.equal(saved.claimedMlsPublicKey, entry.identity.mlsPublicKey);
    assert.equal(saved.bindingPublicKey, entry.identity.bindingPublicKey);
    assert.equal(
      await db.secureInboxIdentity.count({
        where: { ownerId: entry.identity.expectedOwnerId },
      }),
      0,
    );
    assert.equal(
      await db.conversation.count({
        where: {
          createdById: entry.identity.expectedOwnerId,
          plaintextWritesClosed: true,
        },
      }),
      0,
    );
  }
  await alice.page.reload();
  assert.deepEqual(await device(alice, "check"), a);
  await bob.page.reload();
  assert.deepEqual(await device(bob, "check"), b);
  assert.equal(
    await bob.page.evaluate(
      async ({ api, ownerId, deviceId }) =>
        (
          await fetch(api + "/api/secure-messages/mls/device/challenge", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              expectedOwnerId: ownerId,
              operation: "check",
              deviceId,
            }),
          })
        ).status,
      { api, ownerId: bob.id, deviceId: a.identity.deviceId },
    ),
    404,
  );
  assert.equal(
    await alice.page.evaluate(
      async ({ api, ownerId, deviceId }) =>
        (
          await fetch(api + "/api/secure-messages/mls/device/revoke", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expectedOwnerId: ownerId, deviceId }),
          })
        ).status,
      { api, ownerId: alice.id, deviceId: a.identity.deviceId },
    ),
    200,
  );
  await assert.rejects(device(alice, "check"), /endpoint rejected 404/);
  assert.ok(
    (
      await db.nativeMlsDevice.findUnique({
        where: { id: a.identity.deviceId },
      })
    ).revokedAt,
  );
  assert.deepEqual(externalRequests, []);
  console.log(
    JSON.stringify({
      browser: browser.version(),
      actualBetterAuthBrowserSignups: 2,
      actualNativeHttpEnrollments: 2,
      actualMlsKeysMatchedPostgreSQL: true,
      credentialPersistedAfterReload: true,
      foreignDeviceRejected: true,
      revokedDeviceCheckRejected: true,
      noPlaintextFences: true,
      externalRequests: 0,
    }),
  );
} finally {
  await browser?.close();
  if (app && app.exitCode === null && app.signalCode === null)
    app.kill("SIGTERM");
  await exited?.catch(() => {});
  if (pageServer.listening) await new Promise((ok) => pageServer.close(ok));
  if (userIds.length)
    await db.user.deleteMany({ where: { id: { in: userIds } } });
  await db.$disconnect();
}
