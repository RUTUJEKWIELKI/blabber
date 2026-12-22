import { createHash } from "node:crypto";

/**
 * Breached-password check against Have I Been Pwned (audit 2026-12-22
 * item 2), k-anonymity style: only the first five characters of the
 * password's SHA-1 hash leave the server, the matching suffix is
 * compared locally, and Add-Padding hides the response size class.
 *
 * Better Auth ships a haveIBeenPwned plugin, but it fails closed with
 * no timeout: an HIBP outage (or a self-host without egress) would
 * break sign-up, password change and reset. This check is bounded
 * (2 s) and fails open with a warning instead — the minimum length
 * and the auth rate limits remain in force either way. Operators can
 * disable it entirely with HIBP_CHECK_ENABLED=false.
 */

const HIBP_RANGE_URL = "https://api.pwnedpasswords.com/range/";
const HIBP_TIMEOUT_MS = 2_000;

export type HibpFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

/** True when the password appears in the HIBP corpus; false on any failure. */
export async function isPasswordCompromised(
  password: string,
  fetchFn: HibpFetch = fetch as HibpFetch,
): Promise<boolean> {
  try {
    // SHA-1 is the HIBP k-anonymity
    // protocol hash, never stored or used to verify credentials.
    // codeql[js/insufficient-password-hash]
    const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    const response = await fetchFn(HIBP_RANGE_URL + prefix, {
      headers: {
        "Add-Padding": "true",
        "User-Agent": "incommon password check",
      },
      signal: AbortSignal.timeout(HIBP_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.warn(`[auth] HIBP check failed with status ${response.status}, allowing password`);
      return false;
    }
    const body = await response.text();
    for (const line of body.split(/\r?\n/)) {
      const [candidate, count] = line.split(":");
      if (candidate?.trim().toUpperCase() !== suffix) continue;
      // Padded entries carry count 0 and are not real matches.
      return Number(count) > 0;
    }
    return false;
  } catch {
    // Network error / timeout / malformed body: fail open, never log
    // the password or its hash.
    console.warn("[auth] HIBP check unavailable, allowing password");
    return false;
  }
}
