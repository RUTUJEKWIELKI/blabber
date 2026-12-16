#!/usr/bin/env node
/**
 * env:check — validate an environment file before deployment. Reject development
 * credentials and placeholders in production without displaying secrets.
 *
 *   node scripts/env-check.mjs --production [--file=.env.production]
 *   node scripts/env-check.mjs --file=.env            # development: warnings only
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Reporter, parseArgs, parseEnvFile, root } from "./lib/common.mjs";
import { checkEnv } from "./lib/env-check.mjs";

const args = parseArgs();
const production = Boolean(args.production);
const file = args.file ?? (production ? ".env.production" : ".env");
const path = join(root, file);

if (!existsSync(path)) {
  console.error(
    `ERROR: file not found: ${file}. ` +
      (production
        ? "Copy .env.production.example to .env.production and fill it in (docs/START-HERE.md)."
        : "Run pnpm setup:local."),
  );
  process.exit(1);
}

const r = new Reporter(`env:check ${file}${production ? " (production)" : ""}`);
for (const row of checkEnv(parseEnvFile(path), { production }))
  r.add(production ? row.status : row.status === "FAIL" ? "WARN" : row.status, row.name, row.detail);
process.exit(r.summary());
