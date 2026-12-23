import { measurementEndpoint, readPrivacyChoice, restrictedMeasurementRoute, subscribePrivacyChoice } from "./privacy-choice";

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

type Cleanup = () => void;
let stopCurrent: Cleanup | undefined;

/** Install once per bootstrap, replacing stale listeners after hot reload. */
export function initWebVitals(endpoint?: string, subscribeRoute?: (listener: Cleanup) => Cleanup): Cleanup {
  stopCurrent?.();
  const url = measurementEndpoint(endpoint);
  if (!url || typeof PerformanceObserver === "undefined") return () => {};
  let endVisit: Cleanup | undefined;
  let activePath: string | undefined;
  const sync = () => {
    const path = window.location.pathname;
    const allowed = readPrivacyChoice(url.href)?.allowed === true && !restrictedMeasurementRoute(path);
    if (allowed && endVisit && activePath === path) return;
    endVisit?.();
    endVisit = undefined;
    activePath = undefined;
    if (allowed) {
      activePath = path;
      endVisit = observeVisit(url, path);
    }
  };
  const unlisten = subscribePrivacyChoice(url.href, sync);
  const unroute = subscribeRoute?.(sync);
  sync();
  const stop = () => {
    unlisten(); unroute?.(); endVisit?.();
    if (stopCurrent === stop) stopCurrent = undefined;
  };
  stopCurrent = stop;
  return stop;
}

function observeVisit(url: URL, path: string): Cleanup {
  const values: Partial<Record<VitalName, number>> = {};
  const observers: PerformanceObserver[] = [];
  const controller = new AbortController();
  const began = performance.now();
  const permitted = () => !controller.signal.aborted && window.location.pathname === path && readPrivacyChoice(url.href)?.allowed === true;
  const observe = (type: string, handler: (entries: PerformanceEntry[]) => void) => {
    try {
      const observer = new PerformanceObserver((list) => {
        if (permitted()) handler(list.getEntries().filter((entry) => entry.startTime >= began));
      });
      // Even if consent was stored before this visit, do not replay entries
      // buffered while the choice or page was ineligible.
      observer.observe({ type, buffered: false });
      observers.push(observer);
    } catch { /* unsupported in this browser */ }
  };
  observe("largest-contentful-paint", (entries) => {
    const last = entries.at(-1);
    if (last) values.LCP = last.startTime;
  });
  let cls = 0, session = 0, start: number | undefined, previous = 0;
  observe("layout-shift", (entries) => {
    for (const entry of entries as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
      if (entry.hadRecentInput) continue;
      if (start === undefined || entry.startTime - previous > 1000 || entry.startTime - start >= 5000) {
        start = entry.startTime; session = 0;
      }
      session += entry.value;
      previous = entry.startTime;
      cls = Math.max(cls, session);
      values.CLS = cls;
    }
  });
  observe("event", (entries) => {
    for (const entry of entries as Array<PerformanceEntry & { interactionId?: number }>) {
      if (entry.interactionId) values.INP = Math.max(values.INP ?? 0, entry.duration);
    }
  });

  let reported = false;
  const report = () => {
    if (reported || !permitted()) return;
    const samples = (Object.entries(values) as Array<[VitalName, number]>).map(([name, value]) => ({
      name, value: Math.round(value * 1000) / 1000, rating: rateVital(name, value), path: vitalRouteGroup(path),
    }));
    if (!samples.length) return;
    reported = true;
    window.__incommonVitals = samples;
    // Unlike sendBeacon, fetch lets us omit cookies, referrers and redirects.
    void fetch(url.href, {
      method: "POST", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ samples }), signal: controller.signal,
    }).catch(() => { /* loss is preferable to a retry after consent changes */ });
  };
  const onVisibility = () => { if (document.visibilityState === "hidden") report(); };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", report);
  return () => {
    controller.abort();
    for (const observer of observers) observer.disconnect();
    delete window.__incommonVitals;
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", report);
  };
}
