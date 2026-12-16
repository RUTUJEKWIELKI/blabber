#!/usr/bin/env node
/**
 * test:integration — read-only probes against a running test stack.
 *
 * Use docker-compose.test.yml or a local development environment.
 * Override endpoints with SERVER_URL, WEB_URL, MAILPIT_URL, MINIO_URL,
 * LIVEKIT_HTTP_URL, DATABASE_URL or REDIS_URL. Database and Redis probes
 * use only the hostname and port, never the credentials.
 *
 * If no service responds, report SKIP and exit 0. If a reachable service
 * reports an error (such as degraded health), report FAIL and exit 1.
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

// --- API /health: database, Redis, storage and jobs ---
const health = await probeHttp(`${serverUrl}/health`);
if (!health.ok) {
  r.skip("API /health", `${serverUrl} is not responding (${health.error})`);
} else {
  reachable++;
  let body = null;
  try { body = JSON.parse(health.text); } catch { /* not JSON */ }
  if (health.status === 200 && body?.status === "ok")
    r.pass("API /health", `status=ok, services: ${JSON.stringify(body.services ?? {})}`);
  else if (body)
    r.fail("API /health", `HTTP ${health.status}, status=${body.status}, services: ${JSON.stringify(body.services ?? {})}`);
  else r.fail("API /health", `HTTP ${health.status}, expected a JSON health response`);
}

// --- Web: home page ---
const web = await probeHttp(`${webUrl}/`);
if (!web.ok) r.skip("Web /", `${webUrl} is not responding (${web.error})`);
else {
  reachable++;
  web.status < 400 && /<html/i.test(web.text)
    ? r.pass("Web /", `HTTP ${web.status}, HTML`)
    : r.fail("Web /", `HTTP ${web.status}`);
}

// --- Postgres / Redis: TCP checks without authentication or logging secrets ---
const db = process.env.DATABASE_URL ? hostPort(process.env.DATABASE_URL, "5432") : { host: "127.0.0.1", port: "55432" };
if (db && (await probeTcp(db.host, db.port))) { reachable++; r.pass("Postgres TCP", `${db.host}:${db.port}`); }
else r.skip("Postgres TCP", `${db?.host}:${db?.port} unavailable`);

const redis = process.env.REDIS_URL ? hostPort(process.env.REDIS_URL, "6379") : { host: "127.0.0.1", port: "56379" };
if (redis && (await probeTcp(redis.host, redis.port))) { reachable++; r.pass("Redis TCP", `${redis.host}:${redis.port}`); }
else r.skip("Redis TCP", `${redis?.host}:${redis?.port} unavailable (optional in development)`);

// --- MinIO/Silo: S3 health endpoint ---
const minio = await probeHttp(`${minioUrl}/minio/health/live`);
if (!minio.ok) r.skip("MinIO/Silo health", `${minioUrl} is not responding (${minio.error})`);
else {
  reachable++;
  minio.status === 200 ? r.pass("MinIO/Silo health", "HTTP 200") : r.fail("MinIO/Silo health", `HTTP ${minio.status}`);
}

// --- Mailpit: test inbox API ---
const mail = await probeHttp(`${mailpitUrl}/api/v1/messages?limit=1`);
if (!mail.ok) r.skip("Mailpit API", `${mailpitUrl} is not responding (${mail.error}) — test environments only`);
else {
  reachable++;
  mail.status === 200 ? r.pass("Mailpit API", "HTTP 200") : r.fail("Mailpit API", `HTTP ${mail.status}`);
}

// --- LiveKit: HTTP root and WebSocket signaling share a port ---
const lk = await probeHttp(`${livekitUrl}/`);
if (!lk.ok) r.skip("LiveKit HTTP", `${livekitUrl} is not responding (${lk.error}) (optional)`);
else {
  reachable++;
  lk.status < 500 ? r.pass("LiveKit HTTP", `HTTP ${lk.status}`) : r.fail("LiveKit HTTP", `HTTP ${lk.status}`);
}

if (reachable === 0) {
  console.log(`
No services responded. Integration tests were SKIPPED, not passed.
Start the test environment:
  docker compose -f docker-compose.test.yml up -d
  # For test database migrations and app setup, see docs/rc1-verify.md
  pnpm test:integration
Or run pnpm dev:full locally, then pnpm test:integration.`);
  process.exit(0);
}

process.exit(r.summary());
