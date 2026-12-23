import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { getLanguage } from "@/lib/preferences";
import { pilotHomeserver, pilotRuntimeAvailable, SECURE_INBOX_PATH, managedSecurePilot } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { useI18n } from "@/lib/i18n";

// A separate route, not a legacy conversation ID. The SDK/WASM and any
// credential input are never instantiated in the ordinary Messages view.
const SecureInbox = lazy(() => import("@/components/chat/secure-inbox").then(module => ({ default: module.SecureInbox })));
export const Route = createFileRoute("/_auth/secure-messages")({
  component: SecureMessagesPage,
  head: () => ({ meta: [{ title: secureInboxCopy(getLanguage()).title }] }),
});

function SecureMessagesPage() {
  const { t, language } = useI18n();
  const copy = secureInboxCopy(language);
  const { session } = Route.useRouteContext();
  const ownerId = session.data?.user.id;
  const homeserver = pilotHomeserver();
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    if (!homeserver || !ownerId) return;
    let worker: ServiceWorkerContainer;
    try { worker = navigator.serviceWorker; if (!worker) { setAvailable(false); return; } }
    catch { setAvailable(false); return; }
    let invalidated = false;
    const controllerChanged = () => { invalidated = true; if (mounted) setAvailable(false); };
    worker.addEventListener("controllerchange", controllerChanged);
    // Also rejects a client-side navigation from an older app document whose
    // stricter CSP remains in force. An actual reload is the escape hatch.
    void pilotRuntimeAvailable().then(ok => { if (mounted) setAvailable(ok && !invalidated); });
    return () => { mounted = false; worker.removeEventListener("controllerchange", controllerChanged); };
  }, [homeserver, ownerId]);

  return <main className="mx-auto min-h-dvh max-w-4xl px-4 py-4 sm:px-6 sm:py-6">
    <a href="/messages" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />{t("chat.backToList")}
    </a>
    {!homeserver || !ownerId ? <section className="mt-3 rounded-xl border border-border bg-card p-4" role="status">
      <h1 className="text-xl font-semibold">{copy.title}</h1><p className="mt-2 text-sm text-muted-foreground">{copy.failed}</p><p className="mt-2 text-sm text-muted-foreground">{copy.boundary}</p>
    </section> : available === false ? <section role="alert" className="mt-3 space-y-3 rounded-xl border border-border bg-card p-4">
      <h1 className="text-xl font-semibold">{copy.title}</h1><p className="text-sm leading-relaxed text-muted-foreground">{copy.runtimeBlocked}</p>
      <a href={SECURE_INBOX_PATH} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{copy.retry}</a>
    </section> : available === true ? <Suspense fallback={<p role="status" className="mt-3 text-sm">{t("common.loading")}</p>}>
      <SecureInbox key={ownerId + "|" + homeserver} homeserverUrl={homeserver} incommonUserId={ownerId} boundAccount={managedSecurePilot}/>
    </Suspense> : <p role="status" className="mt-3 text-sm">{t("common.loading")}</p>}
  </main>;
}
