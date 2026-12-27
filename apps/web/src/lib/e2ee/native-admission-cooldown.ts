// These are quota families, not authorization scopes. Across documents share
// *only* a short denial deadline, never a viewer, room, response, or credential.
export type AdmissionQuota = "dm" | "group" | "media";
const maxWait = 15 * 60_000;
const prefix = "incommon:admission-wait:v1:";
const memory: Partial<Record<AdmissionQuota, number>> = {};
export const cooldownNotice = "incommon:admission-wait-changed";

export class AdmissionWait extends Error {
  constructor(readonly quota: AdmissionQuota, readonly until: number) { super("unavailable"); }
}
export function admissionDeadline(quota: AdmissionQuota, now = Date.now()) {
  const valid = (n: number) => Number.isSafeInteger(n) && n > now && n <= now + maxWait ? n : 0;
  let until = valid(memory[quota] ?? 0);
  try { until = Math.max(until, valid(Number(localStorage.getItem(prefix + quota)))); }
  catch { /* Private browsing/storage disabled: still enforce the in-document hint. */ }
  return until;
}
function waitMs(response: Response, now: number) {
  const raw = response.headers?.get("retry-after")?.trim();
  if (response.status !== 429 && !(response.status === 503 && raw != null)) return 0;
  // Accept delta-seconds and HTTP dates. Invalid/absent hints on a 429 use
  // a conservative minute, not a tight retry loop. Never trust enormous waits.
  let delay = 60_000;
  if (raw && /^\d+$/.test(raw)) delay = Number(raw) * 1000;
  else if (raw && /^[A-Za-z]{3}, /.test(raw)) {
    const date = Date.parse(raw);
    if (Number.isFinite(date)) delay = date - now;
  }
  return Math.min(maxWait, Math.max(1000, delay));
}
export async function fetchWithAdmissionQuota(quota: AdmissionQuota, fetcher: typeof fetch | ((url: URL, init: RequestInit) => Promise<Response>), url: URL, init: RequestInit) {
  init.signal?.throwIfAborted();
  const existing = admissionDeadline(quota);
  if (existing) throw new AdmissionWait(quota, existing);
  const response = await fetcher(url, init);
  const now = Date.now(), delay = waitMs(response, now);
  if (!delay) return response;
  const until = Math.max(now + delay, admissionDeadline(quota, now));
  memory[quota] = until;
  try { localStorage.setItem(prefix + quota, String(until)); } catch { /* See above. */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(cooldownNotice));
  throw new AdmissionWait(quota, until);
}
