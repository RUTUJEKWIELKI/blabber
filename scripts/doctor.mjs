#!/usr/bin/env node
/**
 * doctor — diagnostyka: narzędzia, env (bez ujawniania sekretów), usługi.
 *   pnpm doctor [-- --production] [-- --url=https://api.example.com]
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  Reporter, dockerState, loadDotEnv, parseArgs, parseEnvFile, probeHttp, probeTcp,
  resolvePnpm, root, versionOf, which,
} from "./lib/common.mjs";
import { checkEnv } from "./lib/env-check.mjs";

const args = parseArgs();
const production = Boolean(args.production);
loadDotEnv(production ? ".env.production" : ".env");
const r = new Reporter(`doctor${production ? " (produkcja)" : ""}`);

r.pass("system", `${process.platform} ${process.arch}, Node v${process.versions.node}`);
const pnpm = resolvePnpm();
pnpm ? r.pass("pnpm", pnpm.label) : r.warn("pnpm", "brak w PATH (corepack enable)");
which("git") ? r.pass("git", versionOf("git")) : r.warn("git", "brak w PATH");
which("pg_dump") ? r.pass("pg_dump", versionOf("pg_dump")) : r.warn("pg_dump", "brak — backup.sh wymaga postgresql-client (albo trybu docker)");
const docker = dockerState();
docker.daemon ? r.pass("Docker", docker.detail) : r.warn("Docker", docker.detail);
if (docker.cli) {
  const ps = versionOf("docker", ["compose", "version"]);
  ps ? r.pass("docker compose", ps) : r.warn("docker compose", "brak pluginu compose v2");
}

const envFile = production ? ".env.production" : ".env";
if (existsSync(join(root, envFile))) {
  r.pass(envFile, "istnieje");
  for (const row of checkEnv(parseEnvFile(join(root, envFile)), { production }))
    r.add(production ? row.status : row.status === "FAIL" ? "WARN" : row.status, `env ${row.name}`, row.detail);
} else r.warn(envFile, production ? "brak — cp .env.production.example .env.production" : "brak — pnpm setup:local");

// Usługi lokalne / wskazane URL-em.
const serverUrl = (args.url ?? process.env.SERVER_URL ?? "http://localhost:3000").replace(/\/$/, "");
const health = await probeHttp(`${serverUrl}/health`);
if (health.ok) {
  let body = null;
  try { body = JSON.parse(health.text); } catch { /* ignore */ }
  body?.status === "ok"
    ? r.pass("API /health", `${serverUrl} ok ${JSON.stringify(body.services ?? {})}`)
    : r.warn("API /health", `${serverUrl} HTTP ${health.status} status=${body?.status ?? "?"}`);
} else r.warn("API /health", `${serverUrl} nie odpowiada (${health.error}) — serwer wyłączony?`);

for (const [name, host, port] of [
  ["Postgres", "127.0.0.1", process.env.POSTGRES_PORT ?? "5432"],
  ["Redis", "127.0.0.1", process.env.REDIS_PORT ?? "6379"],
  ["MinIO/Silo", "127.0.0.1", process.env.MINIO_PORT ?? "9000"],
  ["LiveKit", "127.0.0.1", process.env.LIVEKIT_PORT ?? "7880"],
]) {
  (await probeTcp(host, port, 1500))
    ? r.pass(name, `${host}:${port} nasłuchuje`)
    : r.warn(name, `${host}:${port} cisza (usługa wyłączona albo inny port w .env)`);
}

console.log("\nDalsza diagnostyka: docker compose ps / docker compose logs --tail=100 <usługa>; docs/START-HERE.md § Problemy.");
process.exit(r.summary());
