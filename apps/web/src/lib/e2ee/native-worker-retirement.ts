import { nativeDmEnabled } from "./native-dm-config";

type Candidate = {
  container: ServiceWorkerContainer;
  registration: ServiceWorkerRegistration;
  controller: ServiceWorker;
  documentUrl: string;
};

function matches(candidate: Candidate): boolean {
  const {container, registration, controller, documentUrl} = candidate;
  const origin = new URL(documentUrl).origin;
  const script = new URL("/sw.js", origin).href;
  // Do not touch another scope, a query-versioned script, or a concurrent
  // installation of any other worker. Even a same-origin URL is not enough.
  return nativeDmEnabled() &&
    globalThis.isSecureContext &&
    location.href === documentUrl &&
    navigator.serviceWorker === container &&
    container.controller === controller &&
    controller.scriptURL === script &&
    registration.scope === new URL("/", origin).href &&
    registration.active?.scriptURL === script &&
    [registration.waiting, registration.installing].every(worker => !worker || worker.scriptURL === script);
}

async function candidate(): Promise<Candidate | null> {
  try {
    if (!nativeDmEnabled() || !globalThis.isSecureContext) return null;
    const container = navigator.serviceWorker;
    const controller = container?.controller;
    if (!controller) return null;
    const documentUrl = location.href;
    const registration = await container.getRegistration(documentUrl);
    if (!registration) return null;
    const found = {container, registration, controller, documentUrl};
    return matches(found) ? found : null;
  } catch {
    return null;
  }
}

/** Read-only presentation. Every explicit retirement rechecks the current
 * document, controller identity, scope, and every live script URL. */
export async function canRetireNativeWorker(): Promise<boolean> {
  return !!await candidate();
}

/** Call only from the explicit "remove offline worker and reload" action.
 * A successful unregister is NOT proof that this document is uncontrolled.
 * The caller may reload ONCE. Every cryptographic runtime still checks
 * navigator.serviceWorker.controller independently in the fresh document.
 *
 * Browser registration is origin-wide: this affects offline mode and push
 * on this site, not another app or an independently scoped registration.
 * Never clear Cache Storage, IndexedDB, localStorage, OPFS or key stores. */
export async function retireNativeWorker(): Promise<boolean> {
  const found = await candidate();
  if (!found) return false;
  try {
    return matches(found) && await found.registration.unregister();
  } catch {
    return false;
  }
}
