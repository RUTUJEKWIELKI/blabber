import { lazy, Suspense, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeHistoryCopy } from "@/lib/i18n/native-history";
import { nativeHistoryArchiveEnabled } from "@/lib/e2ee/native-dm-config";
import type { NativeHistoryThread } from "@/lib/e2ee/native-history-archive";
const Panel = import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true" && import.meta.env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true" && import.meta.env.VITE_E2EE_NATIVE_MLS_HISTORY_ARCHIVE_PILOT === "true"
  ? lazy(()=>import("./native-history-archive-panel").then(m=>({default:m.NativeHistoryArchivePanel}))) : null;
export function NativeHistoryArchiveEntry({ownerId,loadCurrentThreads,initiallyOpen=false,anchorId}:{ownerId:string;loadCurrentThreads?:()=>Promise<NativeHistoryThread[]>;initiallyOpen?:boolean;anchorId?:string}) {
  const {language,t}=useI18n();const copy=nativeHistoryCopy(language);const [open,setOpen]=useState(initiallyOpen);
  if(!Panel||!nativeHistoryArchiveEnabled())return null;
  return <section id={anchorId} className="space-y-3"><Button type="button" variant="outline" className="min-h-11" onClick={()=>setOpen(!open)}>{open?t("common.close"):copy.title}</Button>{open&&<Suspense fallback={<p role="status">{t("common.loading")}</p>}><Panel ownerId={ownerId} loadCurrentThreads={loadCurrentThreads}/></Suspense>}</section>;
}
