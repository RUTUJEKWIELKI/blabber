import { lazy, Suspense, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { conversationCutoverBuild, managedSecurePilot, pilotRuntimeAvailable, SECURE_INBOX_PATH } from "@/lib/e2ee/pilot-config";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { useI18n } from "@/lib/i18n";

const SecureInbox = lazy(() => import("./secure-inbox").then(module => ({ default: module.SecureInbox })));
type GateProps = {ownerId?: string; homeserver: string | null; mappedConversationId?:string|null};

export function SecureInboxGate(props: GateProps) {
  // A prior account/document's successful check cannot open the next account.
  return <RuntimeGate key={JSON.stringify([props.ownerId, props.homeserver, props.mappedConversationId])} {...props}/>;
}

function RuntimeGate({ownerId, homeserver, mappedConversationId}: GateProps) {
  const { t, language } = useI18n();
  const copy = secureInboxCopy(language);
  const mappedAvailable=mappedConversationId===undefined || (!!mappedConversationId && conversationCutoverBuild && managedSecurePilot);
  const mappedCopy=secureContinuationCopy(language);
  const retryPath=mappedConversationId? SECURE_INBOX_PATH+"?"+new URLSearchParams({conversation:mappedConversationId}):SECURE_INBOX_PATH;
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    if (!homeserver || !ownerId || !mappedAvailable) return;
    let worker: ServiceWorkerContainer;
    try { worker = navigator.serviceWorker; if (!worker) { setAvailable(false); return; } }
    catch { setAvailable(false); return; }
    let invalidated = false;
    const controllerChanged = () => { invalidated = true; if (mounted) setAvailable(false); };
    worker.addEventListener("controllerchange", controllerChanged);
    // Also rejects a client-side navigation from an older app document whose
    // stricter CSP remains in force. An actual reload is the escape hatch.
    void pilotRuntimeAvailable().then(ok => { if (mounted) setAvailable(ok && !invalidated); }, () => { if (mounted) setAvailable(false); });
    return () => { mounted = false; worker.removeEventListener("controllerchange", controllerChanged); };
  }, [homeserver, ownerId, mappedAvailable]);

  return <main className="mx-auto min-h-dvh max-w-4xl px-4 py-4 sm:px-6 sm:py-6">
    <a href="/messages" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />{t("chat.backToList")}
    </a>
    {!homeserver || !ownerId || !mappedAvailable ? <section className="mt-3 rounded-xl border border-border bg-card p-4" role="status">
      <h1 className="text-xl font-semibold">{copy.title}</h1><p className="mt-2 text-sm text-muted-foreground">{mappedConversationId!==undefined?mappedCopy.unavailable:copy.failed}</p><p className="mt-2 text-sm text-muted-foreground">{copy.boundary}</p>
    </section> : available === false ? <section role="alert" className="mt-3 space-y-3 rounded-xl border border-border bg-card p-4">
      <h1 className="text-xl font-semibold">{copy.title}</h1><p className="text-sm leading-relaxed text-muted-foreground">{copy.runtimeBlocked}</p>
      <p className="text-sm leading-relaxed text-muted-foreground">{copy.boundary}</p>
      <a href={retryPath} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{copy.retry}</a>
    </section> : available === true ? <Suspense fallback={<p role="status" className="mt-3 text-sm">{t("common.loading")}</p>}>
      <SecureInbox key={ownerId + "|" + homeserver} homeserverUrl={homeserver} incommonUserId={ownerId} boundAccount={managedSecurePilot} mappedConversationId={mappedConversationId??undefined}/>
    </Suspense> : <p role="status" className="mt-3 text-sm">{t("common.loading")}</p>}
  </main>;
}
