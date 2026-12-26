#!/usr/bin/env node
/** Offline consistency check for the exact reviewed candidate packages.
 * This is not a cryptographic audit or verification of a new source build.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const review = join(root, "docs/third-party/native-mls");
const manifest = JSON.parse(await readFile(join(review, "provenance.json"), "utf8"));
const lock = await readFile(join(root, "pnpm-lock.yaml"), "utf8");
const modules = join(root, "apps/web/node_modules");
const hash = async (path) => createHash("sha256").update(await readFile(path)).digest("hex");
const executables = async (packageRoot, directory) => {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await executables(packageRoot, path));
    else if (/\.(?:[cm]?js|wasm)$/i.test(entry.name)) {
      assert(entry.isFile(), "Unexpected executable file type");
      result.push(relative(packageRoot, path).replaceAll("\\", "/"));
    }
  }
  return result.sort();
};
assert.equal(manifest.schemaVersion, 1);
assert.deepEqual(manifest.packages.map(p => p.name).sort(), ["@wireapp/core-crypto", "age-encryption"]);
for (const item of manifest.packages) {
  const packageRoot = join(modules, item.name);
  const metadata = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
  assert.equal(metadata.name, item.name);
  assert.equal(metadata.version, item.version, `${item.name}: version requires renewed provenance review`);
  const key = item.name + "@" + item.version;
  const entry = lock.match(new RegExp(`^  ['"]?${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}['"]?:\\r?\\n    resolution: \\{integrity: ([^}]+)\\}`, "m"));
  assert.equal(entry?.[1], item.integrity, `${item.name}: lock integrity changed`);
  assert.equal(await hash(join(review, item.licenseFile)), item.licenseSha256, `${item.name}: notice changed`);
  const expected = Object.keys(item.executableSha256).sort();
  assert.deepEqual(await executables(packageRoot, join(packageRoot, "dist")), expected, `${item.name}: unexpected executable set`);
  for (const name of expected) assert.equal(await hash(join(packageRoot, name)), item.executableSha256[name], `${item.name}/${name}: bytes differ from reviewed package`);
  console.log(`${key}: ${expected.length} executable hashes and notice verified`);
}
console.log("Native MLS dependency consistency passed; independent release review still required.");
