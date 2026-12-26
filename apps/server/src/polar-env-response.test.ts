import { spawnSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Run the actual Varlock Response patch in an isolated process, exactly as
// the server's Vercel initializer does. No real credentials or database calls.
const script = `
import assert from "node:assert/strict";
import { internal } from "varlock";
import { initTRPC } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
const graph = await internal.loadEnvGraph({ entryFilePaths: [process.env.TEST_SCHEMA], skipCache: true });
internal.checkForSchemaErrors(graph);
await graph.resolveEnvValues();
internal.checkForConfigErrors(graph);
process.env.__VARLOCK_ENV = JSON.stringify(graph.getSerializedGraph());
const { initVarlockRuntime } = await import("varlock/init");
initVarlockRuntime();
const t = initTRPC.create();
const status = { birthRequired:false, existing:"disabled", setupOwnerId:"test-owner", privateMessagingRequired:true, registeredPrivateDevice:false };
const router = t.router({ chat:t.router({nativeEncryptionPolicyStatus:t.procedure.query(()=>status)}), other:t.procedure.query(()=>({ok:true})) });
const request = (path) => fetchRequestHandler({endpoint:"/trpc", req:new Request("https://example.test/trpc/"+path+"?batch=1&input=%7B%7D"), router, createContext:()=>({})});
if (process.env.TEST_MODE === "collision") {
  // Reproduce a dummy value colliding with an ordinary enum; the scanner
  // must still reject this response rather than letting it escape.
  const result = await request("chat.nativeEncryptionPolicyStatus");
  assert.equal(result.status, 500);
} else {
  for (const path of ["chat.nativeEncryptionPolicyStatus", "chat.nativeEncryptionPolicyStatus,other"]) {
    const result = await request(path);
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.deepEqual(body[0].result.data, status);
    if (path.includes(",")) assert.deepEqual(body[1].result.data, {ok:true});
  }
  if (process.env.TEST_MODE === "real-token") {
    // A configured sensitive token is protected, even though optional.
    const leak = process.env.POLAR_ACCESS_TOKEN;
    assert.throws(() => new Response(JSON.stringify({token:leak})), /DETECTED LEAKED SENSITIVE CONFIG/);
  }
}
`;

for (const mode of ["absent", "empty", "collision", "real-token"]) {
  test(`optional Polar configuration preserves leak protection (${mode})`, () => {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "test",
      VARLOCK_TELEMETRY_DISABLED: "1",
      BETTER_AUTH_URL: "https://example.test",
      CORS_ORIGIN: "https://example.test",
      POLAR_SUCCESS_URL: "https://example.test",
      BETTER_AUTH_SECRET: "synthetic-fixture-auth-32-characters-or-more",
      DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/fixture_only",
      TEST_SCHEMA: fileURLToPath(new URL("../.env.schema", import.meta.url)),
      TEST_MODE: mode,
      ...(mode === "empty" ? { POLAR_ACCESS_TOKEN: "" } : mode === "collision" ? { POLAR_ACCESS_TOKEN: "disabled" } : mode === "real-token" ? { POLAR_ACCESS_TOKEN: "synthetic-fixture-polar-credential-961738a1" } : {}),
    };
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: fileURLToPath(new URL("../", import.meta.url)), env, encoding: "utf8", timeout: 15_000,
    });
    assert.equal(result.status, 0, `isolated regression failed: ${result.error?.message ?? result.stderr}`);
  });
}
