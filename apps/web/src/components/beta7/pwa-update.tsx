import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useI18n } from "@/lib/i18n";
import { nativeDmBuild, nativeProductionDmBuild } from "@/lib/e2ee/native-dm-config";
import { securePilotBuild } from "@/lib/e2ee/pilot-config";
import { ordinaryBrowserPwaAllowed, subscribeOrdinaryNativePwaAllowed } from "@/lib/e2ee/native-production-browser";

/**
 * PWA update prompt (Etap Beta 7). The service worker no longer calls
 * skipWaiting on install; a waiting worker surfaces here and only takes
 * over when the user reloads, so a deploy never swaps assets mid-session.
 */
export function PwaUpdatePrompt({ deferred = false }: { deferred?: boolean } = {}) {
  const { t } = useI18n();
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const reloading = useRef(false);
  const pwaAllowed=useSyncExternalStore(subscribeOrdinaryNativePwaAllowed,ordinaryBrowserPwaAllowed,()=>false) && (!nativeDmBuild || nativeProductionDmBuild) && !securePilotBuild;

  useEffect(() => {
    if (!pwaAllowed || !("serviceWorker" in navigator)) return;
    let live=true;
    let registration: ServiceWorkerRegistration | undefined;
    let interval: number | undefined;

    const track = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (live && ordinaryBrowserPwaAllowed() && worker.state === "installed" && navigator.serviceWorker.controller) {
          setWaiting(worker);
          setDismissed(false);
        }
      });
    };

    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!live || !reg || !ordinaryBrowserPwaAllowed()) return;
        registration = reg;
        if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
        track(reg.installing);
        reg.addEventListener("updatefound", () => track(reg.installing));
        interval = window.setInterval(() => { if (live && ordinaryBrowserPwaAllowed()) void reg.update().catch(() => undefined); }, 60 * 60_000);
      })
      .catch(() => undefined);

    const onControllerChange = () => {
      if (reloading.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      live=false;
      if (interval) window.clearInterval(interval);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      void registration;
    };
  }, [pwaAllowed]);

  // Keep tracking the waiting worker, but never interrupt a protected form.
  if (!pwaAllowed || !waiting || dismissed || deferred) return null;

  return (
    <aside
      role="status"
      aria-labelledby="beta7-pwa-title"
      className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 z-(--layer-floating) max-h-[calc(100dvh-7rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card shadow-(--shadow-dialog) p-4 sm:bottom-4"
    >
      <h2 id="beta7-pwa-title" className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">
        {t("beta7.pwaUpdateTitle")}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("beta7.pwaUpdateBody")}</p>
      <div className="mt-3 flex flex-wrap gap-1">
        <button
          type="button"
          className="inline-flex min-h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => {
            if (!ordinaryBrowserPwaAllowed()) return;
            reloading.current = true;
            waiting.postMessage({ type: "SKIP_WAITING" });
            // Fallback if controllerchange never fires (old SW).
            window.setTimeout(() => window.location.reload(), 1500);
          }}
        >
          {t("beta7.pwaUpdateReload")}
        </button>
        <button
          type="button"
          className="inline-flex min-h-11 items-center rounded-xl px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          onClick={() => setDismissed(true)}
        >
          {t("beta7.pwaUpdateLater")}
        </button>
      </div>
    </aside>
  );
}
