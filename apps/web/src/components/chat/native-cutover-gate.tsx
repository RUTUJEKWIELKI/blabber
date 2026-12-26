import { ArrowRight, LockKeyhole } from "lucide-react";
import { conversationGuide } from "@/lib/i18n/native-conversation-guide";
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { groupReleaseCopy } from "@/lib/i18n/native-group-release";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { nativeGroupCutoverEnabled, nativeGroupEnabled, nativeProductionBuild, nativeProductionDmEnabled, nativeHostedBuild, nativeHostedDocumentAllowed } from "@/lib/e2ee/native-dm-config";
import { pilotRuntimeAvailable } from "@/lib/e2ee/pilot-config";
import { Button } from "@blabber/ui/components/button";
import { nativeThreadPath } from "@/lib/e2ee/continuation-path";
import { secureDocumentLoaded, secureDocumentPath } from "@/lib/e2ee/document-boundary";
import { nativeSecureDocumentCopy } from "@/lib/i18n/native-secure-document";
import { NativeWorkerRetirement } from "./native-worker-retirement";

// Keep both Wire and all native cryptographic code out of an OFF release.
const NativeGroupPanel = import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT === "true"
  ? lazy(() => import("./native-group-panel").then(m => ({ default: m.NativeGroupPanel }))) : null;

type Props = { productionGroup?:boolean; participants?:{id:string;name:string;username:string|null}[]; ownerId:string; conversationId:string; closedNative:boolean; requiredPending?:boolean; requiredLegacy?:boolean; onNativeClosed?:()=>void; onCutoverChanged?:()=>void };
class NativePanelBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
export function NativeCutoverGate(props: Props) {
  return <RuntimeGate key={JSON.stringify([props.ownerId, props.conversationId, props.closedNative, props.requiredPending, props.requiredLegacy])} {...props}/>;
}
function RuntimeGate({ownerId,conversationId,productionGroup,participants,closedNative,requiredPending,requiredLegacy,onNativeClosed,onCutoverChanged}:Props) {
  const {language,t}=useI18n();const copy=nativeCutoverCopy(language), group=nativeGroupCopy(language), inbox=secureInboxCopy(language);
  const required=nativeRequiredCopy(language), old=nativeRequiredLegacyCopy(language);
  const enabled=(nativeProductionDmEnabled() ? (!requiredPending&&!requiredLegacy&&nativeGroupEnabled())
    : !nativeProductionBuild&&((requiredPending||requiredLegacy)?nativeGroupEnabled():nativeGroupCutoverEnabled()))&&!!NativeGroupPanel;
  const isolated = secureDocumentLoaded() && secureDocumentPath(location.pathname);
  const localDocument = ["localhost","127.0.0.1","[::1]"].includes(location.hostname);
  const mayProbe = enabled && (isolated || (!nativeHostedBuild && localDocument));
  const documentCopy = nativeSecureDocumentCopy(language);
  const [available,setAvailable]=useState<boolean|null>(null);
  useEffect(()=>{
    if(!mayProbe)return;
    if(nativeHostedBuild&&!nativeHostedDocumentAllowed()){setAvailable(false);return;}
    let live=true;let invalidated=false;const block=()=>{invalidated=true;if(live)setAvailable(false);};
    let worker:ServiceWorkerContainer;
    try{worker=navigator.serviceWorker;if(!worker){block();return;}}catch{block();return;}
    worker.addEventListener("controllerchange",block);
    void pilotRuntimeAvailable().then(ok=>{if(live&&!invalidated)setAvailable(ok&&!worker.controller&&(!nativeHostedBuild||nativeHostedDocumentAllowed()));},block);
    return()=>{live=false;worker.removeEventListener("controllerchange",block);};
  },[mayProbe]);
  const openSecure = enabled && !isolated;
  // Ordinary navigation intentionally lands outside the crypto document;
  // this is a normal doorway, not an encryption error.
  const entrance=<section className="min-w-0 space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
    <h3 className="flex items-center gap-2 text-base font-semibold"><LockKeyhole aria-hidden="true" className="size-5 shrink-0 text-primary-text"/>{closedNative?copy.list:copy.setup}</h3>
    <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{documentCopy.boundary}</p>
    <a href={nativeThreadPath(conversationId)} className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring">{documentCopy.open}<ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180"/></a>
  </section>;
  const unavailable=<section className="space-y-3 rounded-2xl border border-border bg-card p-4">
    <p role="alert" className="max-w-prose text-sm leading-relaxed text-muted-foreground">{requiredLegacy?old.unavailable:requiredPending?required.unavailable:closedNative?copy.unavailable:inbox.runtimeBlocked}</p>
    {enabled && isolated && <><NativeWorkerRetirement/><Button type="button" variant="outline" className="min-h-11" onClick={()=>window.location.reload()}>{t("common.tryAgain")}</Button></>}
  </section>;
  return <div className="min-w-0 space-y-3">
    {!closedNative&&!openSecure&&!(nativeProductionDmEnabled()&&mayProbe)&&<p className="text-xs leading-relaxed text-muted-foreground">{productionGroup?groupReleaseCopy(language).scope:nativeProductionDmEnabled()?conversationGuide(language).why:group.boundary}</p>}
    {mayProbe&&available&&(!nativeHostedBuild||nativeHostedDocumentAllowed())&&NativeGroupPanel?<NativePanelBoundary fallback={unavailable}><Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{inbox.checking}</p>}><NativeGroupPanel ownerId={ownerId} conversationId={conversationId} productionGroup={productionGroup} participants={participants} closedNative={closedNative} requiredPending={requiredPending} requiredLegacy={requiredLegacy} onNativeClosed={onNativeClosed} onCutoverChanged={onCutoverChanged}/></Suspense></NativePanelBoundary>
      : mayProbe&&available===null?<p role="status" className="text-sm text-muted-foreground">{inbox.checking}</p>:openSecure?entrance:unavailable}
  </div>;
}

/** An explicit opt-in panel for an ordinary, still-open private thread. */
export function NativeCutoverSetup(props: Omit<Props,"closedNative">) {
  const {language}=useI18n();const copy=nativeCutoverCopy(language);const [open,setOpen]=useState(false);
  if(!nativeGroupCutoverEnabled())return null;
  return <details className="min-w-0 shrink-0 border-b border-border bg-card px-3 py-1" open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-primary-text focus-visible:outline-2 focus-visible:outline-ring">{copy.setup}</summary>
    {open&&<div className="max-h-[55dvh] space-y-2 overflow-y-auto overscroll-contain pb-3"><NativeCutoverGate {...props} closedNative={false}/></div>}
  </details>;
}
