#!/usr/bin/env node
/**
 * test:load — lekki test obciążeniowy HTTP (tylko node fetch, zero zależności).
 *
 *   pnpm test:load
 *   pnpm test:load -- --url=http://localhost:3000/health --concurrency=20 --duration=30
 *   pnpm test:load -- --url=http://localhost:3001/ --requests=500 --concurrency=10
 *
 * Opcje: --url, --concurrency (10), --duration s (10), --requests (zamiast duration),
 *        --method GET, --max-error-rate % (1), --allow-remote.
 * Bez --allow-remote odmawia adresów innych niż localhost — nie obciążaj
 * cudzych/produkcyjnych serwerów przez pomyłkę.
 */
import { isLocalhostUrl, parseArgs, probeHttp } from "./lib/common.mjs";

const args = parseArgs();
const url = args.url ?? process.env.LOAD_URL ?? "http://localhost:3000/health";
const concurrency = Math.max(1, Number(args.concurrency ?? 10));
const durationS = Math.max(1, Number(args.duration ?? 10));
const maxRequests = args.requests ? Number(args.requests) : Infinity;
const method = String(args.method ?? "GET").toUpperCase();
const maxErrorRate = Number(args["max-error-rate"] ?? 1);

if (!isLocalhostUrl(url) && !args["allow-remote"]) {
  console.error(`ODMAWIAM: ${url} nie jest localhost. Jeśli to Twój serwer i masz zgodę: --allow-remote`);
  process.exit(2);
}

const warm = await probeHttp(url, { timeoutMs: 5000, method: "GET" });
if (!warm.ok) {
  console.error(`BŁĄD: ${url} nie odpowiada (${warm.error}). Uruchom serwer (pnpm dev:full) i ponów.`);
  process.exit(2);
}
console.log(`Load: ${method} ${url}  concurrency=${concurrency}  ` +
  (maxRequests === Infinity ? `duration=${durationS}s` : `requests=${maxRequests}`));

const latencies = [];
const statuses = new Map();
let errors = 0;
let sent = 0;
const deadline = Date.now() + durationS * 1000;
const started = performance.now();

async function worker() {
  while (Date.now() < deadline && sent < maxRequests) {
    sent++;
    const t0 = performance.now();
    try {
      const res = await fetch(url, { method, signal: AbortSignal.timeout(15_000), redirect: "manual" });
      await res.arrayBuffer().catch(() => {});
      latencies.push(performance.now() - t0);
      statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
      if (res.status >= 500) errors++;
    } catch {
      latencies.push(performance.now() - t0);
      errors++;
      statuses.set("network-error", (statuses.get("network-error") ?? 0) + 1);
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, worker));
const elapsedS = (performance.now() - started) / 1000;
latencies.sort((a, b) => a - b);
const pct = (p) => latencies[Math.min(latencies.length - 1, Math.floor((latencies.length * p) / 100))] ?? 0;
const errorRate = latencies.length ? (errors / latencies.length) * 100 : 100;

console.log(`\nWynik: ${latencies.length} żądań w ${elapsedS.toFixed(1)} s (${(latencies.length / elapsedS).toFixed(1)} req/s)`);
console.log(`Statusy: ${[...statuses.entries()].map(([k, v]) => `${k}=${v}`).join("  ")}`);
console.log(`Błędy (5xx/sieć): ${errors} (${errorRate.toFixed(2)}%, limit ${maxErrorRate}%)`);
console.log(
  `Latencja ms: p50=${pct(50).toFixed(1)} p95=${pct(95).toFixed(1)} p99=${pct(99).toFixed(1)} ` +
    `max=${(latencies.at(-1) ?? 0).toFixed(1)}`,
);
console.log("Uwaga: to pomiar z jednej maszyny, bez TLS i bez logowania — orientacyjny, nie benchmark produkcyjny.");
process.exit(errorRate > maxErrorRate ? 1 : 0);
