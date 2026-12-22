import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { IncommonSessionClient, PROCEDURES, procedureKind } from "../dist/index.js";

const origin = "https://api.example.test";

test("manifest covers every procedure in the tRPC inventory", (t) => {
  const inventoryPath = new URL(
    "../../../apps/fumadocs/content/docs/api/procedures.mdx", import.meta.url);
  if (!existsSync(inventoryPath)) {
    t.skip("inventory not present outside the monorepo");
    return;
  }
  const inventory = readFileSync(inventoryPath, "utf8");
  const expected = [...inventory.matchAll(/^\| `([a-zA-Z0-9_.]+)` \| (query|mutation) \|/gm)]
    .map((match) => ({ path: match[1], kind: match[2] }));
  assert.ok(expected.length >= 400, `inventory parsed: ${expected.length}`);
  assert.deepEqual(
    PROCEDURES.map(({ path, kind }) => ({ path, kind })), expected,
    "regenerate with: node scripts/generate-procedures.mjs");
});

test("every manifest procedure is callable through the api proxy", async (t) => {
  const seen = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen.push([url, init.method]);
    return Response.json({ result: { data: { ok: true } } });
  });
  const client = new IncommonSessionClient({ origin });
  for (const { path, kind } of PROCEDURES) {
    const node = path.split(".").reduce((acc, part) => acc?.[part], client.api);
    assert.equal(typeof node, "function", path);
    assert.deepEqual(await node({ probe: path }), { ok: true });
    const [url, method] = seen.at(-1);
    assert.ok(url.startsWith(`${origin}/trpc/${path}`), url);
    assert.equal(method, kind === "query" ? "GET" : "POST", path);
  }
  assert.equal(seen.length, PROCEDURES.length);
});

test("branch features are in the manifest with the right kinds", () => {
  assert.equal(procedureKind("user.myUsername"), "query");
  assert.equal(procedureKind("user.claimMyUsername"), "mutation");
  assert.equal(procedureKind("upload.createPresignedUpload"), "mutation");
  assert.equal(procedureKind("upload.deleteUpload"), "mutation");
  assert.equal(procedureKind("extras.deleteSpace"), "mutation");
  assert.equal(procedureKind("chat.readConversationImages"), "mutation");
  assert.equal(procedureKind("nope.nope"), undefined);
});
