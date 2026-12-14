import { deliverAuthMail, readSmtpConfig, sendMail, type SmtpConfig } from "@blabber/auth";

import { enqueueJob } from "./jobs";
import { getBreaker, withTimeout } from "./resilience";

/**
 * Queued transactional email (RC1). Senders enqueue a Job of type
 * "email" instead of talking SMTP inside the request; the worker
 * delivers through the existing SMTP client and the queue's
 * backoff/maxAttempts provide the retry policy (default 5 attempts,
 * 30s→30m backoff, then status=failed for the admin doctor view).
 *
 * Payload hygiene: reset/verification links live in the job payload
 * only while delivery is outstanding — the worker scrubs the payload
 * when the job finishes or exhausts its attempts (see lib/worker.ts).
 * Dedupe keys must never contain the link/token itself.
 */

export type EmailJobPayload = {
  to: string;
  subject: string;
  text: string;
  /** auth-verify | auth-reset | new-device | beta-invite | generic */
  kind?: string;
};

export const EMAIL_MAX_ATTEMPTS = 5;
/** Overall SMTP deadline per attempt (socket timeouts are 15s per op). */
export const EMAIL_SEND_TIMEOUT_MS = 30_000;

export function parseEmailJobPayload(payload: unknown): EmailJobPayload | null {
  const row = payload as Partial<EmailJobPayload> | null;
  if (!row || typeof row.to !== "string" || typeof row.subject !== "string") return null;
  if (typeof row.text !== "string" || !row.to.includes("@")) return null;
  return {
    to: row.to,
    subject: row.subject.slice(0, 300),
    text: row.text.slice(0, 20_000),
    kind: typeof row.kind === "string" ? row.kind : "generic",
  };
}

/** Payload left behind after delivery/exhaustion: no body, no links. */
export function scrubEmailPayload(payload: unknown): Record<string, unknown> {
  const parsed = parseEmailJobPayload(payload);
  return { kind: parsed?.kind ?? "generic", scrubbed: true };
}

/**
 * Enqueue one email. Throws when the queue write fails so callers can
 * fall back to a direct send (e.g. job table not migrated yet) instead
 * of silently dropping auth mail.
 */
export async function enqueueEmail(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  mail: EmailJobPayload,
  options: { dedupeKey?: string; maxAttempts?: number; runAt?: Date } = {},
): Promise<{ queued: true }> {
  await enqueueJob(db, {
    type: "email",
    payload: { ...mail },
    dedupeKey: options.dedupeKey,
    maxAttempts: options.maxAttempts ?? EMAIL_MAX_ATTEMPTS,
    runAt: options.runAt,
  });
  return { queued: true };
}

export type EmailSendFn = (
  config: SmtpConfig,
  mail: { to: string; subject: string; text: string },
) => Promise<void>;

/**
 * Deliver one queued email. SMTP unconfigured is a terminal skip (the
 * link is logged like the pre-RC1 direct path, never reported sent);
 * SMTP failures throw so the job queue retries with backoff. The smtp
 * circuit breaker makes a dead mail server fail fast between attempts
 * instead of stacking 30s timeouts.
 */
export async function runEmailJob(
  payload: unknown,
  deps: {
    env?: Record<string, string | undefined>;
    send?: EmailSendFn;
    log?: (message: string) => void;
  } = {},
): Promise<{ sent: boolean; skipped: boolean }> {
  const mail = parseEmailJobPayload(payload);
  if (!mail) return { sent: false, skipped: true }; // malformed: never retry
  const env = deps.env ?? process.env;
  const config = readSmtpConfig(env);
  if (!config) {
    await deliverAuthMail(env, mail, deps.log);
    return { sent: false, skipped: true };
  }
  const send = deps.send ?? sendMail;
  await getBreaker("smtp", { failureThreshold: 3, resetMs: 60_000 }).run(() =>
    withTimeout(send(config, mail), EMAIL_SEND_TIMEOUT_MS, "smtp send"),
  );
  return { sent: true, skipped: false };
}
