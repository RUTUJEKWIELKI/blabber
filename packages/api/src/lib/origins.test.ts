import assert from "node:assert/strict";
import { test } from "node:test";

import { parseOrigins, passkeyRpConfig } from "@blabber/auth";

// Regression: the server CORS layer accepts a comma-separated
// CORS_ORIGIN list, so auth must parse the same list instead of feeding
// it to `new URL(...)`, which threw and killed the server at boot.

test("parseOrigins accepts a single origin and strips the trailing slash", () => {
  assert.deepEqual(parseOrigins("http://localhost:3001/"), ["http://localhost:3001"]);
});

test("parseOrigins accepts a comma-separated list, first entry canonical", () => {
  assert.deepEqual(parseOrigins("https://incommon.example, https://www.incommon.example/"), [
    "https://incommon.example",
    "https://www.incommon.example",
  ]);
});

test("parseOrigins dedupes and rejects an empty value", () => {
  assert.deepEqual(parseOrigins("https://a.example,https://a.example/"), ["https://a.example"]);
  assert.throws(() => parseOrigins(" , "), /at least one origin/);
});

test("passkeyRpConfig survives a comma-separated CORS_ORIGIN", () => {
  const config = passkeyRpConfig({
    BETTER_AUTH_URL: "https://api.incommon.example",
    BETTER_AUTH_SECRET: "test-secret",
    CORS_ORIGIN: "https://incommon.example,https://www.incommon.example",
  });
  assert.deepEqual(config.origin, [
    "https://api.incommon.example",
    "https://incommon.example",
    "https://www.incommon.example",
  ]);
});
