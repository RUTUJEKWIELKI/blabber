import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { nativeGroupCutoverEnabled, nativeGroupEnabled } from "@/lib/e2ee/native-dm-config";
import { pilotRuntimeAvailable } from "@/lib/e2ee/pilot-config";
import { Button } from "@blabber/ui/components/button";

// Keep both Wire and all native cryptographic code out of an OFF release.
const NativeGroupPanel = import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT === "true"
  ? lazy(() => import("./native-group-panel").then(m => ({ default: m.NativeGroupPanel }))) : null;

type Props = { ownerId:string; conversationId:string; closedNative:boolean; requiredPending?:boolean; requiredLegacy?:boolean; onNativeClosed?:()=>void; onCutoverChanged?:()=>void };
class NativePanelBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
export function NativeCutoverGate(props: Props) {
  return <RuntimeGate key={JSON.stringify([props.ownerId, props.conversationId, props.closedNative, props.requiredPending, props.requiredLegacy])} {...props}/>;
}
function RuntimeGate({ownerId,conversationId,closedNative,requiredPending,requiredLegacy,onNativeClosed,onCutoverChanged}:Props) {
  const {language,t}=useI18n();const copy=nativeCutoverCopy(language), group=nativeGroupCopy(language), inbox=secureInboxCopy(language);
  const required=nativeRequiredCopy(language), old=nativeRequiredLegacyCopy(language);
  const enabled=((requiredPending||requiredLegacy)?nativeGroupEnabled():nativeGroupCutoverEnabled())&&!!NativeGroupPanel;
  const [available,setAvailable]=useState<boolean|null>(null);
  useEffect(()=>{
    if(!enabled)return;
    let live=true;const block=()=>{if(live)setAvailable(false);};
    let worker:ServiceWorkerContainer;
    try{worker=navigator.serviceWorker;if(!worker){block();return;}}catch{block();return;}
    worker.addEventListener("controllerchange",block);
    void pilotRuntimeAvailable().then(ok=>{if(live)setAvailable(ok&&!worker.controller);},block);
    return()=>{live=false;worker.removeEventListener("controllerchange",block);};
  },[enabled]);
  const unavailable=<div className="space-y-2 rounded-lg border border-border p-3"><p role="alert" className="text-sm text-muted-foreground">{requiredLegacy?old.unavailable:requiredPending?required.unavailable:closedNative?copy.unavailable:inbox.runtimeBlocked}</p>{enabled&&<Button type="button" variant="outline" className="min-h-11" onClick={()=>window.location.reload()}>{t("common.tryAgain")}</Button>}</div>;
  return <div className="min-w-0 space-y-3">
    {!closedNative&&<p className="text-xs leading-relaxed text-muted-foreground">{group.boundary}</p>}
    {enabled&&available&&NativeGroupPanel?<NativePanelBoundary fallback={unavailable}><Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{inbox.checking}</p>}><NativeGroupPanel ownerId={ownerId} conversationId={conversationId} closedNative={closedNative} requiredPending={requiredPending} requiredLegacy={requiredLegacy} onNativeClosed={onNativeClosed} onCutoverChanged={onCutoverChanged}/></Suspense></NativePanelBoundary>
      : enabled&&available===null?<p role="status" className="text-sm text-muted-foreground">{inbox.checking}</p>:unavailable}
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
