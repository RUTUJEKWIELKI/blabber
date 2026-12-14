import { describe, expect, it } from "vitest";

import {
  CHANGELOG,
  ClientErrorDeduper,
  HELP_FAQ,
  TOUR_STEPS,
  inviteStateKey,
  readLocalTourState,
  writeLocalTourState,
} from "./beta7";
import { en } from "./i18n/en";

describe("beta7 changelog/help/tour data", () => {
  it("changelog is newest-first with real i18n keys", () => {
    const dates = CHANGELOG.map((entry) => entry.date);
    expect(dates).toEqual([...dates].sort().reverse());
    for (const entry of CHANGELOG) {
      expect(en[entry.titleKey]).toBeTruthy();
      for (const key of entry.itemKeys) expect(en[key]).toBeTruthy();
    }
  });

  it("help FAQ and tour steps resolve in the dictionary", () => {
    for (const item of HELP_FAQ) {
      expect(en[item.qKey]).toBeTruthy();
      expect(en[item.aKey]).toBeTruthy();
    }
    expect(TOUR_STEPS).toHaveLength(4);
    for (const step of TOUR_STEPS) expect(en[step.bodyKey]).toBeTruthy();
  });

  it("invite states map to distinct labels", () => {
    const keys = (["active", "expired", "revoked", "exhausted", "not_found"] as const).map(
      inviteStateKey,
    );
    expect(new Set(keys).size).toBe(5);
  });
});

describe("beta7 tour local state", () => {
  it("round-trips and tolerates garbage", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    expect(readLocalTourState(storage)).toBeNull();
    writeLocalTourState(storage, { step: 2, dismissed: true, completed: false });
    expect(readLocalTourState(storage)).toEqual({ step: 2, dismissed: true, completed: false });
    store.set("incommon:beta7-tour", "{nope");
    expect(readLocalTourState(storage)).toBeNull();
  });
});

describe("ClientErrorDeduper", () => {
  it("reports each message+path once, capped per session", () => {
    const deduper = new ClientErrorDeduper();
    expect(deduper.shouldReport("boom", "/home")).toBe(true);
    expect(deduper.shouldReport("boom", "/home")).toBe(false);
    expect(deduper.shouldReport("boom", "/explore")).toBe(true);
    for (let i = 0; i < 30; i += 1) deduper.shouldReport(`e${i}`, "/x");
    expect(deduper.shouldReport("one-more", "/x")).toBe(false);
  });
});
