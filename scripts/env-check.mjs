#!/usr/bin/env node
/**
 * env:check — walidacja pliku env przed deployem. Odmawia dev sekretów
 * i placeholderów w produkcji. Nigdy nie wypisuje wartości.
 *
 *   node scripts/env-check.mjs --production [--file=.env.production]
 *   node scripts/env-check.mjs --file=.env            # tryb dev: tylko ostrzeżenia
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
    `BŁĄD: brak pliku ${file}. ` +
      (production
        ? "Skopiuj .env.production.example do .env.production i uzupełnij (docs/START-HERE.md)."
        : "Uruchom pnpm setup:local."),
  );
  process.exit(1);
}

const r = new Reporter(`env:check ${file}${production ? " (produkcja)" : ""}`);
for (const row of checkEnv(parseEnvFile(path), { production }))
  r.add(production ? row.status : row.status === "FAIL" ? "WARN" : row.status, row.name, row.detail);
process.exit(r.summary());
