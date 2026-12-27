import { exactNativeProductionOrigin, freshNativeProductionDocument } from "./native-preview-origin";
import { securePathClass } from "./secure-paths";
import { nativeWorkerDocumentUncontrolled } from "./native-worker-document";

// Browser-origin policy, not admission, identity or a cryptographic credential.
// A durable marker is deliberately not removed on logout, account switch or
// reload: another ordinary tab must never silently reinstall the root worker.
export const NATIVE_BROWSER_KEY = "incommon:native-browser-boundary:v1";
const PREFERENCE = "without-offline-worker-v1";
const LOCK = "incommon:root-pwa-enrollment:v1";
const EVENT = "incommon:native-browser-boundary";
let confirmedDocument = false;
let confirmationLost = false;
let preparationAttempted = false;

function mode(): "ordinary" | "prepared" | "unknown" {
  try {
    const value = localStorage.getItem(NATIVE_BROWSER_KEY);
    return value === null ? "ordinary" : value === PREFERENCE ? "prepared" : "unknown";
  } catch { return "unknown"; }
}
export const nativeProductionBrowserPrepared = () => mode() === "prepared";
export const ordinaryBrowserPwaAllowed = () => mode() === "ordinary";

/** The root worker has origin-wide scope; do not install it once the user
 * chooses encrypted setup on this browser. Check inside the same lock used
 * by the preparation action to serialize current-version application tabs. */
export async function registerOrdinaryNativePwa(requireLock = true): Promise<void> {
  try {
    if (!ordinaryBrowserPwaAllowed() || !navigator.serviceWorker ||
        securePathClass(location.pathname) !== "ordinary") return;
    if (!navigator.locks) {
      if (!requireLock && ordinaryBrowserPwaAllowed()) await navigator.serviceWorker.register("/sw.js");
      return;
    }
    await navigator.locks.request(LOCK, async () => {
      if (ordinaryBrowserPwaAllowed() && securePathClass(location.pathname) === "ordinary")
        await navigator.serviceWorker.register("/sw.js");
    });
  } catch { /* PWA is progressive enhancement; do not fall back without the lock. */ }
}

export function subscribeOrdinaryNativePwaAllowed(callback: () => void): () => void {
  const change = (event: Event) => {
    if (event.type === EVENT || (event as StorageEvent).key === NATIVE_BROWSER_KEY || (event as StorageEvent).key === null) callback();
  };
  window.addEventListener("storage",change);
  window.addEventListener(EVENT,change);
  return () => { window.removeEventListener("storage",change);window.removeEventListener(EVENT,change); };
}

/** Canonical fresh document is checked even before preparation; an ordinary
 * document with a History API rewrite may not retire a worker for crypto. */
function dedicatedDocument(): boolean {
  try {
    const navigation=performance.getEntriesByType("navigation");
    return globalThis.isSecureContext && !!exactNativeProductionOrigin(location.origin) &&
      navigation.length===1 && freshNativeProductionDocument(location.origin,location.pathname,navigation[0]?.name);
  } catch { return false; }
}

function ownRoot(registration:ServiceWorkerRegistration,controller:ServiceWorker|null):boolean {
  const script=new URL("/sw.js",location.origin).href;
  const workers=[registration.active,registration.waiting,registration.installing].filter(Boolean) as ServiceWorker[];
  return registration.scope===new URL("/",location.origin).href && workers.length>0 &&
    workers.every(worker=>worker.scriptURL===script) &&
    (!controller || registration.active===controller);
}

/** Explicit user action only. Keep the durable choice on failure so a race
 * cannot silently reinstall the worker; retry from a fresh page if needed.
 * Do not touch unrelated scopes, caches, keys, subscriptions or history. */
export async function prepareNativeProductionBrowser():Promise<boolean> {
  try {
    if (!dedicatedDocument() || !navigator.locks || !navigator.serviceWorker) return false;
    const container=navigator.serviceWorker, href=location.href;
    return await navigator.locks.request(LOCK,async()=>{
      if (!dedicatedDocument() || location.href!==href || navigator.serviceWorker!==container || mode()==="unknown") return false;
      const controller=container.controller;
      const candidate=await container.getRegistration(href);
      if (location.href!==href || navigator.serviceWorker!==container || container.controller!==controller ||
          (candidate ? !ownRoot(candidate,controller) : !!controller)) return false;
      // Record the choice before unregistering. All current-version ordinary
      // pages use the same lock and can observe the marker/storage event.
      preparationAttempted=true;
      localStorage.setItem(NATIVE_BROWSER_KEY,PREFERENCE);
      if (!nativeProductionBrowserPrepared()) return false;
      window.dispatchEvent(new Event(EVENT));
      if (!candidate) return true;
      if (!ownRoot(candidate,controller) || container.controller!==controller || location.href!==href) return false;
      return await candidate.unregister();
    });
  } catch { return false; }
}

/** Never trust service-worker scriptURL as an integrity assertion. Preparation
 * is not a crypto check: a new canonical document must independently have no
 * matching registration, no controller, and no prior worker interception.
 * A pre-upgrade tab could still register a root worker; a controlling worker
 * permanently taints this document, not merely its current route. */
export async function confirmNativeProductionBrowserDocument():Promise<boolean> {
  try {
    if (preparationAttempted || confirmationLost || !dedicatedDocument() || !nativeProductionBrowserPrepared() || !nativeWorkerDocumentUncontrolled()) return false;
    const container=navigator.serviceWorker,href=location.href;
    if (await container.getRegistration(href)) return false;
    if (location.href!==href || navigator.serviceWorker!==container || !nativeProductionBrowserPrepared() ||
        !nativeWorkerDocumentUncontrolled() || !dedicatedDocument()) return false;
    if (!confirmedDocument) subscribeOrdinaryNativePwaAllowed(() => {
      if (!nativeProductionBrowserPrepared()) { confirmationLost=true;confirmedDocument=false; }
    });
    confirmedDocument=true;
    return true;
  } catch { return false; }
}

/** All synchronous crypto guards still recheck durable choice, fresh document
 * and monotonic control taint; no fallback to current path or worker identity. */
export function nativeProductionBrowserDocumentAllowed():boolean {
  if (confirmedDocument && !nativeProductionBrowserPrepared()) { confirmationLost=true;confirmedDocument=false; }
  return !preparationAttempted && !confirmationLost && confirmedDocument && nativeProductionBrowserPrepared() && dedicatedDocument() && nativeWorkerDocumentUncontrolled();
}
