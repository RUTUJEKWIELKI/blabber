import { describe, expect, it, vi } from "vitest";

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

it("does not even initialize observers on a signed authorization page", () => {
  const priorPath = window.location.pathname + window.location.search + window.location.hash;
  const observe = vi.fn();
  try {
    window.history.replaceState(null, "", "/identity/consent?oauth_query=signed-request");
    vi.stubGlobal("PerformanceObserver", class { observe = observe; });
    initWebVitals("/metrics");
    expect(observe).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", priorPath);
  }
});

it("reports only a route group to the configured endpoint and local metrics", async () => {
  const priorPath = window.location.pathname + window.location.search + window.location.hash;
  const previous = Object.getOwnPropertyDescriptor(navigator, "sendBeacon");
  const beacon = vi.fn(() => true);
  try {
    window.history.replaceState(null, "", "/messages/private-conversation?invite=private-code#member");
    vi.stubGlobal("PerformanceObserver", class {
      constructor(private readonly callback: (list: { getEntries: () => { startTime: number }[] }) => void) {}
      observe({ type }: { type: string }) {
        if (type === "largest-contentful-paint") this.callback({ getEntries: () => [{ startTime: 123 }] });
      }
    });
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beacon });
    initWebVitals("/metrics");
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, blob] = beacon.mock.calls[0]! as unknown as [string, Blob];
    const payload = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(blob);
    });
    expect(url).toBe("/metrics");
    const samples = [{ name: "LCP", value: 123, rating: "good", path: "/messages" }];
    expect(JSON.parse(payload)).toEqual({ samples });
    expect(window.__incommonVitals).toEqual(samples);
  } finally {
    if (previous) Object.defineProperty(navigator, "sendBeacon", previous);
    else Reflect.deleteProperty(navigator, "sendBeacon");
    vi.unstubAllGlobals();
    delete window.__incommonVitals;
    window.history.replaceState(null, "", priorPath);
  }
});
