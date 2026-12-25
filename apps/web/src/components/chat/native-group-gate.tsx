import { NativeWorkerRetirement } from "./native-worker-retirement";
import { lazy, Suspense, useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { nativeGroupEnabled, nativeHostedBuild, nativeHostedDocumentAllowed } from "@/lib/e2ee/native-dm-config";
import { pilotRuntimeAvailable } from "@/lib/e2ee/pilot-config";
import { secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
const NativeGroupPanel = import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true" && import.meta.env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true" && import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT === "true"
  ? lazy(() => import("./native-group-panel").then(m => ({ default: m.NativeGroupPanel }))) : null;
export function NativeGroupGate(props: { ownerId?: string; conversationId?: string | null }) {
  return <RuntimeGate key={JSON.stringify([props.ownerId, props.conversationId])} {...props}/>;
}
function RuntimeGate({ ownerId, conversationId }: { ownerId?: string; conversationId?: string | null }) {
  const { language } = useI18n();
  const copy = nativeGroupCopy(language), inbox = secureInboxCopy(language), ordinary = secureContinuationCopy(language);
  const enabled = nativeGroupEnabled() && !!ownerId && !!conversationId;
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!enabled) return;
    if (nativeHostedBuild && !nativeHostedDocumentAllowed()) { setAvailable(false); return; }
    let active = true, invalidated = false;
    const block = () => { invalidated = true; if (active) setAvailable(false); };
    let worker: ServiceWorkerContainer;
    try { worker = navigator.serviceWorker; if (!worker) { block(); return; } }
    catch { block(); return; }
    worker.addEventListener("controllerchange", block);
    void pilotRuntimeAvailable().then(ok => { if (active) setAvailable(ok && !invalidated && !worker.controller && (!nativeHostedBuild || nativeHostedDocumentAllowed())); }, block);
    return () => { active = false; worker.removeEventListener("controllerchange", block); };
  }, [enabled]);
  return <main className="mx-auto min-h-dvh max-w-2xl space-y-4 p-4 sm:p-6">
    <a href={conversationId ? "/messages/" + encodeURIComponent(conversationId) : "/messages"} className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-primary-text">{ordinary.back}</a>
    <header className="space-y-2"><h1 className="text-xl font-semibold">{copy.title}</h1><p className="text-sm leading-relaxed text-muted-foreground">{copy.boundary}</p></header>
    {enabled && available && (!nativeHostedBuild || nativeHostedDocumentAllowed()) && ownerId && conversationId && NativeGroupPanel ? <Suspense fallback={<p role="status">{inbox.checking}</p>}><NativeGroupPanel ownerId={ownerId} conversationId={conversationId}/></Suspense>
      : <p role="status" className="text-sm text-muted-foreground">{enabled && available === null ? inbox.checking : inbox.runtimeBlocked}</p>}
    {enabled && available === false && <NativeWorkerRetirement />}
  </main>;
}
