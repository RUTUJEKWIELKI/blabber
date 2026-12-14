#!/usr/bin/env node
/**
 * test:e2e — wrapper na Playwright z jasnym komunikatem, gdy środowisko
 * nie działa (zamiast ściany błędów timeoutów).
 *
 *   pnpm test:e2e                      # wymaga działającego web (E2E_BASE_URL)
 *   pnpm test:e2e -- --project=chromium
 *   pnpm test:e2e -- --force           # pomiń kontrolę osiągalności
 *
 * Środowisko: docker compose -f docker-compose.test.yml --profile app up -d --build
 * albo lokalnie pnpm dev:full. W CI serwery wstają przed tym krokiem.
 */
import { parseArgs, probeHttp, resolvePnpm, run } from "./lib/common.mjs";

const args = parseArgs();
const baseUrl = process.env.E2E_BASE_URL ?? "http://localhost:3001";

if (!args.force) {
  const probe = await probeHttp(baseUrl, { timeoutMs: 5000 });
  if (!probe.ok) {
    console.error(
      `E2E NIE URUCHOMIONE: ${baseUrl} nie odpowiada (${probe.error}).\n` +
        "Postaw środowisko:\n" +
        "  docker compose -f docker-compose.test.yml --profile app up -d --build\n" +
        "  E2E_BASE_URL=http://localhost:3301 pnpm test:e2e\n" +
        "albo lokalnie: pnpm dev:full (w drugim terminalu pnpm test:e2e).\n" +
        "Przeglądarki Playwrighta: pnpm exec playwright install chromium firefox webkit",
    );
    process.exit(2);
  }
}

const pnpm = resolvePnpm();
const passthrough = process.argv.slice(2).filter((a) => a !== "--force");
const cmd = pnpm
  ? { bin: pnpm.cmd, argv: [...pnpm.prefix, "exec", "playwright", "test", "--config", "e2e/playwright.config.ts", ...passthrough] }
  : { bin: "node_modules/.bin/playwright", argv: ["test", "--config", "e2e/playwright.config.ts", ...passthrough] };

const res = run(cmd.bin, cmd.argv, { inherit: true });
process.exit(res.status);
