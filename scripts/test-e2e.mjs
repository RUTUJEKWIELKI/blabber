#!/usr/bin/env node
/**
 * test:e2e — check whether the web app is reachable before running Playwright.
 *
 *   pnpm test:e2e                      # requires a running app at E2E_BASE_URL
 *   pnpm test:e2e -- --project=chromium
 *   pnpm test:e2e -- --force           # skip the reachability check
 *
 * Start with docker compose -f docker-compose.test.yml --profile app up -d --build
 * or run pnpm dev:full locally. CI starts both servers before this step.
 */
import { parseArgs, probeHttp, resolvePnpm, run } from "./lib/common.mjs";

const args = parseArgs();
const baseUrl = process.env.E2E_BASE_URL ?? "http://localhost:3001";

if (!args.force) {
  const probe = await probeHttp(baseUrl, { timeoutMs: 5000 });
  if (!probe.ok) {
    console.error(
      `E2E NOT STARTED: ${baseUrl} is not responding (${probe.error}).\n` +
        "Start the test environment:\n" +
        "  docker compose -f docker-compose.test.yml --profile app up -d --build\n" +
        "  E2E_BASE_URL=http://localhost:3301 pnpm test:e2e\n" +
        "Or run pnpm dev:full locally, then pnpm test:e2e in a second terminal.\n" +
        "Install Playwright browsers: pnpm exec playwright install chromium firefox webkit",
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
