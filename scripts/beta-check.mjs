#!/usr/bin/env node
/**
 * beta:check — kryteria z docs/beta-readiness.md jako checklist PASS/FAIL/SKIP.
 *
 * Sprawdza to, co da się sprawdzić automatycznie z tej maszyny: env
 * produkcyjne, Docker, pliki compose/Caddy, migracje (audyt statyczny +
 * obecność migracji beta), skrypty backup/restore, HTTPS config, sekrety
 * nie-dev, osiągalność /health (jeśli SERVER_URL ustawione). Kryteria
 * ludzkie (przetestowany restore, decyzje, regulamin) raportuje jako SKIP
 * z przypomnieniem — nie udaje, że je zweryfikował.
 *
 *   pnpm beta:check [-- --env=.env.production] [-- --url=https://api.example.com]
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Reporter, dockerState, parseArgs, parseEnvFile, probeHttp, root, run } from "./lib/common.mjs";
import { checkEnv } from "./lib/env-check.mjs";

const args = parseArgs();
const r = new Reporter("beta:check (kryteria: docs/beta-readiness.md)");
const envFile = args.env ?? ".env.production";

// --- Env produkcyjne / sekrety / HTTPS config ---
if (existsSync(join(root, envFile))) {
  const rows = checkEnv(parseEnvFile(join(root, envFile)), { production: true });
  const fails = rows.filter((x) => x.status === "FAIL");
  const warns = rows.filter((x) => x.status === "WARN");
  fails.length
    ? r.fail(`env produkcyjne (${envFile})`, fails.map((x) => `${x.name}: ${x.detail}`).join("; "))
    : r.pass(`env produkcyjne (${envFile})`, "sekrety nie-dev, originy HTTPS/WSS");
  for (const w of warns) r.warn(w.name, w.detail);
} else {
  r.skip(`env produkcyjne (${envFile})`, "brak pliku — cp .env.production.example .env.production i uzupełnij");
}

// --- Docker / compose ---
const docker = dockerState();
docker.daemon && docker.compose
  ? r.pass("Docker", docker.detail)
  : r.skip("Docker", `${docker.detail} — żywe środowisko niezweryfikowane z tej maszyny`);
for (const f of ["docker-compose.production.yml", "docker-compose.test.yml", "deploy/caddy/Caddyfile", ".env.production.example"])
  existsSync(join(root, f)) ? r.pass(`plik ${f}`) : r.fail(`plik ${f}`, "brak");
if (docker.daemon && existsSync(join(root, "docker-compose.production.yml"))) {
  const cfg = run("docker", ["compose", "-f", "docker-compose.production.yml",
    "--env-file", existsSync(join(root, envFile)) ? envFile : ".env.production.example", "config", "-q"]);
  cfg.status === 0
    ? r.pass("docker-compose.production.yml walidacja", "docker compose config -q")
    : r.fail("docker-compose.production.yml walidacja", `${cfg.stderr}`.trim().split(/\r?\n/).slice(-3).join(" "));
} else r.skip("walidacja compose produkcyjnego", "brak Dockera (YAML sprawdzony parserem w RC1, patrz docs/rc1-verify.md)");

// --- Migracje ---
const migDir = join(root, "packages/db/prisma/migrations");
const migrations = existsSync(migDir)
  ? readdirSync(migDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  : [];
migrations.some((m) => m.includes("beta_launch"))
  ? r.pass("migracja beta_launch", `obecna (łącznie migracji: ${migrations.length}); zastosowanie na żywej bazie: pnpm verify:all z Dockerem`)
  : r.fail("migracja beta_launch", "brak w packages/db/prisma/migrations");
const audit = run("node", ["scripts/audit-migrations.mjs"]);
audit.status === 0
  ? r.pass("audyt migracji statyczny")
  : r.fail("audyt migracji statyczny", "node scripts/audit-migrations.mjs zwraca błąd");

// --- Backup / restore / rollback ---
for (const f of ["scripts/backup.sh", "scripts/restore.sh", "scripts/deploy.sh", "scripts/rollback.sh", "scripts/doctor.sh"])
  existsSync(join(root, f)) ? r.pass(`skrypt ${f}`) : r.fail(`skrypt ${f}`, "brak");
r.skip("backup wykonany + restore przetestowany", "kryterium ludzkie: wykonaj backup i restore na bazę scratch, zapisz datę (docs/deployment.md)");
r.skip("harmonogram backupów poza hostem", "kryterium ludzkie: cron + kopia poza hostem, szyfrowana");

// --- Żywy serwer (opcjonalnie) ---
const url = (args.url ?? process.env.SERVER_URL ?? "").replace(/\/$/, "");
if (!url) r.skip("/health żywego serwera", "podaj --url=https://api.twojadomena.pl albo SERVER_URL");
else {
  const health = await probeHttp(`${url}/health`);
  if (!health.ok) r.fail("/health żywego serwera", `${url} nie odpowiada (${health.error})`);
  else {
    let body = null;
    try { body = JSON.parse(health.text); } catch { /* ignore */ }
    body?.status === "ok"
      ? r.pass("/health żywego serwera", `ok, usługi: ${JSON.stringify(body.services ?? {})}`)
      : r.fail("/health żywego serwera", `HTTP ${health.status}, status=${body?.status ?? "?"}`);
  }
  url.startsWith("https://")
    ? r.pass("TLS API", "https")
    : r.fail("TLS API", "adres API nie jest https://");
}

// --- Kryteria ludzkie z beta-readiness (przypomnienia, nie weryfikacja) ---
for (const item of [
  "BETA_INVITE_ONLY przetestowane na żywo (bez kodu odrzucone, z kodem działa, OAuth nowego konta zablokowane)",
  "SMTP: maile weryfikacji/resetu/zaproszeń dochodzą, nie do spamu",
  "Pierwszy admin (ADMIN_EMAILS) i panel Beta tylko dla adminów — sprawdzone w przeglądarce",
  "Polityka prywatności + regulamin opublikowane; testerzy wiedzą o braku E2EE DM",
  "Monitoring /health z zewnątrz + alarm; plan rollbacku przeczytany przez dyżurnego",
  "Decyzje: limit miejsc bety, tempo zaproszeń, kryteria zakończenia bety",
]) r.skip(item, "do odhaczenia ręcznie");

process.exit(r.summary());
