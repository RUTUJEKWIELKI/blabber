#!/usr/bin/env node
/**
 * dev:full — infra z docker compose + migracje + web/server w trybie dev.
 *
 *   pnpm dev:full              # compose up -d, migracje, pnpm dev
 *   pnpm dev:full -- --no-migrate
 *   pnpm dev:full -- --infra-only
 *
 * Bez Dockera: jeśli DATABASE_URL jest ustawione (zewnętrzna baza), startuje
 * sama aplikacja z jasnym komunikatem; bez DATABASE_URL — błąd z instrukcją.
 */
import { spawn } from "node:child_process";
import {
  dockerState, loadDotEnv, parseArgs, probeTcp, resolvePnpm, root, run, runPnpm, sleep,
} from "./lib/common.mjs";

const args = parseArgs();
loadDotEnv(".env");
const docker = dockerState();
const pnpm = resolvePnpm();

if (!pnpm) {
  console.error("BŁĄD: brak pnpm w PATH. corepack enable && corepack prepare pnpm@12.26.0 --activate");
  process.exit(1);
}

async function waitForPostgres() {
  const port = process.env.POSTGRES_PORT ?? "5432";
  for (let i = 0; i < 30; i++) {
    if (await probeTcp("127.0.0.1", port, 1500)) return true;
    await sleep(2000);
  }
  return false;
}

if (docker.daemon && docker.compose) {
  console.log("Startuję infrastrukturę (docker compose up -d)...");
  const up = run("docker", ["compose", "up", "-d"], { inherit: true });
  if (up.status !== 0) {
    console.error("BŁĄD: docker compose up nie powiodło się. Zobacz: docker compose logs");
    process.exit(up.status);
  }
  if (!(await waitForPostgres())) {
    console.error("BŁĄD: Postgres nie odpowiada na porcie lokalnym po 60 s. Zobacz: docker compose ps / logs postgres");
    process.exit(1);
  }
  console.log("Postgres odpowiada.");
} else if (process.env.DATABASE_URL) {
  console.warn(
    `UWAGA: Docker niedostępny (${docker.detail}).\n` +
      "Tryb tylko-aplikacja: używam DATABASE_URL z .env. Redis/MinIO/LiveKit/coturn " +
      "muszą działać gdzie indziej albo funkcje opcjonalne zgłoszą 'not configured'.",
  );
} else {
  console.error(
    `BŁĄD: Docker niedostępny (${docker.detail}) i brak DATABASE_URL w .env.\n` +
      "Opcje:\n" +
      "  1. Zainstaluj/uruchom Docker i ponów: pnpm dev:full\n" +
      "  2. Ustaw DATABASE_URL na istniejącą bazę Postgres w .env i ponów.\n" +
      "Instrukcja: docs/START-HERE.md",
  );
  process.exit(1);
}

if (!args["no-migrate"]) {
  console.log("Generuję klienta Prismy i stosuję migracje (migrate deploy)...");
  const gen = runPnpm(["db:generate"], { inherit: true });
  if (gen.status !== 0) {
    console.error("BŁĄD: db:generate nie powiodło się (sieć przy pobieraniu silnika Prismy?). Migracje pominięte.");
    process.exit(gen.status);
  }
  const mig = runPnpm(["--filter", "@blabber/db", "exec", "prisma", "migrate", "deploy"], { inherit: true });
  if (mig.status !== 0) {
    console.error("BŁĄD: migracje nie przeszły. Sprawdź DATABASE_URL i logi Postgresa.");
    process.exit(mig.status);
  }
}

if (args["infra-only"]) {
  console.log("Infra działa (--infra-only). Aplikacja: pnpm dev");
  process.exit(0);
}

console.log("Startuję web + server (Ctrl+C kończy). Web: http://localhost:3001  API: http://localhost:3000");
const child = spawn(pnpm.cmd, [...pnpm.prefix, "dev"], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: process.env,
});
child.on("exit", (code) => process.exit(code ?? 1));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
