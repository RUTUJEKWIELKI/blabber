#!/usr/bin/env node
/**
 * healthcheck — sprawdź /health serwera (do crona/monitoringu).
 *   node scripts/healthcheck.mjs [url]   # domyślnie $SERVER_URL albo localhost:3000
 * Exit 0 = status ok; 1 = degraded/błąd/brak odpowiedzi.
 */
import { probeHttp } from "./lib/common.mjs";

const base = (process.argv[2] ?? process.env.SERVER_URL ?? "http://localhost:3000").replace(/\/$/, "");
const res = await probeHttp(`${base}/health`, { timeoutMs: 8000 });
if (!res.ok) {
  console.error(`healthcheck FAIL: ${base}/health nie odpowiada (${res.error})`);
  process.exit(1);
}
let body = null;
try { body = JSON.parse(res.text); } catch { /* ignore */ }
console.log(`healthcheck ${base}/health -> HTTP ${res.status} status=${body?.status ?? "?"} ` +
  `services=${JSON.stringify(body?.services ?? {})}`);
process.exit(res.status === 200 && body?.status === "ok" ? 0 : 1);
