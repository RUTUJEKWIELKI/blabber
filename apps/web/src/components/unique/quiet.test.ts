import { beforeEach, describe, expect, it } from "vitest";

import {
  DEFAULT_QUIET_PREFS,
  getQuietPrefs,
  isQuietActive,
  parseQuietMirror,
  quietSubOptionsDisabled,
  setQuietPrefs,
} from "./quiet";

beforeEach(() => {
  window.localStorage.clear();
});

describe("quiet settings state (A13)", () => {
  it("sub-options are disabled while master is off and no schedule is set", () => {
    // The audit state: master Off, hide-counters On, counters visible.
    expect(quietSubOptionsDisabled(DEFAULT_QUIET_PREFS)).toBe(true);
    expect(
      quietSubOptionsDisabled({ ...DEFAULT_QUIET_PREFS, quietEnabled: true }),
    ).toBe(false);
    expect(
      quietSubOptionsDisabled({
        ...DEFAULT_QUIET_PREFS,
        quietStartMin: 22 * 60,
        quietEndMin: 7 * 60,
      }),
    ).toBe(false);
    // Half a schedule does not activate anything.
    expect(
      quietSubOptionsDisabled({ ...DEFAULT_QUIET_PREFS, quietStartMin: 22 * 60 }),
    ).toBe(true);
  });

  it("hide-counters only applies while quiet is actually active", () => {
    const noon = new Date(2026, 11, 14, 12, 0);
    const prefs = { ...DEFAULT_QUIET_PREFS, quietHideStats: true };
    expect(isQuietActive(prefs, noon)).toBe(false);
    expect(isQuietActive({ ...prefs, quietEnabled: true }, noon)).toBe(true);
    expect(
      isQuietActive(
        { ...prefs, quietStartMin: 11 * 60, quietEndMin: 13 * 60 },
        noon,
      ),
    ).toBe(true);
  });

  it("mirror round-trips for its owner and is invisible to other accounts", () => {
    const prefs = { ...DEFAULT_QUIET_PREFS, quietEnabled: true, quietHideStats: false };
    setQuietPrefs(prefs, "user-a");
    expect(getQuietPrefs("user-a")).toEqual(prefs);
    expect(getQuietPrefs("user-b")).toEqual(DEFAULT_QUIET_PREFS);
    expect(getQuietPrefs(null)).toEqual(DEFAULT_QUIET_PREFS);
  });

  it("legacy unowned mirrors are ignored instead of leaking across accounts", () => {
    const legacy = JSON.stringify({ ...DEFAULT_QUIET_PREFS, quietEnabled: true });
    expect(parseQuietMirror(legacy, "user-a")).toEqual(DEFAULT_QUIET_PREFS);
    expect(parseQuietMirror("not json", "user-a")).toEqual(DEFAULT_QUIET_PREFS);
    expect(parseQuietMirror(null, "user-a")).toEqual(DEFAULT_QUIET_PREFS);
  });
});
