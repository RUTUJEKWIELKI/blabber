import assert from "node:assert/strict";
import test from "node:test";

import Fastify from "fastify";

import { registerPlatformRoutes } from "./platform";

test("disabled link previews never fetch destinations or return cacheable metadata", async (t) => {
  const app = Fastify({ logger: false });
  t.after(() => app.close());
  const webOrigin = "https://web.example.test";
  const outbound = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected network request");
  });
  registerPlatformRoutes(app as never, {
    db: {} as never,
    webOrigin,
    serverOrigin: "https://api.example.test",
  });

  for (const url of ["/link-preview", "/link-preview?url=https%3A%2F%2Fexample.test%2Farticle"]) {
    const response = await app.inject({ method: "GET", url });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { error: "link_preview_disabled" });
    assert.equal(response.headers["cache-control"], "no-store");
    assert.equal(response.headers["access-control-allow-origin"], webOrigin);
    assert.equal(response.headers.vary, "Origin");
  }
  assert.equal(outbound.mock.callCount(), 0);
});
