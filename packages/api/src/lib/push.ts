import { sendNotification } from "web-push";

import { withTimeout } from "./resilience";

/**
 * Web Push (Etap 1) via the `web-push` library (VAPID JWT ES256 +
 * aes128gcm payload encryption). Fully optional: without VAPID_* env the
 * API reports configured:false and push-send jobs finish as no-ops.
 *
 * Generate keys once: `npx web-push generate-vapid-keys`, then set
 * VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT (mailto: or https:).
 */

export type VapidConfig = { publicKey: string; privateKey: string; subject: string };

export function readVapidConfig(
  env: Record<string, string | undefined> = process.env,
): VapidConfig | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  return { publicKey, privateKey, subject };
}

export type PushPayload = { title: string; body: string; url?: string; tag?: string };

/**
 * Push-service hosts a browser subscription endpoint may point at.
 * Anything else is refused at subscribe time and again before sending:
 * the endpoint is fetched server-side with a VAPID-signed POST, so an
 * arbitrary https URL would be a blind SSRF primitive. Operators running
 * another push service (e.g. a self-hosted UnifiedPush distributor) can
 * extend the list with PUSH_ALLOWED_HOSTS (comma-separated hostnames;
 * a leading "*." allows subdomains).
 */
const PUSH_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  "fcm.googleapis.com", // Chrome / Chromium / Brave (FCM)
  "android.googleapis.com", // legacy FCM/GCM endpoints still in the wild
  "updates.push.services.mozilla.com", // Firefox autopush
  "web.push.apple.com", // Safari (APNs web push)
]);

const PUSH_ALLOWED_SUFFIXES: readonly string[] = [
  ".push.services.mozilla.com",
  ".push.apple.com",
  ".notify.windows.com", // Edge / WNS channel URIs
  ".wns.windows.com",
];

function hostMatches(hostname: string, entry: string): boolean {
  const normalized = entry.trim().toLowerCase().replace(/^\*\./, ".");
  if (!normalized) return false;
  return normalized.startsWith(".")
    ? hostname.endsWith(normalized)
    : hostname === normalized;
}

/** True only for https endpoints on a known push provider (no userinfo/port tricks). */
export function isAllowedPushEndpoint(
  endpoint: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const hostname = url.hostname.toLowerCase();
  if (PUSH_ALLOWED_HOSTS.has(hostname)) return true;
  if (PUSH_ALLOWED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  return (env.PUSH_ALLOWED_HOSTS ?? "")
    .split(",")
    .some((entry) => hostMatches(hostname, entry));
}

export type PushSubscriptionRow = { endpoint: string; p256dh: string; auth: string };

export type PushSendResult =
  | { ok: true }
  | { ok: false; gone: boolean; statusCode?: number; error: string };

/** Injectable sender for tests; defaults to web-push. */
export type PushSender = (
  subscription: PushSubscriptionRow,
  payload: string,
  config: VapidConfig,
) => Promise<unknown>;

const defaultSender: PushSender = (subscription, payload, config) =>
  sendNotification(
    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
    payload,
    {
      vapidDetails: {
        subject: config.subject,
        publicKey: config.publicKey,
        privateKey: config.privateKey,
      },
      TTL: 24 * 60 * 60,
      timeout: 10_000,
    },
  );

/**
 * Send one notification. 404/410 mean the subscription is dead (`gone`) —
 * the caller deletes the row instead of retrying.
 */
export async function sendPush(
  subscription: PushSubscriptionRow,
  payload: PushPayload,
  deps?: { config?: VapidConfig | null; send?: PushSender },
): Promise<PushSendResult> {
  const config = deps?.config === undefined ? readVapidConfig() : deps.config;
  if (!config) return { ok: false, gone: false, error: "push not configured" };
  // Defense in depth for rows stored before the allowlist existed:
  // never POST to a non-provider host; report gone so the worker
  // deletes the subscription instead of retrying it.
  if (!isAllowedPushEndpoint(subscription.endpoint)) {
    return { ok: false, gone: true, error: "push endpoint not allowed" };
  }
  try {
    await withTimeout(
      (deps?.send ?? defaultSender)(subscription, JSON.stringify(payload), config),
      15_000,
      "push send",
    );
    return { ok: true };
  } catch (error) {
    const statusCode =
      typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : undefined;
    return {
      ok: false,
      gone: statusCode === 404 || statusCode === 410,
      statusCode: Number.isFinite(statusCode) ? statusCode : undefined,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
