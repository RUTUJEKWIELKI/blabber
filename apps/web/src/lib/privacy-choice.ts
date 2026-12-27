import { securePathClass } from "./e2ee/secure-paths";

/** A per-origin, per-collector preference. No account ID or visitor identifier. */
export const CHOICE_KEY = "incommon:privacy-choice:v1";
export const CHOICE_LIFETIME = 180 * 24 * 60 * 60 * 1000;
const changeEvent = "incommon:privacy-choice";
let failedWriteFor: string | null = null;

export function measurementEndpoint(input?: string): URL | null {
  if (!input?.trim() || typeof window === "undefined") return null;
  try {
    const url = new URL(input, window.location.origin);
    const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if ((!local && url.protocol !== "https:") || url.username || url.password || url.search || url.hash) return null;
    return url;
  } catch { return null; }
}

export function restrictedMeasurementRoute(path: string) {
  // Do not report performance measurements for private conversation workspaces,
  // even with prior consent. The normal inbox can host secure continuation too.
  return securePathClass(path) !== "ordinary" || /^\/(?:api|auth|oauth|identity|login|register|neon-signup|reset-password|forgot-password|verify-email|cookies|messages|secure-messages)(?:\/|$)/i.test(path);
}
type Choice = { allowed: boolean; savedAt: number };

export function readPrivacyChoice(scope: string): Choice | null {
  if (typeof window === "undefined") return null;
  if (failedWriteFor === scope) return { allowed: false, savedAt: 0 };
  try {
    const text = window.localStorage.getItem(CHOICE_KEY);
    if (!text) return null;
    const value = JSON.parse(text);
    const age = Date.now() - value.savedAt;
    if (value.version !== 1 || value.scope !== scope || typeof value.allowed !== "boolean" ||
        !Number.isSafeInteger(value.savedAt) || age < 0 || age >= CHOICE_LIFETIME) return null;
    return { allowed: value.allowed, savedAt: value.savedAt };
  } catch { return null; }
}

/** On an unavailable/full storage, never upgrade to opt-in in memory. */
export function writePrivacyChoice(scope: string, allowed: boolean): boolean {
  let persisted = false;
  try {
    window.localStorage.setItem(CHOICE_KEY, JSON.stringify({ version: 1, scope, allowed, savedAt: Date.now() }));
    failedWriteFor = null;
    persisted = true;
  } catch {
    // Removing works even when adding a value would exceed a quota.
    try { window.localStorage.removeItem(CHOICE_KEY); } catch { /* storage disabled */ }
    failedWriteFor = scope;
  }
  window.dispatchEvent(new Event(changeEvent));
  return persisted;
}

/** Notify on cross-tab updates/clear and expiry, even without a navigation. */
export function subscribePrivacyChoice(scope: string, listener: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    clearTimeout(timer);
    const choice = readPrivacyChoice(scope);
    if (choice?.savedAt) {
      const remaining = choice.savedAt + CHOICE_LIFETIME - Date.now();
      timer = setTimeout(update, Math.max(1, Math.min(remaining, 2_147_000_000)));
    }
  };
  const update = () => { schedule(); listener(); };
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CHOICE_KEY) update();
  };
  window.addEventListener(changeEvent, update);
  window.addEventListener("storage", onStorage);
  window.addEventListener("pageshow", update);
  schedule();
  return () => {
    clearTimeout(timer);
    window.removeEventListener(changeEvent, update);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("pageshow", update);
  };
}
