// Walidacja zmiennych środowiskowych produkcji/bety.
// Zwraca listę { status: PASS|FAIL|WARN|SKIP, name, detail } — nigdy wartości.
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
 * @param {Map<string,string>} env  sparsowany plik env (albo process.env jako Mapa)
 * @param {{production?: boolean}} opts
 */
export function checkEnv(env, { production = true } = {}) {
  const rows = [];
  const get = (k) => (env.get(k) ?? "").trim();
  const add = (status, name, detail) => rows.push({ status, name, detail });

  if (production && get("NODE_ENV") !== "production")
    add("FAIL", "NODE_ENV", `musi być "production" (jest: ${get("NODE_ENV") || "brak"})`);
  else add("PASS", "NODE_ENV", get("NODE_ENV") || "(dev)");

  for (const [key, min] of REQUIRED_SECRETS) {
    const v = secretVerdict(get(key), { minLength: min });
    // LiveKit/TURN są opcjonalne funkcjonalnie, ale w compose produkcyjnym
    // usługi wstają zawsze — dev sekret tam to realne ryzyko, więc FAIL.
    add(v.ok ? "PASS" : "FAIL", key, v.reason);
  }
  for (const key of REQUIRED_PLAIN)
    get(key) && !looksLikeDevSecret(get(key))
      ? add("PASS", key, "ustawiona")
      : add("FAIL", key, get(key) ? "wygląda na placeholder" : "brak");

  for (const key of PUBLIC_HTTPS) {
    const value = get(key);
    if (!value) { add("FAIL", key, "brak"); continue; }
    if (production && isLocalhostUrl(value)) { add("FAIL", key, "localhost w produkcji"); continue; }
    if (production && !value.startsWith("https://")) { add("FAIL", key, "musi być https:// w produkcji"); continue; }
    if (looksLikeDevSecret(value)) { add("FAIL", key, "placeholder/example"); continue; }
    add("PASS", key, "publiczny origin");
  }

  const livekit = get("LIVEKIT_URL");
  if (!livekit) add("WARN", "LIVEKIT_URL", "brak — pokoje tylko tekstowe");
  else if (looksLikeDevSecret(livekit)) add("FAIL", "LIVEKIT_URL", "placeholder/example");
  else if (production && !livekit.startsWith("wss://"))
    add("FAIL", "LIVEKIT_URL", "w produkcji musi być wss:// (mixed content na HTTPS)");
  else add("PASS", "LIVEKIT_URL", "ustawiony");

  const turn = get("TURN_URLS");
  if (!turn) add("WARN", "TURN_URLS", "brak — rozmowy 1:1 mogą nie przejść przez NAT");
  else if (looksLikeDevSecret(turn)) add("FAIL", "TURN_URLS", "placeholder/example");
  else if (production && /localhost|127\.0\.0\.1/.test(turn))
    add("FAIL", "TURN_URLS", "localhost w produkcji");
  else add("PASS", "TURN_URLS", "ustawione");

  if (production && !get("TURN_EXTERNAL_IP"))
    add("WARN", "TURN_EXTERNAL_IP", "brak — za NAT-em coturn ogłosi zły adres; ustaw publiczne IP");
  if (production && !get("APP_DOMAIN"))
    add("WARN", "APP_DOMAIN", "brak — profil Caddy (automatyczny HTTPS) wymaga domen APP/API/LIVE/FILES_DOMAIN");

  // DATABASE_URL: w compose produkcyjnym budowane z POSTGRES_*; jeśli ktoś
  // ustawił ręcznie, nie może wskazywać localhosta ani mieć dev hasła.
  const db = get("DATABASE_URL");
  if (db) {
    if (looksLikeDevSecret(db)) add("FAIL", "DATABASE_URL", "zawiera dev/placeholder poświadczenia");
    else add("PASS", "DATABASE_URL", "ustawione ręcznie (sprawdź zgodność z POSTGRES_*)");
  } else add("PASS", "DATABASE_URL", "zbuduje compose z POSTGRES_*");

  const polar = get("POLAR_ACCESS_TOKEN");
  if (!polar || looksLikeDevSecret(polar))
    add("WARN", "POLAR_ACCESS_TOKEN", "brak/placeholder — schema serwera go wymaga; ustaw prawdziwy albo świadomie placeholder na betę bez płatności");
  else add("PASS", "POLAR_ACCESS_TOKEN", "ustawiony");

  if (!get("SMTP_HOST") || !get("SMTP_FROM"))
    add("WARN", "SMTP", "brak SMTP_HOST/SMTP_FROM — maile weryfikacji/resetu/zaproszeń nie wyjdą (linki tylko w logach/panelu)");
  else add("PASS", "SMTP", "skonfigurowane");

  if (!get("ADMIN_EMAILS"))
    add("WARN", "ADMIN_EMAILS", "brak — nikt nie dostanie roli admina automatycznie (pierwszy admin!)");
  else add("PASS", "ADMIN_EMAILS", "ustawione");

  if (get("BETA_INVITE_ONLY") === "true") add("PASS", "BETA_INVITE_ONLY", "true (rejestracja tylko z kodem)");
  else add("WARN", "BETA_INVITE_ONLY", "nie jest true — rejestracja otwarta dla każdego");

  return rows;
}
