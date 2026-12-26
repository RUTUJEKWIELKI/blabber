// Build a test-only browser entry with the real production flags and Vite
// config. Nothing from this directory is a route or shipped application page.
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";
const out=await realpath(process.argv[2]);
assert.match(out,/^\/tmp\/incommon-prod-group-media-[A-Za-z0-9]+$/);
assert.equal(process.env.CI,"true");assert.equal(process.env.NODE_ENV,"production");
await build({root:process.cwd(),configFile:resolve("vite.config.ts"),publicDir:false,build:{outDir:out,emptyOutDir:false,rolldownOptions:{
  input:resolve("test/native-mls-group-media-probe.mjs"),output:{entryFileNames:"assets/fixture.js"},
}}});
