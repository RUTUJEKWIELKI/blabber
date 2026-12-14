import {
  readLiveKitConfig,
  readTurnConfig,
  verifyLiveKitToken,
} from "@blabber/api/lib/livekit";
import { getBreaker } from "@blabber/api/lib/resilience";

/**
 * Server-side LiveKit/TURN wiring helpers (Etap 2).
 *
 * Token minting lives in @blabber/api (routers/live.ts) and reads env
 * per call, so the server needs no startup wiring for the SFU itself.
 * This module is the one place the Fastify process can ask "is live
 * media configured, and is the SFU reachable?" — for a future /health
 * detail field or boot log — without duplicating env parsing.
 * See docs/production.md.
 */

export type LiveMediaStatus = {
  livekitConfigured: boolean;
  /** Public ws(s):// URL, only when fully configured. */
  livekitUrl: string | null;
  turnConfigured: boolean;
};

export function liveMediaStatus(
  env: Record<string, string | undefined> = process.env,
): LiveMediaStatus {
  const livekit = readLiveKitConfig(env);
  return {
    livekitConfigured: livekit.configured,
    livekitUrl: livekit.configured ? (livekit.url ?? null) : null,
    turnConfigured: readTurnConfig(env).configured,
  };
}

/**
 * Probe the SFU signaling endpoint. LiveKit serves plain HTTP on the
 * same port as the websocket; a reachable server answers `/` (the
 * exact status does not matter, only that something LiveKit-shaped
 * responds before the timeout). Returns false when unconfigured.
 */
export async function probeLiveKit(
  env: Record<string, string | undefined> = process.env,
  timeoutMs = 3000,
): Promise<boolean> {
  const config = readLiveKitConfig(env);
  if (!config.configured || !config.url) return false;
  let httpUrl: string;
  try {
    const parsed = new URL(config.url);
    parsed.protocol = parsed.protocol === "wss:" ? "https:" : "http:";
    parsed.pathname = "/";
    parsed.search = "";
    httpUrl = parsed.toString();
  } catch {
    return false;
  }
  try {
    return await getBreaker("livekit", { failureThreshold: 3, resetMs: 60_000 }).run(async () => {
      const response = await fetch(httpUrl, { signal: AbortSignal.timeout(timeoutMs) });
      if (response.status >= 500) throw new Error(`livekit probe ${response.status}`);
      return true;
    });
  } catch {
    return false;
  }
}

/**
 * Verify a join token against the configured secret (webhook/debug
 * use). Returns null when LiveKit is unconfigured or the token is
 * invalid/expired.
 */
export function verifyJoinToken(
  token: string,
  env: Record<string, string | undefined> = process.env,
) {
  const config = readLiveKitConfig(env);
  if (!config.configured || !config.apiSecret) return null;
  return verifyLiveKitToken(token, config.apiSecret);
}
