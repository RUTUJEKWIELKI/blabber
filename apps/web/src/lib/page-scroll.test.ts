import { afterEach, expect, it, vi } from "vitest";

import { motionScrollBehavior } from "./page-scroll";

afterEach(() => {
  delete document.documentElement.dataset.reduceMotion;
  vi.unstubAllGlobals();
});

it("allows smooth scrolling only when both the app and OS allow motion", () => {
  const root = document.documentElement;
  const query = { matches: true };
  vi.stubGlobal("matchMedia", (feature: string) => {
    expect(feature).toBe("(prefers-reduced-motion: no-preference)");
    return query;
  });

  expect(motionScrollBehavior()).toBe("auto");
  root.dataset.reduceMotion = "false";
  expect(motionScrollBehavior()).toBe("smooth");

  query.matches = false;
  expect(motionScrollBehavior()).toBe("auto");
  query.matches = true;
  root.dataset.reduceMotion = "true";
  expect(motionScrollBehavior()).toBe("auto");
});
