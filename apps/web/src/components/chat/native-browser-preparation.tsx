import { useEffect, useRef, useState, type ReactNode } from "react";
import { MonitorCheck, LoaderCircle } from "lucide-react";
import { NativeWorkspaceFrame, workspaceCard } from "./native-workspace-frame";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeDeviceCopy } from "@/lib/i18n/native-device";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeBrowserPreparationCopy } from "@/lib/i18n/native-browser-preparation";
import { nativeWorkerRetirementCopy } from "@/lib/i18n/native-worker-retirement";
import { confirmNativeProductionBrowserDocument, nativeProductionBrowserDocumentAllowed, prepareNativeProductionBrowser, subscribeOrdinaryNativePwaAllowed } from "@/lib/e2ee/native-production-browser";

/** This gate must wrap every admitted ordinary-DM crypto surface. The action
 * never mutates conversation/account approval, or bypasses a durable fence. */
export function NativeBrowserPreparation({children,reload=()=>window.location.reload()}:{children:ReactNode;reload?:()=>void}) {
  const {language,t}=useI18n();
  const copy=nativeBrowserPreparationCopy(language);
  const [allowed,setAllowed]=useState<boolean|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const working=useRef(false),alive=useRef(false);
  useEffect(()=>{
    alive.current=true;
    const invalidate=()=>{if(alive.current&&!nativeProductionBrowserDocumentAllowed())setAllowed(false);};
    const cleanup=subscribeOrdinaryNativePwaAllowed(invalidate);
    let worker:ServiceWorkerContainer|undefined;
    try{worker=navigator.serviceWorker;worker?.addEventListener("controllerchange",invalidate);}catch{/* remain blocked */}
    void confirmNativeProductionBrowserDocument().then(ok=>{if(alive.current)setAllowed(ok&&nativeProductionBrowserDocumentAllowed());});
    return()=>{alive.current=false;cleanup();worker?.removeEventListener("controllerchange",invalidate);};
  },[]);
  async function prepare(){
    if(working.current)return;
    working.current=true;setBusy(true);setFailed(false);
    const prepared=await prepareNativeProductionBrowser();
    if(!alive.current)return;
    if(prepared)reload();
    else{working.current=false;setBusy(false);setFailed(true);}
  }
  if(allowed&&nativeProductionBrowserDocumentAllowed())return children;
  return <NativeWorkspaceFrame backHref="/messages" backLabel={t("chat.backToList")}
    kicker={nativeDmAccountCopy(language).title} title={nativeDeviceCopy(language).thisBrowser} icon={MonitorCheck}>
    <section className={workspaceCard} aria-busy={busy || allowed === null}>
      {allowed === null ? <p role="status" className="flex items-center gap-2 text-sm">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin"/>{t("common.loading")}
      </p> : <>
        <p id="secure-browser-prepare-explanation" className="max-w-prose text-sm leading-relaxed">{copy.notice}</p>
        {failed && <p role="alert" className="text-sm text-destructive">{nativeWorkerRetirementCopy(language).failed}</p>}
        <Button type="button" aria-describedby="secure-browser-prepare-explanation" className="min-h-11 max-w-full whitespace-normal text-start" disabled={busy} onClick={()=>void prepare()}>{busy?t("common.loading"):copy.button}</Button>
      </>}
    </section>
  </NativeWorkspaceFrame>;
}
