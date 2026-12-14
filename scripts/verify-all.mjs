#!/usr/bin/env node
/**
 * verify:all — pełna weryfikacja RC1 z uczciwym PASS/FAIL/SKIP.
 *
 * Zawsze (bez Dockera też): audyt i18n, audyt migracji (statyczny),
 * typecheck, testy jednostkowe web+api, build.
 * Z Dockerem dodatkowo: walidacja docker-compose.test.yml, migracje od
 * pustej bazy testowej, testy integracyjne, e2e (profil app).
 * Bez Dockera te kroki to SKIP z powodem — NIE zaliczenie.
 *
 *   pnpm verify:all [-- --quick] [-- --no-docker] [-- --skip-e2e]
 *
 * Exit code: 1 tylko gdy któryś WYKONANY krok padł. SKIP nie podnosi kodu,
 * ale jest wypisany w podsumowaniu — czytaj je, nie sam exit code.
 * Uwaga: typecheck/build wymagają klienta Prismy (db:generate pobiera
 * silnik z sieci). Jeśli generate padnie, raportujemy to wprost jako FAIL
 * kroku generate, a typecheck oznaczamy SKIP z tym powodem — nie udajemy.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  Reporter, dockerState, loadDotEnv, localBin, parseArgs, probeHttp,
  resolvePnpm, root, run, runPnpm, sleep,
} from "./lib/common.mjs";

const args = parseArgs();
loadDotEnv(".env");
const r = new Reporter("verify:all");
const pnpm = resolvePnpm();

function step(name, res, { tailLines = 25 } = {}) {
  if (res.status === 0) return r.pass(name);
  const tail = `${res.stdout}\n${res.stderr}`.trim().split(/\r?\n/).slice(-tailLines).join("\n");
  r.fail(name, `kod ${res.status}`);
  if (tail) console.log(tail.replace(/^/gm, "    "));
  return false;
}

function turboRun(task, extra = []) {
  return runPnpm([task, ...extra]);
}

// --- 1. Audyty statyczne (sam Node) ---
step("audyt i18n (scripts/check-i18n.mjs)", run("node", ["scripts/check-i18n.mjs"]));
step("audyt migracji statyczny (scripts/audit-migrations.mjs)", run("node", ["scripts/audit-migrations.mjs"]));

// --- 2. Klient Prismy (warunek typechecka api/db/server) ---
let prismaOk = existsSync(join(root, "packages/db/prisma/generated/client")) ||
  existsSync(join(root, "packages/db/node_modules/.prisma")) ||
  existsSync(join(root, "node_modules/.prisma"));
if (!prismaOk && pnpm && !args.quick) {
  const gen = runPnpm(["db:generate"]);
  prismaOk = gen.status === 0;
  if (prismaOk) r.pass("db:generate (klient Prismy)");
  else {
    r.fail("db:generate (klient Prismy)", `kod ${gen.status} — zwykle brak sieci do pobrania silnika Prismy`);
    console.log(`${gen.stdout}\n${gen.stderr}`.trim().split(/\r?\n/).slice(-10).join("\n").replace(/^/gm, "    "));
  }
} else if (prismaOk) r.pass("klient Prismy", "obecny w node_modules");
else r.skip("db:generate", pnpm ? "--quick" : "brak pnpm w PATH");

// --- 3. Typecheck ---
if (!pnpm) r.skip("typecheck", "brak pnpm w PATH (turbo wymaga binarki package managera) — corepack enable");
else if (!prismaOk) r.skip("typecheck", "brak klienta Prismy (patrz db:generate wyżej) — wynik byłby fałszywy");
else step("typecheck (turbo check-types)", turboRun("check-types"));

// --- 4. Testy jednostkowe ---
if (pnpm) {
  step("testy web (vitest)", runPnpm(["--filter", "web", "test"]));
  step("testy api (node --test)", runPnpm(["--filter", "@blabber/api", "test"]));
} else {
  const vitest = join(root, "apps/web/node_modules/.bin/vitest");
  existsSync(vitest)
    ? step("testy web (vitest, bez pnpm)", run(vitest, ["run"], { cwd: join(root, "apps/web") }))
    : r.skip("testy web", "brak pnpm i vitest — pnpm install");
  const tsx = join(root, "packages/api/node_modules/.bin/tsx");
  existsSync(tsx)
    ? step("testy api (tsx --test, bez pnpm)", run(tsx, ["--test", "src/**/*.test.ts"], { cwd: join(root, "packages/api") }))
    : r.skip("testy api", "brak pnpm i tsx — pnpm install");
}

// --- 5. Build ---
if (args.quick) r.skip("build", "--quick");
else if (pnpm) step("build (turbo build)", turboRun("build"));
else {
  // Turbo bez binarki pnpm nie ruszy — buduj web/server wprost binarkami.
  const vite = join(root, "apps/web/node_modules/.bin/vite");
  const tsdown = join(root, "apps/server/node_modules/.bin/tsdown");
  if (existsSync(vite)) step("build web (vite, bez pnpm)", run(vite, ["build"], { cwd: join(root, "apps/web") }));
  else r.skip("build web", "brak pnpm i vite — pnpm install");
  if (!prismaOk) r.skip("build server", "brak klienta Prismy (packages/db/prisma/generated) i brak pnpm do db:generate — build padłby na imporcie, nie na kodzie");
  else if (existsSync(tsdown)) step("build server (tsdown, bez pnpm)", run(tsdown, [], { cwd: join(root, "apps/server") }));
  else r.skip("build server", "brak pnpm i tsdown — pnpm install");
}

// --- 6. Docker: compose test + migracje od zera + integracja + e2e ---
const docker = dockerState();
const dockerSteps = ["docker-compose.test.yml (walidacja)", "migracje od pustej bazy testowej",
  "testy integracyjne", "e2e (Playwright)"];
if (args["no-docker"]) {
  for (const s of dockerSteps) r.skip(s, "--no-docker");
} else if (!docker.daemon || !docker.compose) {
  for (const s of dockerSteps) r.skip(s, `Docker niedostępny: ${docker.detail}`);
} else {
  const compose = ["compose", "-f", "docker-compose.test.yml"];
  const testDbUrl = "postgresql://blabber_test:blabber-test-password@localhost:55432/blabber_test?schema=public";
  step(dockerSteps[0], run("docker", [...compose, "config", "-q"]));

  console.log("  Startuję usługi testowe (postgres/redis/minio/mailpit)...");
  const up = run("docker", [...compose, "up", "-d", "postgres", "redis", "minio", "minio-init", "mailpit"]);
  if (up.status !== 0) {
    r.fail(dockerSteps[1], "docker compose up nie powiodło się");
    r.skip(dockerSteps[2], "usługi testowe nie wstały");
    r.skip(dockerSteps[3], "usługi testowe nie wstały");
  } else {
    // Czekaj na health Postgresa (max ~90 s).
    let ready = false;
    for (let i = 0; i < 45 && !ready; i++) {
      const h = run("docker", [...compose, "exec", "-T", "postgres", "pg_isready", "-U", "blabber_test", "-d", "blabber_test"]);
      ready = h.status === 0;
      if (!ready) await sleep(2000);
    }
    if (!ready) {
      r.fail(dockerSteps[1], "Postgres testowy nie odpowiada po 90 s (docker compose -f docker-compose.test.yml logs postgres)");
      r.skip(dockerSteps[2], "brak bazy testowej");
      r.skip(dockerSteps[3], "brak bazy testowej");
    } else if (!pnpm) {
      r.skip(dockerSteps[1], "brak pnpm (prisma migrate deploy)");
      r.skip(dockerSteps[2], "migracje niewykonane");
      r.skip(dockerSteps[3], "migracje niewykonane");
    } else {
      // Migracje na świeżym wolumenie testowym = od pustej bazy.
      // UWAGA: wolumen testowy zachowuje dane między uruchomieniami;
      // pełny reset: docker compose -f docker-compose.test.yml down -v
      const mig = runPnpm(["--filter", "@blabber/db", "exec", "prisma", "migrate", "deploy"],
        { env: { DATABASE_URL: testDbUrl } });
      const migOk = step(dockerSteps[1], mig);
      if (migOk) {
        step(dockerSteps[2], run("node", ["scripts/test-integration.mjs"],
          { env: { DATABASE_URL: testDbUrl, REDIS_URL: "redis://:blabber-test-redis@localhost:56379" } }));
      } else r.skip(dockerSteps[2], "migracje padły");

      if (args["skip-e2e"]) r.skip(dockerSteps[3], "--skip-e2e");
      else {
        console.log("  Buduję i startuję aplikację testową (profil app) — może potrwać kilka minut...");
        const appUp = run("docker", [...compose, "--profile", "app", "up", "-d", "--build"]);
        if (appUp.status !== 0) r.fail(dockerSteps[3], "build/start profilu app padł (logi: docker compose -f docker-compose.test.yml logs)");
        else {
          let webOk = false;
          for (let i = 0; i < 45 && !webOk; i++) {
            webOk = (await probeHttp("http://localhost:3301/", { timeoutMs: 3000 })).ok;
            if (!webOk) await sleep(2000);
          }
          if (!webOk) r.fail(dockerSteps[3], "web testowy (3301) nie odpowiada po 90 s");
          else step(dockerSteps[3],
            run("node", ["scripts/test-e2e.mjs"], { env: { E2E_BASE_URL: "http://localhost:3301" } }));
        }
      }
    }
  }
  console.log("  Usługi testowe zostają uruchomione. Sprzątanie: docker compose -f docker-compose.test.yml down -v");
}

process.exit(r.summary());
