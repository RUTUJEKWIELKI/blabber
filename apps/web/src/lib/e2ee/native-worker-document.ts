/** Monotonic document-local guard. A worker can intercept HTML or modules
 * before it loses control. Removing the registration is not evidence that
 * this document's already-loaded JavaScript is safe. Only a fresh document
 * initializes a new guard. No route, account change or retry resets it. */
let tainted = false;
let observed: ServiceWorkerContainer | undefined;

function deny(): false {
  tainted = true;
  return false;
}

/** Start observation at native app boot; recheck before preview crypto.
 * Access failures or any controller change keep this document blocked. */
export function nativeWorkerDocumentUncontrolled(): boolean {
  if (tainted) return false;
  try {
    if (!globalThis.isSecureContext || !navigator.serviceWorker) return deny();
    const worker = navigator.serviceWorker;
    if (observed && observed !== worker) return deny();
    if (!observed) {
      observed = worker;
      worker.addEventListener("controllerchange", deny);
      // A navigation previously served by a worker is also tainted even if
      // the controller disappeared before the app scripts started running.
      if (performance.getEntriesByType("navigation").some(entry =>
        (entry as PerformanceNavigationTiming).workerStart > 0)) return deny();
    }
    return worker.controller ? deny() : true;
  } catch {
    return deny();
  }
}
