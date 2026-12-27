import { useEffect, useRef, useState, type ReactNode } from "react";
import { MonitorCheck, LoaderCircle } from "lucide-react";
import { NativeWorkspaceFrame, workspaceCard } from "./native-workspace-frame";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeConnectionCopy } from "@/lib/i18n/native-connection";
import { useNativeOnline, useSlowNativeRead } from "./native-connection-status";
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
  const [checkFailed, setCheckFailed] = useState(false);
  const [reloadNeeded, setReloadNeeded] = useState(false);
  const preparationTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [check, setCheck] = useState(0);
  const online = useNativeOnline();
  const slow = useSlowNativeRead(allowed === null && !checkFailed ? String(check) : null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const working=useRef(false),alive=useRef(false);
  useEffect(()=>{
    alive.current = true;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const invalidate = () => {
      if (!nativeProductionBrowserDocumentAllowed() && alive.current) setAllowed(false);
    };
    const cleanup = subscribeOrdinaryNativePwaAllowed(invalidate);
    let worker: ServiceWorkerContainer | undefined;
    try { worker = navigator.serviceWorker; worker?.addEventListener("controllerchange", invalidate); }
    catch { /* The checks below fail closed. */ }
    const failCheck = () => {
      if (!active) return;
      active = false;
      setAllowed(null);
      setCheckFailed(true);
    };
    // Browser worker lookups can hang before the crypto UI has mounted.
    // Time out only the read; never replay preparation, registration or keys.
    timer = setTimeout(failCheck, 15_000);
    void confirmNativeProductionBrowserDocument().then(ok => {
      if (!active) return;
      clearTimeout(timer);
      setAllowed(ok && nativeProductionBrowserDocumentAllowed());
      setCheckFailed(false);
    }, () => { clearTimeout(timer); failCheck(); });
    return () => {
      active = false; alive.current = false; clearTimeout(timer); cleanup();
      if(preparationTimeout.current !== null) clearTimeout(preparationTimeout.current);
      worker?.removeEventListener("controllerchange", invalidate);
    };
  },[check]);
  async function prepare(){
    if(working.current || !online)return;
    working.current=true;setBusy(true);setFailed(false);
    // A worker/lock operation may hang or finish after a connection loss.
    // Once its outcome is uncertain, offer only a fresh page check. Never
    // dispatch a second preparation or allow a late completion to navigate.
    let expired = false;
    preparationTimeout.current = setTimeout(() => {
      expired = true;
      if (alive.current) { setReloadNeeded(true); setBusy(false); }
    }, 20_000);
    const prepared=await prepareNativeProductionBrowser().catch(() => false);
    clearTimeout(preparationTimeout.current);
    preparationTimeout.current = null;
    if (expired) return;
    if(!alive.current)return;
    if(prepared) {
      if (navigator.onLine !== false) reload();
      else { setReloadNeeded(true); setBusy(false); }
    }
    else{working.current=false;setBusy(false);setFailed(true);}
  }
  if(allowed&&nativeProductionBrowserDocumentAllowed())return children;
  return <NativeWorkspaceFrame backHref="/messages" backLabel={t("chat.backToList")}
    kicker={nativeDmAccountCopy(language).title} title={nativeDeviceCopy(language).thisBrowser} icon={MonitorCheck}>
    <section className={workspaceCard} aria-busy={busy || (allowed === null && !checkFailed)}>
      {reloadNeeded ? <>
        <p role="status" className="text-sm leading-relaxed">{nativeConnectionCopy(language,"checkPreparation")}</p>
        <Button type="button" className="min-h-11" variant="outline" disabled={!online} onClick={reload}>{nativeConnectionCopy(language,"reload")}</Button>
      </> : checkFailed ? <>
        <p role="alert" className="text-sm leading-relaxed">{nativeConnectionCopy(language, "unavailable")}</p>
        <Button type="button" className="min-h-11" variant="outline" disabled={!online} onClick={() => {setCheckFailed(false);setCheck(value => value + 1);}}>{t("common.tryAgain")}</Button>
      </> : allowed === null ? <p role="status" className="flex items-center gap-2 text-sm">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin"/>{slow ? nativeConnectionCopy(language, "slow") : t("common.loading")}
      </p> : <>
        <p id="secure-browser-prepare-explanation" className="max-w-prose text-sm leading-relaxed">{copy.notice}</p>
        {failed && <p role="alert" className="text-sm text-destructive">{nativeWorkerRetirementCopy(language).failed}</p>}
        <Button type="button" aria-describedby="secure-browser-prepare-explanation" className="min-h-11 max-w-full whitespace-normal text-start" disabled={busy || !online} onClick={()=>void prepare()}>{busy?t("common.loading"):copy.button}</Button>
      </>}
    </section>
  </NativeWorkspaceFrame>;
}
