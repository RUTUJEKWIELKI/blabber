import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { buildSite } from "./build.mjs";

const html = '<link href="./status.css"><link href="./icon.svg"><script type="module" src="./status.mjs"></script><a href="#database">Database</a><a href="/health">Raw health</a><a href="https://www.incommon.rocks/">App</a>';
const originals = {
  "index.html": html,
  "icon.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
  "status.css": 'body { background-image: url("./icon.svg"); }',
  "status.mjs": 'import { view } from "./status-history.mjs";\nexport const message = view;',
  "status-history.mjs": 'export { day as view } from "./status-data.mjs";',
  "status-data.mjs": 'export const day = "ready";',
};

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), "status-build-test-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const sourceDir = join(temp, "public");
  await mkdir(sourceDir);
  await Promise.all(Object.entries(originals).map(([name, body]) => writeFile(join(sourceDir, name), body)));
  return { sourceDir, outputDir: join(temp, "dist") };
}

test("entry HTML and the full dependency graph reference content-fingerprinted assets", async (t) => {
  const paths = await fixture(t);
  const output = await buildSite(paths);
  assert.deepEqual(Object.keys(output.assets).sort(), ["icon.svg", "status-data.mjs", "status-history.mjs", "status.css", "status.mjs"]);
  for (const name of Object.values(output.assets)) assert.match(name, /\.[0-9a-f]{20}\.[a-z]+$/);
  for (const source of ["status.css", "icon.svg", "status.mjs"]) assert.ok(output.html.includes(`/assets/${output.assets[source]}`));
  assert.ok(output.html.includes('href="/health"'));
  assert.ok(output.html.includes('href="#database"'));
  assert.ok(output.html.includes('href="https://www.incommon.rocks/"'));
  const published = await readdir(join(paths.outputDir, "assets"));
  assert.deepEqual(published.sort(), Object.values(output.assets).sort());
  assert.equal(await readFile(join(paths.outputDir, "index.html"), "utf8"), output.html);
  assert.equal(await readFile(join(paths.sourceDir, "index.html"), "utf8"), html);
  assert.equal(await readFile(join(paths.sourceDir, "status.mjs"), "utf8"), originals["status.mjs"]);
  assert.ok((await readFile(join(paths.outputDir, "assets", output.assets["status.css"]), "utf8")).includes(output.assets["icon.svg"]));

  const { pathToFileURL } = await import("node:url");
  const entry = await import(pathToFileURL(join(paths.outputDir, "assets", output.assets["status.mjs"])));
  assert.equal(entry.message, "ready", "every emitted module specifier resolves");
});

test("identical inputs are deterministic and changing a leaf updates only its dependents", async (t) => {
  const paths = await fixture(t);
  const initial = await buildSite(paths);
  assert.deepEqual(await buildSite(paths), initial);
  await writeFile(join(paths.sourceDir, "status-data.mjs"), "export const day = 'changed';");
  const updated = await buildSite(paths);
  for (const name of ["status-data.mjs", "status-history.mjs", "status.mjs"]) {
    assert.notEqual(updated.assets[name], initial.assets[name]);
  }
  for (const name of ["status.css", "icon.svg"]) assert.equal(updated.assets[name], initial.assets[name]);
  assert.ok(updated.html.includes(updated.assets["status.mjs"]));
  assert.ok(!updated.html.includes(initial.assets["status.mjs"]));
});

test("a missing or circular dependency fails before replacing the published HTML", async (t) => {
  const paths = await fixture(t);
  const initial = await buildSite(paths);
  await writeFile(join(paths.sourceDir, "status-data.mjs"), 'export { view as day } from "./status-history.mjs";');
  await assert.rejects(() => buildSite(paths), /Circular status asset reference/);
  await writeFile(join(paths.sourceDir, "status-data.mjs"), 'export { day } from "./missing.mjs";');
  await assert.rejects(() => buildSite(paths), { code: "ENOENT" });
  assert.equal(await readFile(join(paths.outputDir, "index.html"), "utf8"), initial.html);
});

test("Vercel builds only the fingerprinted output and bypasses HTML caching", async () => {
  const config = JSON.parse(await readFile(new URL("./vercel.json", import.meta.url), "utf8"));
  assert.equal(config.installCommand, "");
  assert.equal(config.buildCommand, "node build.mjs");
  assert.equal(config.outputDirectory, "dist");
  function cache(source) {
    return config.headers.find(rule => rule.source === source)?.headers
      .find(header => header.key === "Cache-Control")?.value;
  }
  assert.equal(cache("/"), "no-store");
  assert.equal(cache("/index.html"), "no-store");
  assert.equal(cache("/assets/(.*)"), "public, max-age=31536000, immutable");
  assert.ok(config.rewrites.some(rule => rule.source === "/history.json" && rule.destination.endsWith("/status-history/history.json")));
  assert.ok(config.rewrites.some(rule => rule.source === "/health" && rule.destination === "https://www.incommon.rocks/health"));
});
