#!/usr/bin/env node
/**
 * test:integration — proste testy HTTP przeciwko żywym usługom testowym.
 *
 * Oczekuje środowiska z docker-compose.test.yml (porty testowe) albo
 * lokalnego dev (porty domyślne). Adresy nadpisywalne env:
 *   SERVER_URL, WEB_URL, MAILPIT_URL, MINIO_URL, LIVEKIT_URL,
 *   DATABASE_URL (tylko host:port do próby TCP), REDIS_URL (host:port).
 *
 * Bez żadnych usług: SKIP z instrukcją, exit 0 (to nie jest zaliczenie).
 * Usługa osiągalna, ale zgłasza błąd (np. /health degraded): FAIL, exit 1.
 * Nie tworzy kont ani danych — tylko odczyty.
 */
import { Reporter, loadDotEnv, parseArgs, probeHttp, probeTcp } from "./lib/common.mjs";

const args = parseArgs();
loadDotEnv(".env");
const r = new Reporter("test:integration");

const serverUrl = (args.server ?? process.env.SERVER_URL ?? "http://localhost:3000").replace(/\/$/, "");
const webUrl = (args.web ?? process.env.WEB_URL ?? "http://localhost:3001").replace(/\/$/, "");
const mailpitUrl = (process.env.MAILPIT_URL ?? "http://localhost:58025").replace(/\/$/, "");
const minioUrl = (process.env.MINIO_URL ?? process.env.S3_ENDPOINT ?? "http://localhost:59000").replace(/\/$/, "");
const livekitUrl = (process.env.LIVEKIT_HTTP_URL ?? "http://localhost:57880").replace(/\/$/, "");

function hostPort(url, fallbackPort) {
  try {
    const u = new URL(url);
    return { host: u.hostname, port: u.port || fallbackPort };
  } catch {
    return null;
  }
}

let reachable = 0;

// --- API /health: najważniejszy sygnał (database/redis/storage/jobs) ---
const health = await probeHttp(`${serverUrl}/health`);
if (!health.ok) {
  r.skip("API /health", `${serverUrl} nie odpowiada (${health.error})`);
} else {
  reachable++;
  let body = null;
  try { body = JSON.parse(health.text); } catch { /* nie-JSON */ }
  if (health.status === 200 && body?.status === "ok")
    r.pass("API /health", `status=ok, usługi: ${JSON.stringify(body.services ?? {})}`);
  else if (body)
    r.fail("API /health", `HTTP ${health.status}, status=${body.status}, usługi: ${JSON.stringify(body.services ?? {})}`);
  else r.fail("API /health", `HTTP ${health.status}, odpowiedź nie jest JSON-em health`);
}

// --- Web: strona główna ---
const web = await probeHttp(`${webUrl}/`);
if (!web.ok) r.skip("Web /", `${webUrl} nie odpowiada (${web.error})`);
else {
  reachable++;
  web.status < 400 && /<html/i.test(web.text)
    ? r.pass("Web /", `HTTP ${web.status}, HTML`)
    : r.fail("Web /", `HTTP ${web.status}`);
}

// --- Postgres / Redis: próba TCP (bez logowania, bez sekretów w logu) ---
const db = process.env.DATABASE_URL ? hostPort(process.env.DATABASE_URL, "5432") : { host: "127.0.0.1", port: "55432" };
if (db && (await probeTcp(db.host, db.port))) { reachable++; r.pass("Postgres TCP", `${db.host}:${db.port}`); }
else r.skip("Postgres TCP", `${db?.host}:${db?.port} niedostępny`);

const redis = process.env.REDIS_URL ? hostPort(process.env.REDIS_URL, "6379") : { host: "127.0.0.1", port: "56379" };
if (redis && (await probeTcp(redis.host, redis.port))) { reachable++; r.pass("Redis TCP", `${redis.host}:${redis.port}`); }
else r.skip("Redis TCP", `${redis?.host}:${redis?.port} niedostępny (opcjonalny w dev)`);

// --- MinIO/Silo: health endpoint S3 ---
const minio = await probeHttp(`${minioUrl}/minio/health/live`);
if (!minio.ok) r.skip("MinIO/Silo health", `${minioUrl} nie odpowiada (${minio.error})`);
else {
  reachable++;
  minio.status === 200 ? r.pass("MinIO/Silo health", "HTTP 200") : r.fail("MinIO/Silo health", `HTTP ${minio.status}`);
}

// --- Mailpit: API skrzynki testowej ---
const mail = await probeHttp(`${mailpitUrl}/api/v1/messages?limit=1`);
if (!mail.ok) r.skip("Mailpit API", `${mailpitUrl} nie odpowiada (${mail.error}) — tylko środowisko testowe`);
else {
  reachable++;
  mail.status === 200 ? r.pass("Mailpit API", "HTTP 200") : r.fail("Mailpit API", `HTTP ${mail.status}`);
}

// --- LiveKit: HTTP root odpowiada (sygnalizacja WS na tym samym porcie) ---
const lk = await probeHttp(`${livekitUrl}/`);
if (!lk.ok) r.skip("LiveKit HTTP", `${livekitUrl} nie odpowiada (${lk.error}) — opcjonalny`);
else {
  reachable++;
  lk.status < 500 ? r.pass("LiveKit HTTP", `HTTP ${lk.status}`) : r.fail("LiveKit HTTP", `HTTP ${lk.status}`);
}

if (reachable === 0) {
  console.log(`
Żadna usługa nie odpowiada — testy integracyjne POMINIĘTE (SKIP), nie zaliczone.
Postaw środowisko testowe:
  docker compose -f docker-compose.test.yml up -d
  # migracje na bazę testową + aplikacja: patrz docs/rc1-verify.md
  pnpm test:integration
Albo lokalny dev: pnpm dev:full, potem pnpm test:integration`);
  process.exit(0);
}

process.exit(r.summary());
