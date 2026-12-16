#!/usr/bin/env node
/**
 * verify:all — distinguish passing, failing and skipped RC1 checks.
 *
 * Run the i18n and migration audits, type checks, web and API tests and
 * the build. With Docker, also validate Compose, migrate an empty test
 * database, run integration checks and test the app profile with Playwright.
 *
 *   pnpm verify:all [-- --quick] [-- --no-docker] [-- --skip-e2e]
 *
 * A failed step returns exit code 1. Skips are reported separately.
 * If Prisma client generation fails, report that failure and skip dependent
 * checks rather than suggesting a problem in application code.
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
  r.fail(name, `exit code ${res.status}`);
  if (tail) console.log(tail.replace(/^/gm, "    "));
  return false;
}

function turboRun(task, extra = []) {
  return runPnpm([task, ...extra]);
}

// --- 1. Static audits (Node only) ---
step("i18n audit (scripts/check-i18n.mjs)", run("node", ["scripts/check-i18n.mjs"]));
step("static migration audit (scripts/audit-migrations.mjs)", run("node", ["scripts/audit-migrations.mjs"]));

// --- 2. Prisma client (required for API, DB and server type checks) ---
let prismaOk = existsSync(join(root, "packages/db/prisma/generated/client")) ||
  existsSync(join(root, "packages/db/node_modules/.prisma")) ||
  existsSync(join(root, "node_modules/.prisma"));
if (!prismaOk && pnpm && !args.quick) {
  const gen = runPnpm(["db:generate"]);
  prismaOk = gen.status === 0;
  if (prismaOk) r.pass("db:generate (Prisma client)");
  else {
    r.fail("db:generate (Prisma client)", `exit code ${gen.status} — check network access for the Prisma engine download`);
    console.log(`${gen.stdout}\n${gen.stderr}`.trim().split(/\r?\n/).slice(-10).join("\n").replace(/^/gm, "    "));
  }
} else if (prismaOk) r.pass("Prisma client", "available locally");
else r.skip("db:generate", pnpm ? "--quick" : "pnpm not found on PATH");

// --- 3. Typecheck ---
if (!pnpm) r.skip("typecheck", "pnpm not found on PATH (Turbo needs the package manager executable) — corepack enable");
else if (!prismaOk) r.skip("typecheck", "Prisma client missing; see db:generate above");
else step("typecheck (turbo check-types)", turboRun("check-types"));

// --- 4. Unit tests ---
if (pnpm) {
  step("web tests (vitest)", runPnpm(["--filter", "web", "test"]));
  step("API tests (node --test)", runPnpm(["--filter", "@blabber/api", "test"]));
} else {
  const vitest = join(root, "apps/web/node_modules/.bin/vitest");
  existsSync(vitest)
    ? step("web tests (vitest, without pnpm)", run(vitest, ["run"], { cwd: join(root, "apps/web") }))
    : r.skip("web tests", "pnpm and Vitest not found — pnpm install");
  const tsx = join(root, "packages/api/node_modules/.bin/tsx");
  existsSync(tsx)
    ? step("API tests (tsx --test, without pnpm)", run(tsx, ["--test", "src/**/*.test.ts"], { cwd: join(root, "packages/api") }))
    : r.skip("API tests", "pnpm and tsx not found — pnpm install");
}

// --- 5. Build ---
if (args.quick) r.skip("build", "--quick");
else if (pnpm) step("build (turbo build)", turboRun("build"));
else {
  // Without pnpm, run the web and server build tools directly.
  const vite = join(root, "apps/web/node_modules/.bin/vite");
  const tsdown = join(root, "apps/server/node_modules/.bin/tsdown");
  if (existsSync(vite)) step("build web (vite, without pnpm)", run(vite, ["build"], { cwd: join(root, "apps/web") }));
  else r.skip("build web", "pnpm and Vite not found — pnpm install");
  if (!prismaOk) r.skip("build server", "Prisma client missing (packages/db/prisma/generated) and pnpm unavailable for db:generate");
  else if (existsSync(tsdown)) step("build server (tsdown, without pnpm)", run(tsdown, [], { cwd: join(root, "apps/server") }));
  else r.skip("build server", "pnpm and tsdown not found — pnpm install");
}

// --- 6. Docker: test stack, clean migrations, integration and E2E ---
const docker = dockerState();
const dockerSteps = ["docker-compose.test.yml (validation)", "migrations from an empty test database",
  "integration tests", "e2e (Playwright)"];
if (args["no-docker"]) {
  for (const s of dockerSteps) r.skip(s, "--no-docker");
} else if (!docker.daemon || !docker.compose) {
  for (const s of dockerSteps) r.skip(s, `Docker unavailable: ${docker.detail}`);
} else {
  const compose = ["compose", "-f", "docker-compose.test.yml"];
  const testDbUrl = "postgresql://blabber_test:blabber-test-password@localhost:55432/blabber_test?schema=public";
  step(dockerSteps[0], run("docker", [...compose, "config", "-q"]));

  console.log("  Starting test services (postgres/redis/minio/mailpit)...");
  const up = run("docker", [...compose, "up", "-d", "postgres", "redis", "minio", "minio-init", "mailpit"]);
  if (up.status !== 0) {
    r.fail(dockerSteps[1], "docker compose up failed");
    r.skip(dockerSteps[2], "test services did not start");
    r.skip(dockerSteps[3], "test services did not start");
  } else {
    // Wait up to approximately 90 seconds for PostgreSQL.
    let ready = false;
    for (let i = 0; i < 45 && !ready; i++) {
      const h = run("docker", [...compose, "exec", "-T", "postgres", "pg_isready", "-U", "blabber_test", "-d", "blabber_test"]);
      ready = h.status === 0;
      if (!ready) await sleep(2000);
    }
    if (!ready) {
      r.fail(dockerSteps[1], "Test PostgreSQL instance did not respond within 90 seconds (docker compose -f docker-compose.test.yml logs postgres)");
      r.skip(dockerSteps[2], "test database unavailable");
      r.skip(dockerSteps[3], "test database unavailable");
    } else if (!pnpm) {
      r.skip(dockerSteps[1], "pnpm unavailable for prisma migrate deploy");
      r.skip(dockerSteps[2], "migrations did not run");
      r.skip(dockerSteps[3], "migrations did not run");
    } else {
      // A fresh test volume starts with an empty database.
      // Test volumes retain data between runs.
      // To remove test data: docker compose -f docker-compose.test.yml down -v
      const mig = runPnpm(["--filter", "@blabber/db", "exec", "prisma", "migrate", "deploy"],
        { env: { DATABASE_URL: testDbUrl } });
      const migOk = step(dockerSteps[1], mig);
      if (migOk) {
        step(dockerSteps[2], run("node", ["scripts/test-integration.mjs"],
          { env: { DATABASE_URL: testDbUrl, REDIS_URL: "redis://:blabber-test-redis@localhost:56379" } }));
      } else r.skip(dockerSteps[2], "migrations failed");

      if (args["skip-e2e"]) r.skip(dockerSteps[3], "--skip-e2e");
      else {
        console.log("  Building and starting the test app (app profile). This may take a few minutes...");
        const appUp = run("docker", [...compose, "--profile", "app", "up", "-d", "--build"]);
        if (appUp.status !== 0) r.fail(dockerSteps[3], "App profile build or startup failed (logs: docker compose -f docker-compose.test.yml logs)");
        else {
          let webOk = false;
          for (let i = 0; i < 45 && !webOk; i++) {
            webOk = (await probeHttp("http://localhost:3301/", { timeoutMs: 3000 })).ok;
            if (!webOk) await sleep(2000);
          }
          if (!webOk) r.fail(dockerSteps[3], "Test web app (port 3301) did not respond within 90 seconds");
          else step(dockerSteps[3],
            run("node", ["scripts/test-e2e.mjs"], { env: { E2E_BASE_URL: "http://localhost:3301" } }));
        }
      }
    }
  }
  console.log("  Test services are still running. To stop them and delete test volumes: docker compose -f docker-compose.test.yml down -v");
}

process.exit(r.summary());
