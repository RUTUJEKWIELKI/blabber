import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Shield, KeyRound, Archive } from "lucide-react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
import { nativeRequiredCopy } from "@/lib/i18n/native-required";
import { nativeRequiredLegacyCopy } from "@/lib/i18n/native-required-legacy";
import { nativeHistoryCopy } from "@/lib/i18n/native-history";
import { nativeDevicePath, nativeGroupEnabled, nativeHistoryArchiveEnabled } from "@/lib/e2ee/native-dm-config";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpcClient } from "@/utils/trpc";

const POLICY_INTRO_VERSION = "private-human-v1";
export const nativePolicyIntroStorageKey=(ownerId:string)=>"incommon:native-policy-intro:"+JSON.stringify([ownerId,POLICY_INTRO_VERSION]);
export const nativeHistoryDevicePath=nativeDevicePath+"#native-history-archive";
function seen(ownerId:string){
  try{return localStorage.getItem(nativePolicyIntroStorageKey(ownerId))==="seen";}catch{return false;}
}

/** This is an informational, local-per-browser account acknowledgement, not
 * an encryption consent, device proof or server migration trigger. No key is
 * created, requested or sent merely by mounting the introduction. */
export function NativePolicyIntro({ownerId}:{ownerId:string}){
  return <PolicyIntro key={ownerId} ownerId={ownerId}/>;
}
function PolicyIntro({ownerId}:{ownerId:string}){
  const {language,t}=useI18n(), copy=nativePolicyIntroCopy(language);
  const required=nativeRequiredCopy(language), old=nativeRequiredLegacyCopy(language);
  const titleId=useId(), cache=useQueryClient();
  const viewer=useSyncExternalStore(subscribeViewer,()=>cachedViewer(cache));
  const owner=viewer===ownerId;
  const [dismissed,setDismissed]=useState(()=>seen(ownerId));
  const enabled=import.meta.env.VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT==="true"&&nativeGroupEnabled();
  useEffect(()=>{
    const onStorage=(event:StorageEvent)=>{if(event.key===nativePolicyIntroStorageKey(ownerId)&&event.newValue==="seen")setDismissed(true);};
    window.addEventListener("storage",onStorage);
    return()=>window.removeEventListener("storage",onStorage);
  },[ownerId]);
  const policy=useQuery({
    queryKey:["native-encryption-policy-intro",ownerId],
    queryFn:async({signal})=>trpcClient.chat.nativeEncryptionPolicyStatus.query(undefined,{signal}),
    enabled:enabled&&owner&&!dismissed,
    retry:false,staleTime:30_000,gcTime:60_000,refetchInterval:60_000,
    refetchIntervalInBackground:false,refetchOnWindowFocus:true,
  });
  const state=policy.isSuccess&&typeof policy.data?.birthRequired==="boolean"?policy.data.existing:null;
  if(!enabled||!owner||dismissed||(state!=="frozen"&&state!=="complete"))return null;
  const backup=nativeHistoryArchiveEnabled();
  function acknowledge(){
    if(cachedViewer(cache)!==ownerId)return;
    try{localStorage.setItem(nativePolicyIntroStorageKey(ownerId),"seen");}catch{/* Next browser visit can offer it again. */}
    setDismissed(true);
  }
  return <section aria-labelledby={titleId} className="mx-3 my-3 space-y-3 rounded-xl border border-primary/30 bg-card p-4 shadow-(--shadow-card) sm:p-5">
    <div className="flex items-start gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-primary/10 text-primary-text"><Shield className="size-5" aria-hidden="true"/></span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-medium text-muted-foreground">{state==="frozen"?old.frozen:required.required}</p>
        <h2 id={titleId} className="text-lg font-semibold leading-tight">{copy.title}</h2>
        <p className="text-sm leading-relaxed text-muted-foreground">{copy.scope}</p>
      </div>
    </div>
    <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
      <div className="flex items-start gap-2"><KeyRound className="mt-0.5 size-4 shrink-0 text-primary-text" aria-hidden="true"/><p className="text-sm leading-relaxed">{required.onboarding}</p></div>
      <div className="flex items-start gap-2"><Archive className="mt-0.5 size-4 shrink-0 text-primary-text" aria-hidden="true"/><div className="min-w-0 space-y-2 text-sm leading-relaxed"><p>{backup?copy.backupSteps:copy.backupUnavailable}</p>{backup&&<p className="text-muted-foreground">{required.archiveBoundary}</p>}</div></div>
    </div>
    <div className="flex flex-wrap gap-2">
      <a href={nativeDevicePath} onClick={acknowledge} className="inline-flex min-h-11 max-w-full items-center rounded-control bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{required.setup}</a>
      {backup&&<a href={nativeHistoryDevicePath} onClick={acknowledge} className="inline-flex min-h-11 max-w-full items-center rounded-control border border-border px-3 py-2 text-sm font-semibold text-primary-text focus-visible:outline-2 focus-visible:outline-ring">{nativeHistoryCopy(language).title}</a>}
      <Button type="button" variant="ghost" className="min-h-11" onClick={acknowledge}>{t("common.close")}</Button>
    </div>
  </section>;
}
