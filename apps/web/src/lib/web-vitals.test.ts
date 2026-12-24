import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHOICE_KEY, CHOICE_LIFETIME, writePrivacyChoice } from "./privacy-choice";
import { initWebVitals, rateVital, vitalRouteGroup } from "./web-vitals";

describe("rateVital", () => {
  it("applies the web.dev thresholds", () => {
    expect(rateVital("LCP", 2500)).toBe("good");
    expect(rateVital("LCP", 3000)).toBe("needs-improvement");
    expect(rateVital("LCP", 4001)).toBe("poor");
    expect(rateVital("CLS", 0.1)).toBe("good");
    expect(rateVital("CLS", 0.2)).toBe("needs-improvement");
    expect(rateVital("INP", 200)).toBe("good");
    expect(rateVital("INP", 501)).toBe("poor");
  });
});

describe("vitalRouteGroup", () => {
  it.each([
    ["/", "/"], ["/login", "/login"], ["/settings?section=safety", "/settings"],
    ["/messages/private-id?invite=secret#anything", "/messages"],
    ["/users/by-username/private-handle", "/profile"], ["/posts/123456", "/posts"],
    ["/not-yet-classified/path", "/other"], ["/invite/private-token", "/other"],
    ["//example.test/private", "/other"], ["https://example.test/private", "/other"],
    ["/messages%2Fprivate-id", "/other"], ["/constructor", "/other"],
  ])("returns only an allowlisted group for %s", (path, group) => {
    expect(vitalRouteGroup(path)).toBe(group);
  });
});

const collector = "https://metrics.example.test/vitals";
type Sample = { startTime: number; interactionId?: number; duration?: number };
let latest: Map<string, (entries: Sample[]) => void>;
let stop: (() => void) | undefined;
const observed = vi.fn();
const disconnected = vi.fn();
const send = vi.fn<typeof fetch>();
const navigate = (path: string) => window.history.replaceState(null, "", path);
beforeEach(() => {
  stop?.();
  localStorage.clear();
  navigate("/posts/private-id?invite=secret#fragment");
  latest = new Map();
  observed.mockClear();
  disconnected.mockClear();
  send.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("PerformanceObserver", class {
    constructor(private callback: (entries: { getEntries: () => Sample[] }) => void) {}
    observe(options: { type: string; buffered: boolean }) {
      observed(options);
      latest.set(options.type, (entries) => this.callback({ getEntries: () => entries }));
    }
    disconnect() { disconnected(); }
  });
});
afterEach(() => {
  stop?.(); stop = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); navigate("/"); localStorage.clear();
});

it("collects nothing without both a configured endpoint and affirmative consent", () => {
  stop = initWebVitals();
  writePrivacyChoice(collector, true);
  expect(observed).not.toHaveBeenCalled();
  localStorage.clear();
  stop = initWebVitals(collector);
  writePrivacyChoice(collector, false);
  window.dispatchEvent(new Event("pagehide"));
  expect(observed).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("observes only after permission and sends coarse categories without credentials or referrers", () => {
  stop = initWebVitals(collector);
  writePrivacyChoice(collector, true);
  expect(observed).toHaveBeenCalledTimes(3);
  expect(observed.mock.calls.every(([options]) => options.buffered === false)).toBe(true);
  latest.get("event")?.([{ startTime: 0, interactionId: 1, duration: 9999 }]);
  latest.get("event")?.([{ startTime: performance.now() + 1, interactionId: 2, duration: 45 }]);
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(new Event("pagehide"));
  const samples = [{ name: "INP", value: 45, rating: "good", path: "/posts" }];
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(collector, expect.objectContaining({
    method: "POST", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", body: JSON.stringify({ samples }),
  }));
  expect(window.__incommonVitals).toEqual(samples);
  writePrivacyChoice(collector, false);
  expect(disconnected).toHaveBeenCalledTimes(3);
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(window.__incommonVitals).toBeUndefined();
});

it("checks local storage again at send time, even before a cross-tab event arrives", () => {
  writePrivacyChoice(collector, true);
  stop = initWebVitals(collector);
  latest.get("event")?.([{ startTime: performance.now() + 1, interactionId: 2, duration: 45 }]);
  localStorage.removeItem(CHOICE_KEY);
  window.dispatchEvent(new Event("pagehide"));
  expect(send).not.toHaveBeenCalled();
  window.dispatchEvent(new StorageEvent("storage", { key: null }));
  expect(disconnected).toHaveBeenCalledTimes(3);
});

it("requires a fresh choice on expiry and on changed collectors", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  writePrivacyChoice(collector, true);
  stop = initWebVitals(collector + "-new");
  expect(observed).not.toHaveBeenCalled();
  stop = initWebVitals(collector);
  expect(observed).toHaveBeenCalledTimes(3);
  vi.setSystemTime(Date.now() + CHOICE_LIFETIME);
  window.dispatchEvent(new Event("pageshow"));
  expect(disconnected).toHaveBeenCalledTimes(3);
  window.dispatchEvent(new Event("pagehide"));
  expect(send).not.toHaveBeenCalled();
});

it("suspends on auth routes and discards the previous route's samples", () => {
  writePrivacyChoice(collector, true);
  let onRoute: (() => void) | undefined;
  stop = initWebVitals(collector, (fn) => { onRoute = fn; return () => {}; });
  latest.get("event")?.([{ startTime: performance.now() + 1, interactionId: 2, duration: 700 }]);
  navigate("/identity/consent"); onRoute?.();
  expect(disconnected).toHaveBeenCalledTimes(3);
  window.dispatchEvent(new Event("pagehide"));
  expect(send).not.toHaveBeenCalled();
  navigate("/home"); onRoute?.();
  expect(observed).toHaveBeenCalledTimes(6);
  window.dispatchEvent(new Event("pagehide"));
  expect(send).not.toHaveBeenCalled();
});

it.each(["/messages", "/messages/private-id", "/secure-messages"])("never observes the private conversation workspace %s with stored affirmative consent", path => {
  navigate(path);
  writePrivacyChoice(collector, true);
  stop = initWebVitals(collector);
  expect(observed).not.toHaveBeenCalled();
  window.dispatchEvent(new Event("pagehide"));
  expect(send).not.toHaveBeenCalled();
});

it("discards previous measurements before a conversation workspace opens", () => {
  writePrivacyChoice(collector, true);
  let onRoute: (() => void) | undefined;
  stop = initWebVitals(collector, (fn) => { onRoute = fn; return () => {}; });
  latest.get("event")?.([{ startTime: performance.now() + 1, interactionId: 2, duration: 700 }]);
  navigate("/messages"); onRoute?.();
  expect(disconnected).toHaveBeenCalledTimes(3);
  window.dispatchEvent(new Event("pagehide"));
  expect(send).not.toHaveBeenCalled();
  navigate("/secure-messages"); onRoute?.();
  expect(observed).toHaveBeenCalledTimes(3);
});
