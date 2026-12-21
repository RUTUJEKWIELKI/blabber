import type { MessageKey } from "@/lib/i18n";

/** Closed-beta help, tour and invite-state data. */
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
