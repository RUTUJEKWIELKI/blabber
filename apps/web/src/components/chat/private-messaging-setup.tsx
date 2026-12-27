import { useAdmissionWait } from "./use-admission-wait";
import { nativeAdmissionWait } from "@/lib/i18n/native-admission-wait";
import { Button } from "@blabber/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { LockKeyhole, ArrowRight } from "lucide-react";
import { useId, useSyncExternalStore, type ReactNode } from "react";
import { nativeDevicePath, nativeProductionDmEnabled } from "@/lib/e2ee/native-dm-config";
import { readProductionAdmission } from "@/lib/e2ee/native-production-admission";
import { useI18n } from "@/lib/i18n";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeAccountKeyCopy } from "@/lib/i18n/native-account-key";
import { privateSetupCopy } from "@/lib/i18n/private-messaging-setup";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpcClient } from "@/utils/trpc";
import { NativeProductionAdmissionPanel } from "./native-production-admission-panel";

type Placement = "home" | "inbox" | "onboarding" | "settings";
type Props = {ownerId:string; placement:Placement; optional?:ReactNode; onOpenSettings?:()=>void; onOpenDevice?:()=>void; disabled?:boolean};
const linkClass="inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-center text-sm font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export const setupAccountKey=(ownerId:string)=>["private-setup-account",ownerId] as const;

/** A read-only reminder. The community onboarding's Skip/Done is never
 * interpreted as messaging consent or device enrollment. A different browser
 * may have registered the account's device; only the secure document can check
 * possession of local keys. No device, key or per-chat trust is opened here. */
export function PrivateMessagingSetup(props:Props){
  const cache=useQueryClient();
  const viewer=useSyncExternalStore(subscribeViewer,()=>cachedViewer(cache));
  return viewer===props.ownerId && nativeProductionDmEnabled() ? <Setup key={props.ownerId} {...props}/> : null;
}

function Setup({ownerId,placement,optional,onOpenSettings,onOpenDevice,disabled}:Props) {
  const {language,t}=useI18n(), heading=useId(), labels=privateSetupCopy(language), account=nativeDmAccountCopy(language);
  const policy=useQuery({
    queryKey:["private-setup-policy",ownerId],
    queryFn:async({signal})=>{
      const state=await trpcClient.chat.nativeEncryptionPolicyStatus.query(undefined,{signal});
      if(state.setupOwnerId!==ownerId || typeof state.privateMessagingRequired!=="boolean" ||
          typeof state.registeredPrivateDevice!=="boolean") throw new Error("PRIVATE_SETUP_POLICY_UNCONFIRMED");
      const portableKey=state.accountRecoveryRequired === true;
      if (portableKey && typeof state.accountRecoveryConfigured !== "boolean") throw Error("PRIVATE_SETUP_POLICY_UNCONFIRMED");
      return {required:state.privateMessagingRequired, registeredDevice:state.registeredPrivateDevice,
        portableKey, needsAccountKey:portableKey && !state.accountRecoveryConfigured};
    },
    staleTime:15_000,gcTime:60_000,retry:false,refetchOnWindowFocus:true,
  });
  const required=policy.isSuccess && policy.data.required;
  const consent=useQuery({
    queryKey:setupAccountKey(ownerId),
    queryFn:({signal})=>readProductionAdmission(ownerId,undefined,signal),
    enabled:required&&placement!=="settings", staleTime:15_000,gcTime:60_000,retry:false,refetchOnWindowFocus:true,
  });
  const retryAt = useAdmissionWait(!policy.isError && consent.error);
  // Missing policy is never interpreted as optional, and cannot authorize a
  // composer. An unrelated Home screen doesn't need a background error banner.
  if(policy.isError || (required&&placement!=="settings"&&consent.isError)){
    if(placement==="home")return null;
    return <section className="my-3 rounded-xl border border-border p-3" role="alert">
      <h2 className="text-sm font-semibold">{account.title}</h2><p className="text-sm text-muted-foreground">{retryAt ? nativeAdmissionWait(language,retryAt) : t("chat.loadError")}</p>
      <Button type="button" className="min-h-11" variant="outline" disabled={!!retryAt} onClick={()=>void (policy.isError?policy.refetch():consent.refetch())}>{t("common.tryAgain")}</Button>
    </section>;
  }
  if(placement!=="home" && ((policy.isPending && policy.fetchStatus==="paused")||(required && placement!=="settings" && consent.isPending && consent.fetchStatus==="paused"))){
    return <p role="status" className="p-3 text-sm text-muted-foreground">{t("offline.heading")}</p>;
  }
  if(!policy.isSuccess || (required && placement!=="settings" && !consent.isSuccess)){
    return placement==="settings"?<p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>:null;
  }
  if(!required)return optional??null;
  if(placement==="settings")return <NativeProductionAdmissionPanel ownerId={ownerId} required registeredDevice={policy.data.registeredDevice && !policy.data.needsAccountKey} portableKey={policy.data.portableKey}/>;
  const permission=consent.data;
  const opted=!!permission?.eligible && permission.accountApproved && permission.accountWideDm;
  const canVisitDevice=opted && (permission.acceptingNew || permission.mode==="ready" || permission.mode==="active");
  const hasDevice=opted && policy.data.registeredDevice && !policy.data.needsAccountKey;
  // An account-wide registered device may belong to a different browser.
  // Retain a quiet way to check this one, without claiming readiness.
  if(hasDevice && canVisitDevice)return <aside data-private-setup={placement} className="mb-3 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-border bg-card px-3 text-sm">
    <strong className="inline-flex items-center gap-2 py-2"><LockKeyhole className="size-4 text-primary-text" aria-hidden="true"/>{account.title}</strong>
    {onOpenDevice?<Button type="button" className="min-h-11 whitespace-normal" disabled={disabled} onClick={onOpenDevice}>{labels.check}</Button>:
      <a className="inline-flex min-h-11 items-center gap-1 font-medium text-primary-text underline underline-offset-2" href={nativeDevicePath}>{labels.check}<ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true"/></a>}
  </aside>;
  return <section data-private-setup={placement} aria-labelledby={heading} className="my-3 grid min-w-0 items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-(--shadow-card) sm:grid-cols-[minmax(0,1fr)_auto] sm:p-5">
    <header className="min-w-0 space-y-1">
      <h2 id={heading} className="flex items-center gap-2 text-base font-semibold leading-tight"><LockKeyhole className="size-5 shrink-0 text-primary-text" aria-hidden="true"/>{labels.title}</h2>
      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{labels.why}</p>
      {policy.data.needsAccountKey && policy.data.registeredDevice && <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{nativeAccountKeyCopy(language).originalBrowser}</p>}
    </header>
    {canVisitDevice&&onOpenDevice?<Button type="button" className="min-h-11 max-w-full whitespace-normal" disabled={disabled} onClick={onOpenDevice}>{account.setup}</Button>:
      canVisitDevice?<a href={nativeDevicePath} className={linkClass}>{account.setup}<ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true"/></a>:
      onOpenSettings?<Button type="button" className="min-h-11 max-w-full whitespace-normal" disabled={disabled} onClick={onOpenSettings}>{account.setup}</Button>:
      <Link to="/settings" search={{section:"account"}} hash="settings-account-e2ee" className={linkClass}>{account.setup}<ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true"/></Link>}
  </section>;
}
