/**
 * Lightweight Core Web Vitals collection (no dependency): LCP, CLS and
 * INP via PerformanceObserver, reported once when the page hides.
 *
 * Reporting is opt-in: set VITE_WEB_VITALS_ENDPOINT to a URL that
 * accepts a JSON POST (sent with navigator.sendBeacon). Without it the
 * metrics are only exposed on `window.__incommonVitals` for manual
 * inspection / Lighthouse-adjacent debugging, and nothing leaves the
 * browser. See docs/performance.md.
 */

export type VitalName = "LCP" | "CLS" | "INP";

export interface VitalSample {
  name: VitalName;
  value: number;
  rating: "good" | "needs-improvement" | "poor";
  path: string;
}

// Never put a raw path (user handles, message IDs, invite tokens, future
// routes) in a metric. The wire format stays stable; cardinality is bounded.
const vitalRouteGroups = new Map([
  ["/", "/"], ["/home", "/home"], ["/login", "/login"], ["/register", "/register"],
  ["/search", "/search"], ["/explore", "/explore"], ["/settings", "/settings"],
  ["/notifications", "/notifications"], ["/messages", "/messages"], ["/posts", "/posts"],
  ["/profile", "/profile"], ["/users", "/profile"], ["/spaces", "/spaces"],
]);

export function vitalRouteGroup(pathname: string): string {
  const match = /^\/([^/?#]*)(?:[/?#]|$)/.exec(pathname);
  if (!match || (match[1] === "" && pathname.startsWith("//"))) return "/other";
  return vitalRouteGroups.get(`/${match[1]}`) ?? "/other";
}

/** Official web.dev thresholds: [good, poor] boundaries per metric. */
export const VITAL_THRESHOLDS: Record<VitalName, [number, number]> = {
  LCP: [2500, 4000],
  CLS: [0.1, 0.25],
  INP: [200, 500],
};

export function rateVital(name: VitalName, value: number): VitalSample["rating"] {
  const [good, poor] = VITAL_THRESHOLDS[name];
  if (value <= good) return "good";
  if (value <= poor) return "needs-improvement";
  return "poor";
}

declare global {
  interface Window {
    __incommonVitals?: VitalSample[];
  }
}

let started = false;

/** Start observing; safe to call repeatedly and outside the browser. */
export function initWebVitals(endpoint?: string): void {
  if (started || typeof window === "undefined" || typeof PerformanceObserver === "undefined" ||
      /^\/identity(?:\/|$)/.test(window.location.pathname)) {
    return;
  }
  started = true;

  const values: Partial<Record<VitalName, number>> = {};
  let clsValue = 0;
  let clsSessionValue = 0;
  let clsSessionStart = 0;
  let lastShiftAt = 0;

  const observe = (type: string, handler: (entries: PerformanceEntry[]) => void) => {
    try {
      const observer = new PerformanceObserver((list) => handler(list.getEntries()));
      observer.observe({ type, buffered: true } as PerformanceObserverInit);
    } catch {
      // Entry type unsupported in this browser; skip that metric.
    }
  };

  observe("largest-contentful-paint", (entries) => {
    const last = entries.at(-1);
    if (last) values.LCP = last.startTime;
  });

  observe("layout-shift", (entries) => {
    for (const entry of entries as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
      if (entry.hadRecentInput) continue;
      // Session-window CLS (web.dev definition): shifts separated by
      // >1s start a new window; windows are capped at 5s.
      if (clsSessionStart && entry.startTime - lastShiftAt > 1000) {
        clsSessionValue = 0;
        clsSessionStart = entry.startTime;
      }
      if (!clsSessionStart) clsSessionStart = entry.startTime;
      if (entry.startTime - clsSessionStart < 5000) {
        clsSessionValue += entry.value;
        clsValue = Math.max(clsValue, clsSessionValue);
      }
      lastShiftAt = entry.startTime;
    }
    values.CLS = clsValue;
  });

  observe("event", (entries) => {
    for (const entry of entries as Array<PerformanceEntry & { duration: number; interactionId?: number }>) {
      if (!entry.interactionId) continue;
      values.INP = Math.max(values.INP ?? 0, entry.duration);
    }
  });

  let reported = false;
  const report = () => {
    if (reported || /^\/identity(?:\/|$)/.test(window.location.pathname)) return;
    reported = true;
    const samples = (Object.entries(values) as Array<[VitalName, number]>).map(
      ([name, value]) => ({
        name,
        value: Math.round(value * 1000) / 1000,
        rating: rateVital(name, value),
        path: vitalRouteGroup(window.location.pathname),
      }),
    );
    if (!samples.length) return;
    window.__incommonVitals = samples;
    if (endpoint && typeof navigator !== "undefined" && navigator.sendBeacon) {
      try {
        navigator.sendBeacon(
          endpoint,
          new Blob([JSON.stringify({ samples })], { type: "application/json" }),
        );
      } catch {
        // Metrics must never break the page.
      }
    }
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") report();
  });
  window.addEventListener("pagehide", report);
}
