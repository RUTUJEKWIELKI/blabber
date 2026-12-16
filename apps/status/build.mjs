import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const defaultSource = fileURLToPath(new URL("./public/", import.meta.url));
const defaultOutput = fileURLToPath(new URL("./dist/", import.meta.url));
const namePattern = /^[a-z\d][a-z\d._-]*\.(?:m?js|css|svg|png|webp|ico|woff2)$/i;

function fingerprint(name, body) {
  const ext = extname(name);
  const digest = createHash("sha256").update(body).digest("hex").slice(0, 20);
  return `${name.slice(0, -ext.length)}.${digest}${ext}`;
}

function contains(parent, child) {
  const from = relative(parent, child);
  return from === "" || (from !== ".." && !from.startsWith(`..${sep}`));
}

async function rewrite(input, pattern, transform) {
  let output = "";
  let last = 0;
  for (const match of input.matchAll(pattern)) {
    output += input.slice(last, match.index) + await transform(match);
    last = match.index + match[0].length;
  }
  return output + input.slice(last);
}

export async function buildSite({ sourceDir = defaultSource, outputDir = defaultOutput } = {}) {
  const source = resolve(sourceDir);
  const output = resolve(outputDir);
  if (contains(source, output) || contains(output, source)) {
    throw new Error("Status build source and output must use separate directories");
  }

  const assets = new Map();
  const visiting = new Set();

  async function visit(name) {
    if (!namePattern.test(name)) {
      throw new Error(`Unsupported status asset: ${name} (use a sibling asset in public/)`);
    }
    if (assets.has(name)) return assets.get(name);
    if (visiting.has(name)) throw new Error(`Circular status asset reference: ${name}`);
    visiting.add(name);
    let body = await readFile(join(source, name));

    if (/\.m?js$/i.test(name)) {
      // The standalone source uses ordinary static ESM declarations. Resolve
      // sibling specifiers (also side-effect and literal dynamic imports).
      // Reject unsupported specifiers rather than shipping a broken module.
      body = Buffer.from(await rewrite(
        body.toString("utf8"),
        /(\b(?:from\s+|import\s*(?:\(\s*)?))(["'])([^"'\r\n]+)\2/g,
        async ([, before, quote, specifier]) => {
          if (!specifier.startsWith("./")) {
            throw new Error(`Unsupported status module import: ${specifier}`);
          }
          return `${before}${quote}./${(await visit(specifier.slice(2))).name}${quote}`;
        },
      ));
    } else if (/\.css$/i.test(name)) {
      body = Buffer.from(await rewrite(
        body.toString("utf8"),
        /\burl\(\s*(["']?)(\.\/[^"')\s]+)\1\s*\)/g,
        async ([, quote, path]) => `url(${quote}./${(await visit(path.slice(2))).name}${quote})`,
      ));
    }

    const asset = { name: fingerprint(name, body), body };
    visiting.delete(name);
    assets.set(name, asset);
    return asset;
  }

  const html = await rewrite(
    await readFile(join(source, "index.html"), "utf8"),
    /(\b(?:src|href)\s*=\s*)(["'])(\.\/[^"'\r\n]+)\2/g,
    async ([, attribute, quote, path]) =>
      `${attribute}${quote}/assets/${(await visit(path.slice(2))).name}${quote}`,
  );
  if (!assets.size) throw new Error("Status HTML did not reference any local assets");

  // Write an entire dependency graph first. Existing fingerprints are not
  // mutated; a host can leave prior files available to older open pages.
  const destination = join(output, "assets");
  await mkdir(destination, { recursive: true });
  for (const { name, body } of assets.values()) {
    await writeFile(join(destination, name), body);
  }

  // Switch the entry point last so it never references an incomplete graph.
  const nextIndex = join(output, `.index-${randomUUID()}.tmp`);
  await writeFile(nextIndex, html, { flag: "wx" });
  await rename(nextIndex, join(output, "index.html"));
  return { html, assets: Object.fromEntries([...assets].map(([key, value]) => [key, value.name])) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { assets } = await buildSite();
  console.log(`Built standalone status with ${Object.keys(assets).length} fingerprinted assets.`);
}
