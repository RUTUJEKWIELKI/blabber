import assert from "node:assert/strict";
import { test } from "node:test";
import { docsMetadataBase } from "../src/lib/docs-origin.ts";

const vercel = {
  VERCEL_PROJECT_PRODUCTION_URL: "app.example.com",
  VERCEL_URL: "preview.example.com",
};

test("the configured docs origin overrides Vercel hosts", () => {
  const base = docsMetadataBase({ ...vercel, DOCS_ORIGIN: "https://docs.example.com/" });
  assert.equal(base.origin, "https://docs.example.com");
});

test("prefer the production domain, then the deployment, then local development", () => {
  assert.equal(docsMetadataBase(vercel).origin, "https://app.example.com");
  const deployment = docsMetadataBase({ VERCEL_URL: vercel.VERCEL_URL });
  assert.equal(deployment.origin, "https://preview.example.com");
  assert.equal(docsMetadataBase({ HOST: "ignored.example.com" }).origin, "http://localhost:4000");
});

test("reject non-origins without exposing the configured value", () => {
  for (const value of [
    "file:///tmp",
    "https://user:pass@example.com",
    "https://example.com/docs",
    "https://example.com/?key=private",
    "https://example.com/#fragment",
  ]) {
    assert.throws(() => docsMetadataBase({ DOCS_ORIGIN: value }), {
      message: "Docs metadata requires an HTTP(S) origin without credentials, path or query.",
    });
  }
});
