import { describe, expect, it } from "vitest";

import {
  getOnboardingState,
  setOnboardingState,
  groupCommands,
  moveCommandSelection,
  parseOnboardingState,
  rankCommands,
  shouldRedirectToOnboarding,
  swipeDirection,
  swipeTabIndex,
} from "./design-v3";

describe("swipeDirection", () => {
  it("detects horizontal swipes and rejects scrolls, taps and slow drags", () => {
    expect(swipeDirection({ x: 200, y: 100 }, { x: 120, y: 108 })).toBe("left");
    expect(swipeDirection({ x: 100, y: 100 }, { x: 190, y: 92 })).toBe("right");
    expect(swipeDirection({ x: 100, y: 100 }, { x: 104, y: 220 })).toBe("down");
    expect(swipeDirection({ x: 100, y: 100 }, { x: 160, y: 180 })).toBeNull();
    expect(swipeDirection({ x: 100, y: 100 }, { x: 112, y: 100 })).toBeNull();
    expect(
      swipeDirection({ x: 200, y: 0, at: 0 }, { x: 100, y: 0, at: 900 }),
    ).toBeNull();
  });

  it("moves between tabs without wrapping", () => {
    expect(swipeTabIndex(0, 2, "left")).toBe(1);
    expect(swipeTabIndex(1, 2, "left")).toBe(1);
    expect(swipeTabIndex(1, 2, "right")).toBe(0);
    expect(swipeTabIndex(0, 2, "right")).toBe(0);
    expect(swipeTabIndex(0, 2, null)).toBe(0);
  });
});

describe("onboarding state", () => {
  it("parses stored progress and clamps the step", () => {
    expect(parseOnboardingState(null)).toEqual({ status: "pending", step: 0 });
    expect(parseOnboardingState('{"status":"dismissed","step":9}')).toEqual({
      status: "dismissed",
      step: 3,
    });
    expect(parseOnboardingState("not json")).toEqual({ status: "pending", step: 0 });
  });

  it("keeps dismissal and resumed steps separate on shared devices", () => {
    localStorage.clear();
    localStorage.setItem("incommon:onboarding", JSON.stringify({ status: "done", step: 1 }));
    expect(getOnboardingState("second")).toEqual({ status: "pending", step: 0 });
    setOnboardingState("first", { status: "dismissed", step: 2 });
    setOnboardingState("second", { status: "pending", step: 2 });
    expect(getOnboardingState("first").status).toBe("dismissed");
    const resume = { state: getOnboardingState("second"), interests: ["music"] };
    expect(shouldRedirectToOnboarding({ ...resume, pathname: "/home" })).toBe(true);
    for (const pathname of ["/spaces", "/messages", "/profile/profile-id", "/onboarding"]) {
      expect(shouldRedirectToOnboarding({ ...resume, pathname })).toBe(false);
    }
    localStorage.clear();
  });

  it("does not interrupt the original discussion or discard later onboarding", () => {
    const reader = { state: { status: "pending" as const, step: 0 }, interests: [] };
    expect(shouldRedirectToOnboarding({ ...reader, pathname: "/posts/post-1" })).toBe(false);
    expect(shouldRedirectToOnboarding({ ...reader, pathname: "/home" })).toBe(true);
  });

  it("redirects only once, only with known-empty interests", () => {
    const pending = { status: "pending" as const, step: 0 };
    expect(
      shouldRedirectToOnboarding({ pathname: "/home", state: pending, interests: [] }),
    ).toBe(true);
    expect(
      shouldRedirectToOnboarding({ pathname: "/home", state: pending, interests: ["music"] }),
    ).toBe(false);
    expect(
      shouldRedirectToOnboarding({ pathname: "/home", state: pending, interests: undefined }),
    ).toBe(false);
    expect(
      shouldRedirectToOnboarding({
        pathname: "/home",
        state: { status: "dismissed", step: 0 },
        interests: [],
      }),
    ).toBe(false);
    expect(
      shouldRedirectToOnboarding({ pathname: "/onboarding", state: pending, interests: [] }),
    ).toBe(false);
  });
});

describe("command palette ranking", () => {
  const items = [
    { id: "home", label: "Home", group: "pages" as const },
    { id: "notifications", label: "Notifications", group: "pages" as const },
    { id: "messages", label: "Messages", keywords: "chat dm", group: "pages" as const },
    { id: "new", label: "New post", group: "actions" as const },
  ];

  it("ranks prefix matches first and matches keywords/subsequences", () => {
    expect(rankCommands("not", items).map((i) => i.id)).toEqual(["notifications", "new"]);
    expect(rankCommands("chat", items).map((i) => i.id)).toEqual(["messages"]);
    expect(rankCommands("ntf", items).map((i) => i.id)).toEqual(["notifications"]);
    expect(rankCommands("", items)).toHaveLength(4);
    expect(rankCommands("zzzz", items)).toEqual([]);
  });

  it("wraps arrow-key selection", () => {
    expect(moveCommandSelection(-1, 3, 1)).toBe(0);
    expect(moveCommandSelection(2, 3, 1)).toBe(0);
    expect(moveCommandSelection(0, 3, -1)).toBe(2);
    expect(moveCommandSelection(0, 0, 1)).toBe(-1);
  });
});

describe("command palette grouping (A24)", () => {
  it("one section per group, deduplicated by id, score order inside", () => {
    const items = [
      { id: "new", label: "New post", group: "actions" as const },
      { id: "home", label: "Home", group: "pages" as const },
      { id: "settings", label: "Settings", group: "actions" as const },
      { id: "home", label: "Home duplicate", group: "pages" as const },
      { id: "person-1", label: "Homer", group: "people" as const },
    ];
    const sections = groupCommands("", items);
    expect(sections.map((section) => section.group)).toEqual(["actions", "pages", "people"]);
    expect(sections.flatMap((section) => section.items.map((i) => i.id))).toEqual([
      "new", "settings", "home", "person-1",
    ]);
    // Query ranking stays within groups instead of interleaving headers.
    const queried = groupCommands("ho", items);
    expect(queried.map((section) => section.group)).toEqual(["pages", "people"]);
    expect(groupCommands("zzzz", items)).toEqual([]);
  });
});
