import type { MessageKey } from "@/lib/i18n";

/**
 * Closed-beta client data + pure helpers (Etap Beta 7).
 * Changelog entries live here (version + date in the repo, copy in i18n);
 * tour steps and invite-state labels map to beta7.* dictionary keys.
 */

export type ChangelogEntry = {
  version: string;
  date: string; // ISO day
  titleKey: MessageKey;
  itemKeys: MessageKey[];
};

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "0.3.0-beta",
    date: "2026-12-16",
    titleKey: "beta7.changelogR3Title",
    itemKeys: ["beta7.changelogR3Item1", "beta7.changelogR3Item2", "beta7.changelogR3Item3"],
  },
  {
    version: "0.2.0",
    date: "2026-12-14",
    titleKey: "beta7.changelogR2Title",
    itemKeys: ["beta7.changelogR2Item1", "beta7.changelogR2Item2", "beta7.changelogR2Item3"],
  },
  {
    version: "0.1.0",
    date: "2026-12-13",
    titleKey: "beta7.changelogR1Title",
    itemKeys: ["beta7.changelogR1Item1", "beta7.changelogR1Item2", "beta7.changelogR1Item3"],
  },
];

export const TOUR_STEPS: Array<{ titleKey: MessageKey; bodyKey: MessageKey }> = [
  { titleKey: "beta7.tour1Title", bodyKey: "beta7.tour1Body" },
  { titleKey: "beta7.tour2Title", bodyKey: "beta7.tour2Body" },
  { titleKey: "beta7.tour3Title", bodyKey: "beta7.tour3Body" },
  { titleKey: "beta7.tour4Title", bodyKey: "beta7.tour4Body" },
];

export const HELP_FAQ: Array<{ qKey: MessageKey; aKey: MessageKey }> = [
  { qKey: "beta7.helpQ1", aKey: "beta7.helpA1" },
  { qKey: "beta7.helpQ2", aKey: "beta7.helpA2" },
  { qKey: "beta7.helpQ3", aKey: "beta7.helpA3" },
  { qKey: "beta7.helpQ4", aKey: "beta7.helpA4" },
  { qKey: "beta7.helpQ5", aKey: "beta7.helpA5" },
  { qKey: "beta7.helpQ6", aKey: "beta7.helpA6" },
];

export type InviteState = "active" | "expired" | "revoked" | "exhausted" | "not_found";

export function inviteStateKey(state: InviteState): MessageKey {
  switch (state) {
    case "active":
      return "beta7.inviteValid";
    case "expired":
      return "beta7.inviteExpired";
    case "revoked":
      return "beta7.inviteRevoked";
    case "exhausted":
      return "beta7.inviteExhausted";
    default:
      return "beta7.inviteInvalid";
  }
}

/** Local tour fallback (used when the API is unreachable / pre-migration). */
export const TOUR_STORAGE_KEY = "incommon:beta7-tour";

export type LocalTourState = { step: number; dismissed: boolean; completed: boolean };

export function readLocalTourState(storage: Pick<Storage, "getItem">): LocalTourState | null {
  try {
    const raw = storage.getItem(TOUR_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalTourState>;
    return {
      step: typeof parsed.step === "number" ? parsed.step : 0,
      dismissed: Boolean(parsed.dismissed),
      completed: Boolean(parsed.completed),
    };
  } catch {
    return null;
  }
}

export function writeLocalTourState(
  storage: Pick<Storage, "setItem">,
  state: LocalTourState,
): void {
  try {
    storage.setItem(TOUR_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode etc.: tour state is best-effort locally, DB is primary.
  }
}

/**
 * Client-error dedupe: report each distinct message at most once per
 * session (the server rate-limits too). Returns true when it should send.
 */
export class ClientErrorDeduper {
  private seen = new Set<string>();

  shouldReport(message: string, path: string): boolean {
    const key = `${path}::${message.slice(0, 200)}`;
    if (this.seen.has(key)) return false;
    if (this.seen.size >= 20) return false;
    this.seen.add(key);
    return true;
  }
}
