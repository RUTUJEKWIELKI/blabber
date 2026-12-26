import { NativeWorkerRetirement } from "./native-worker-retirement";
import { lazy, Suspense, useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeDeviceWorkspaceCopy } from "@/lib/i18n/native-device-workspace";
import { NativeWorkspaceFrame, workspaceCard } from "./native-workspace-frame";
import { CircleAlert, LoaderCircle } from "lucide-react";
import { nativeDeviceCopy } from "@/lib/i18n/native-device";
import { nativeDmEnabled, nativeProductionDmEnabled, nativeGroupRequiredEnabled, nativeHistoryArchiveEnabled, nativeHostedBuild, nativeHostedDocumentAllowed } from "@/lib/e2ee/native-dm-config";
import { pilotRuntimeAvailable } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
const NativeDevicePanel = import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true"
  ? lazy(() => import("./native-device-panel").then(m => ({ default: m.NativeDevicePanel }))) : null;
export function NativeDeviceGate({ ownerId }: { ownerId?: string }) {
  return <RuntimeGate key={ownerId ?? "guest"} ownerId={ownerId}/>;
}
function RuntimeGate({ ownerId }: { ownerId?: string }) {
  const { language, t } = useI18n();
  const copy = nativeDeviceCopy(language);
  const inbox = secureInboxCopy(language);
  const production = nativeProductionDmEnabled();
  const enabled = nativeDmEnabled() && !!ownerId;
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
  const guide = nativeDeviceWorkspaceCopy(language);
  const title = production ? guide.title : nativeGroupRequiredEnabled() ? nativeRequiredCopy(language).deviceTitle : copy.title;
  const waiting = enabled && available === null;
  return <NativeWorkspaceFrame backHref="/settings?section=account#settings-account-e2ee" backLabel={t("nav.settings")}
    kicker={nativeDmAccountCopy(language).title} title={title}
    description={production ? guide.reason : nativeGroupRequiredEnabled() ? nativeRequiredCopy(language).onboarding : copy.boundary}>
    {nativeGroupRequiredEnabled() && nativeHistoryArchiveEnabled() && <p className="text-sm text-muted-foreground">{nativeRequiredCopy(language).archiveBoundary}</p>}
    {enabled && available && (!nativeHostedBuild || nativeHostedDocumentAllowed()) && ownerId && NativeDevicePanel ?
      <Suspense fallback={<p role="status" className={workspaceCard}>{inbox.checking}</p>}><NativeDevicePanel ownerId={ownerId}/></Suspense>
      : <section role={waiting ? "status" : "alert"} className={workspaceCard + " flex items-start gap-3 space-y-0 text-sm"}>
        {waiting ? <LoaderCircle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary-text motion-safe:animate-spin"/> : <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0"/>}
        <p>{waiting ? inbox.checking : inbox.runtimeBlocked}</p>
      </section>}
    {enabled && available === false && <NativeWorkerRetirement />}
  </NativeWorkspaceFrame>;
}
