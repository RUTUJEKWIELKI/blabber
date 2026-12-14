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
