import assert from "node:assert/strict";
import { test } from "node:test";

import {
  scanBundleText,
  secretNamesFromSchema,
  secretValuesFromEnv,
} from "./check-web-bundle-secrets.mjs";

test("schema parsing keeps only non-public names", () => {
  const schema = [
    "# @public @type=url",
    "BETTER_AUTH_URL=",
    "",
    "# @type=string(minLength=32)",
    "BETTER_AUTH_SECRET=",
    "# @optional",
    "DATABASE_URL=",
  ].join("\n");
  assert.deepEqual(secretNamesFromSchema(schema), ["BETTER_AUTH_SECRET", "DATABASE_URL"]);
});

test("env values skip placeholders and short values", () => {
  const env = [
    "BETTER_AUTH_SECRET=a-real-looking-secret-value",
    "DATABASE_URL=postgres://user:pass@host/db",
    "SMTP_PASS=changeme-please-now",
    "SHORT=abc",
  ].join("\n");
  assert.deepEqual(
    secretValuesFromEnv(env).map((entry) => entry.name),
    ["BETTER_AUTH_SECRET", "DATABASE_URL"],
  );
});

test("scan flags leaked values and assignments, not bare name mentions", () => {
  const options = {
    secretNames: ["BETTER_AUTH_SECRET"],
    secretValues: [{ name: "BETTER_AUTH_SECRET", value: "a-real-looking-secret-value" }],
  };
  assert.deepEqual(
    scanBundleText('const label = "BETTER_AUTH_SECRET is required";', options),
    [],
  );
  assert.equal(
    scanBundleText('x = "a-real-looking-secret-value";', options).length,
    1,
  );
  assert.equal(
    scanBundleText('env = { BETTER_AUTH_SECRET: "embedded-value" };', options).length,
    1,
  );
  assert.equal(
    scanBundleText('const db = "postgres://user:hunter2@db.internal/app";', options).length,
    1,
  );
});
