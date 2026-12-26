// Validate production and beta environment variables.
// Report status, name and diagnostics without exposing secret values.
import { isLocalhostUrl, looksLikeDevSecret, secretVerdict } from "./common.mjs";

const REQUIRED_SECRETS = [
  ["BETTER_AUTH_SECRET", 32],
  ["POSTGRES_PASSWORD", 16],
  ["REDIS_PASSWORD", 16],
  ["MINIO_ROOT_PASSWORD", 16],
  ["AWS_SECRET_ACCESS_KEY", 16],
  ["LIVEKIT_API_SECRET", 32],
  ["TURN_STATIC_AUTH_SECRET", 16],
];
const REQUIRED_PLAIN = [
  "POSTGRES_USER", "POSTGRES_DB", "S3_BUCKET", "LIVEKIT_API_KEY",
  "MINIO_ROOT_USER", "AWS_ACCESS_KEY_ID", "TURN_REALM",
];
const PUBLIC_HTTPS = ["BETTER_AUTH_URL", "CORS_ORIGIN", "VITE_SERVER_URL", "S3_PUBLIC_URL", "POLAR_SUCCESS_URL"];

/**
 * @param {Map<string,string>} env  parsed environment file or process.env converted to a Map
 * @param {{production?: boolean}} opts
 */
export function checkEnv(env, { production = true } = {}) {
  const rows = [];
  const get = (k) => (env.get(k) ?? "").trim();
  const add = (status, name, detail) => rows.push({ status, name, detail });

  if (production && get("NODE_ENV") !== "production")
    add("FAIL", "NODE_ENV", `must be "production" (current: ${get("NODE_ENV") || "missing"})`);
  else add("PASS", "NODE_ENV", get("NODE_ENV") || "(dev)");

  for (const [key, min] of REQUIRED_SECRETS) {
    const v = secretVerdict(get(key), { minLength: min });
    // Production Compose always starts LiveKit and TURN, even if unused.
    // Fail on development credentials for either service.
    add(v.ok ? "PASS" : "FAIL", key, v.reason);
  }
  for (const key of REQUIRED_PLAIN)
    get(key) && !looksLikeDevSecret(get(key))
      ? add("PASS", key, "set")
      : add("FAIL", key, get(key) ? "looks like a placeholder" : "missing");

  for (const key of PUBLIC_HTTPS) {
    const value = get(key);
    if (!value) { add("FAIL", key, "missing"); continue; }
    if (production && isLocalhostUrl(value)) { add("FAIL", key, "localhost is not allowed in production"); continue; }
    if (production && !value.startsWith("https://")) { add("FAIL", key, "production requires https://"); continue; }
    if (looksLikeDevSecret(value)) { add("FAIL", key, "placeholder/example"); continue; }
    add("PASS", key, "public origin");
  }

  const livekit = get("LIVEKIT_URL");
  if (!livekit) add("WARN", "LIVEKIT_URL", "missing; rooms will be text only");
  else if (looksLikeDevSecret(livekit)) add("FAIL", "LIVEKIT_URL", "placeholder/example");
  else if (production && !livekit.startsWith("wss://"))
    add("FAIL", "LIVEKIT_URL", "production requires wss:// to prevent mixed content on HTTPS");
  else add("PASS", "LIVEKIT_URL", "set");

  const turn = get("TURN_URLS");
  if (!turn) add("WARN", "TURN_URLS", "missing; direct calls may fail behind NAT");
  else if (looksLikeDevSecret(turn)) add("FAIL", "TURN_URLS", "placeholder/example");
  else if (production && /localhost|127\.0\.0\.1/.test(turn))
    add("FAIL", "TURN_URLS", "localhost is not allowed in production");
  else add("PASS", "TURN_URLS", "set");

  if (production && !get("TURN_EXTERNAL_IP"))
    add("WARN", "TURN_EXTERNAL_IP", "missing; set the public IP so coturn advertises the right address behind NAT");
  if (production && !get("APP_DOMAIN"))
    add("WARN", "APP_DOMAIN", "missing; the Caddy profile needs APP_DOMAIN, API_DOMAIN, LIVE_DOMAIN and FILES_DOMAIN for automatic HTTPS");

  // Production Compose builds DATABASE_URL from POSTGRES_*. Check any
  // manual override for placeholder or development credentials.
  const db = get("DATABASE_URL");
  if (db) {
    if (looksLikeDevSecret(db)) add("FAIL", "DATABASE_URL", "contains development or placeholder credentials");
    else add("PASS", "DATABASE_URL", "set manually; check against POSTGRES_*");
  } else add("PASS", "DATABASE_URL", "Compose will build this from POSTGRES_*");

  const polar = get("POLAR_ACCESS_TOKEN");
  if (!polar) add("PASS", "POLAR_ACCESS_TOKEN", "unset; billing is not mounted");
  else if (looksLikeDevSecret(polar))
    add("WARN", "POLAR_ACCESS_TOKEN", "remove the placeholder; it can collide with public response data");
  else add("PASS", "POLAR_ACCESS_TOKEN", "set; remains sensitive");

  if (!get("SMTP_HOST") || !get("SMTP_FROM"))
    add("WARN", "SMTP", "SMTP_HOST or SMTP_FROM missing; verification, password reset and invitation emails will not be sent");
  else add("PASS", "SMTP", "configured");

  if (!get("ADMIN_EMAILS"))
    add("WARN", "ADMIN_EMAILS", "missing; the first administrator will not be assigned automatically");
  else add("PASS", "ADMIN_EMAILS", "set");

  if (get("BETA_INVITE_ONLY") === "true") add("PASS", "BETA_INVITE_ONLY", "true (registration requires an invite code)");
  else add("WARN", "BETA_INVITE_ONLY", "not true; registration is open to everyone");

  return rows;
}
