import { createHmac } from "node:crypto";

const DAY = 86_400_000;
const WINDOW = 7 * DAY;
const MAX_ENTRIES = 20_000;

type AuthorizedImpression = {
  // These fields are server facts, not values accepted from browser input.
  viewerId: string;
  viewerKind: "human" | "bot" | "unknown";
  postId: string;
  postAuthorId: string;
  postProvenance: "human" | "bot" | "unknown";
  explicitPublic: boolean;
  currentlyReadable: boolean;
  servedPosition: number;
};

type ViewSample = { foreground: boolean; visibleFraction: number; visibleMs: number };

/** Local/offline evaluation only. Never invoke from a public handler.
 *
 * The sample describes uninterrupted qualified foreground visibility.
 * The server must separately resolve authorization, origin and position
 * against its own served snapshot before a real collector may reuse this.
 * A process-local store is deliberately unsuitable for production dedupe.
 */
export function createOfflineImpressionLedger(key: Uint8Array) {
  if (key.byteLength < 32) throw new RangeError("Expected a dedicated 256-bit evaluation key");
  const ledger = new Map<string, { expiresAt: number; band: number }>();
  let latest = Number.NEGATIVE_INFINITY;
  function advance(now: number) {
    if (!Number.isSafeInteger(now) || now < 0 || now < latest) return false;
    latest = now;
    // Entries are inserted chronologically; stop at the first one still live.
    for (const [digest, row] of ledger) {
      if (row.expiresAt > now) break;
      ledger.delete(digest);
    }
    return true;
  }
  return {
    record(facts: AuthorizedImpression, sample: ViewSample, now: number): boolean {
      if (!advance(now) || !sample.foreground || !Number.isFinite(sample.visibleFraction) ||
        sample.visibleFraction < 0.5 || sample.visibleFraction > 1 ||
        !Number.isFinite(sample.visibleMs) || sample.visibleMs < 1_000 ||
        facts.viewerKind !== "human" || facts.postProvenance !== "human" ||
        !facts.explicitPublic || !facts.currentlyReadable ||
        !facts.viewerId || !facts.postId || !facts.postAuthorId || facts.viewerId === facts.postAuthorId ||
        !Number.isInteger(facts.servedPosition) || facts.servedPosition < 0 || facts.servedPosition >= 160) return false;
      const digest = createHmac("sha256", key)
        .update(JSON.stringify(["incommon-for-you-impression-v1", Math.floor(now / DAY), facts.viewerId, facts.postId]))
        .digest("base64url");
      if (ledger.has(digest) || ledger.size >= MAX_ENTRIES) return false;
      ledger.set(digest, { expiresAt: now + WINDOW, band: Math.floor(facts.servedPosition / 20) });
      return true;
    },
    counts(now: number): number[] {
      const counts = Array<number>(8).fill(0);
      if (!advance(now)) return counts;
      for (const row of ledger.values()) counts[row.band]!++;
      return counts;
    },
  };
}
