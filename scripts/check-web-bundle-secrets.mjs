#!/usr/bin/env node
/**
 * check:web-bundle — fail if server secrets leaked into the web bundle.
 *
 *   node scripts/check-web-bundle-secrets.mjs [--dir=apps/web/dist]
 *                                             [--env=apps/server/.env]
 *
 * Three checks over every text asset in the bundle:
 * 1. Values from the server env file (when given / present) must not
 *    appear verbatim — the actual leak this guards against.
 * 2. Known server-secret names (non-@public entries of
 *    apps/server/.env.schema) must not appear in an assignment
 *    (NAME=... / NAME: "..."), which is how a leaked env object would
 *    be embedded. A bare name mention (docs/i18n strings) is fine.
 * 3. Generic credential shapes: postgres/redis URLs with a password,
 *    AWS access key ids, PEM private keys.
 *
 * Run it after `pnpm --filter web build` (or against the dist copied
 * out of the web image). Exit 1 lists file + check, never the value.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const TEXT_EXTENSIONS = new Set([
  ".js", ".mjs", ".css", ".html", ".json", ".txt", ".xml", ".svg", ".map",
]);

/** Non-public variable names from a varlock .env.schema. */
export function secretNamesFromSchema(schemaText) {
  const names = [];
  let pendingPublic = false;
  for (const line of schemaText.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) {
      if (trimmed.includes("@public")) pendingPublic = true;
      continue;
    }
    const match = trimmed.match(/^([A-Z][A-Z0-9_]*)=/);
    if (match) {
      if (!pendingPublic) names.push(match[1]);
      pendingPublic = false;
    } else if (trimmed) {
      pendingPublic = false;
    }
  }
  return names;
}

/** Values worth searching for: long enough and not obvious placeholders. */
export function secretValuesFromEnv(envText) {
  const values = [];
  for (const line of envText.split("\n")) {
    const match = line.trim().match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, "");
    if (value.length < 12) continue;
    if (/^(change|example|placeholder|your[-_]|xxx|test|dev|localhost)/i.test(value)) continue;
    values.push({ name: match[1], value });
  }
  return values;
}

const GENERIC_PATTERNS = [
  { label: "database/redis URL with password", pattern: /\b(?:postgres(?:ql)?|redis|rediss|mysql|mongodb(?:\+srv)?):\/\/[^\s"']+:[^\s"'@]+@/ },
  { label: "AWS access key id", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "PEM private key", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

/** Scan one file's text; returns findings without echoing secret values. */
export function scanBundleText(text, { secretNames = [], secretValues = [] } = {}) {
  const findings = [];
  for (const { name, value } of secretValues) {
    if (text.includes(value)) findings.push(`value of ${name} from the server env file`);
  }
  for (const name of secretNames) {
    const assignment = new RegExp(`\\b${name}\\s*[:=]\\s*["'\`][^"'\`]{4,}["'\`]`);
    if (assignment.test(text)) findings.push(`assignment embedding ${name}`);
  }
  for (const { label, pattern } of GENERIC_PATTERNS) {
    if (pattern.test(text)) findings.push(label);
  }
  return findings;
}

function listFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...listFiles(path));
    else if (TEXT_EXTENSIONS.has(path.slice(path.lastIndexOf(".")))) out.push(path);
  }
  return out;
}

function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).map((arg) => {
      const [key, value] = arg.replace(/^--/, "").split("=");
      return [key, value ?? true];
    }),
  );
  const dir = join(root, typeof args.dir === "string" ? args.dir : "apps/web/dist");
  if (!existsSync(dir)) {
    console.error(`ERROR: bundle directory not found: ${relative(root, dir)} (build the web app first)`);
    process.exit(1);
  }
  const schemaPath = join(root, "apps/server/.env.schema");
  const secretNames = existsSync(schemaPath)
    ? secretNamesFromSchema(readFileSync(schemaPath, "utf8"))
    : [];
  const envPath = join(
    root,
    typeof args.env === "string" ? args.env : "apps/server/.env",
  );
  const secretValues = existsSync(envPath)
    ? secretValuesFromEnv(readFileSync(envPath, "utf8"))
    : [];

  let failures = 0;
  const files = listFiles(dir);
  for (const file of files) {
    const findings = scanBundleText(readFileSync(file, "utf8"), { secretNames, secretValues });
    for (const finding of findings) {
      failures++;
      console.error(`FAIL ${relative(root, file)}: ${finding}`);
    }
  }
  if (failures) {
    console.error(`check:web-bundle: ${failures} finding(s) in ${files.length} files`);
    process.exit(1);
  }
  console.log(
    `check:web-bundle: clean (${files.length} files, ${secretNames.length} secret names, ` +
      `${secretValues.length} env values checked)`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
