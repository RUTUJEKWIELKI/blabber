import { NativeWorkerRetirement } from "./native-worker-retirement";
import { lazy, Suspense, useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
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
  return <main className="mx-auto min-h-dvh max-w-2xl space-y-4 p-4 sm:p-6">
    <a href="/settings?section=account" className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm text-primary-text">{t("nav.settings")}</a>
    <header className="space-y-2"><h1 className="text-xl font-semibold">{production?nativeDmAccountCopy(language).manage:nativeGroupRequiredEnabled()?nativeRequiredCopy(language).deviceTitle:copy.title}</h1><p className="text-sm leading-relaxed text-muted-foreground">{production?nativePolicyIntroCopy(language).scope:nativeGroupRequiredEnabled()?nativeRequiredCopy(language).onboarding:copy.boundary}</p>{production&&<p className="text-sm text-muted-foreground">{nativePolicyIntroCopy(language).backupUnavailable}</p>}{nativeGroupRequiredEnabled()&&nativeHistoryArchiveEnabled()&&<p className="text-sm text-muted-foreground">{nativeRequiredCopy(language).archiveBoundary}</p>}</header>
    {enabled && available && (!nativeHostedBuild || nativeHostedDocumentAllowed()) && ownerId && NativeDevicePanel ? <Suspense fallback={<p role="status">{inbox.checking}</p>}><NativeDevicePanel ownerId={ownerId}/></Suspense>
      : <p role="status" className="text-sm text-muted-foreground">{enabled && available === null ? inbox.checking : inbox.runtimeBlocked}</p>}
    {enabled && available === false && <NativeWorkerRetirement />}
  </main>;
}
