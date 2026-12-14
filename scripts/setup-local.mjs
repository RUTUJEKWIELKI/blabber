#!/usr/bin/env node
/**
 * setup:local — przygotowanie środowiska deweloperskiego (Windows/Linux/macOS).
 *
 *   pnpm setup:local              # kontrole + .env z example (bez nadpisywania)
 *   pnpm setup:local -- --install # dodatkowo pnpm install
 *
 * Niczego nie nadpisuje: istniejący .env zostaje nietknięty.
 */
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  Reporter, dockerState, parseArgs, resolvePnpm, root, runPnpm, versionOf, which,
} from "./lib/common.mjs";

const args = parseArgs();
const r = new Reporter("setup:local");

const nodeMajor = Number(process.versions.node.split(".")[0]);
nodeMajor >= 20
  ? r.pass("Node", `v${process.versions.node}`)
  : r.fail("Node", `v${process.versions.node} — wymagany >= 20 (zalecany 22/24 LTS)`);

const pnpm = resolvePnpm();
if (pnpm) {
  const v = runPnpm(["--version"]);
  r.pass("pnpm", `${pnpm.label} ${v.stdout.trim()}`);
} else {
  r.fail(
    "pnpm",
    "brak w PATH. Zainstaluj: corepack enable && corepack prepare pnpm@12.26.0 --activate " +
      "(albo npm install -g pnpm@12.26.0)",
  );
}

const docker = dockerState();
if (docker.daemon && docker.compose) r.pass("Docker", docker.detail);
else if (docker.cli) r.warn("Docker", `${docker.detail}. Bez Dockera potrzebujesz własnego Postgresa (DATABASE_URL).`);
else r.warn("Docker", "brak w PATH — infra (Postgres/Redis/MinIO/LiveKit) nie wstanie z compose; " +
  "zainstaluj Docker Desktop / docker engine albo ustaw DATABASE_URL na zewnętrzną bazę.");

if (which("git")) r.pass("git", versionOf("git"));
else r.warn("git", "brak w PATH (potrzebny do aktualizacji kodu)");

// .env z example — tylko gdy brak.
const envPath = join(root, ".env");
if (existsSync(envPath)) r.pass(".env", "istnieje (nie nadpisuję)");
else if (existsSync(join(root, ".env.example"))) {
  copyFileSync(join(root, ".env.example"), envPath);
  r.pass(".env", "utworzony z .env.example — wartości są deweloperskie, tylko lokalnie");
} else r.fail(".env", "brak .env i .env.example");

// Pliki env aplikacji (varlock + BuildKit secrets w compose profilu app).
for (const app of ["apps/server/.env", "apps/web/.env"]) {
  if (existsSync(join(root, app))) r.pass(app, "istnieje");
  else r.warn(app, `brak — utwórz z .env (patrz docs/START-HERE.md); lokalny dev czyta też ../../.env.local`);
}

if (args.install) {
  if (!pnpm) r.fail("pnpm install", "brak pnpm");
  else {
    console.log("\nInstaluję zależności (pnpm install)...");
    const res = runPnpm(["install"], { inherit: true });
    res.status === 0 ? r.pass("pnpm install") : r.fail("pnpm install", `kod ${res.status}`);
  }
} else if (!existsSync(join(root, "node_modules"))) {
  r.warn("node_modules", "brak — uruchom: pnpm install (albo pnpm setup:local -- --install)");
} else r.pass("node_modules", "istnieje");

const code = r.summary();
console.log(`
Następne kroki:
  1. docker compose up -d            # Postgres/Redis/MinIO/LiveKit/coturn
  2. pnpm db:generate && pnpm --filter @blabber/db exec prisma migrate deploy
  3. pnpm dev:full                   # albo: pnpm dev (sam web+server)
  4. Otwórz http://localhost:3001 i zarejestruj konto.
     Pierwszy admin: ustaw ADMIN_EMAILS=twoj@email w .env i zrestartuj serwer.
Pełna instrukcja po polsku: docs/START-HERE.md`);
process.exit(code);
