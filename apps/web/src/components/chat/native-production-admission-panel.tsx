import { useAdmissionWait } from "./use-admission-wait";
import { nativeAdmissionWait } from "@/lib/i18n/native-admission-wait";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, KeyRound, LockKeyholeOpen, ShieldCheck } from "lucide-react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeProductionAdmissionCopy } from "@/lib/i18n/native-production-admission";
import { groupReleaseCopy } from "@/lib/i18n/native-group-release";
import { productionFilePreferenceEnabled } from "@/lib/e2ee/native-production-group-admission";
import { nativeAccountKeyCopy } from "@/lib/i18n/native-account-key";
import { privateSetupCopy } from "@/lib/i18n/private-messaging-setup";
import { NativeOfflineNotice, useNativeOnline } from "./native-connection-status";
import { nativeConnectionCopy } from "@/lib/i18n/native-connection";
import { nativeDmAccountCopy } from "@/lib/i18n/native-dm-account";
import { nativeDmOfflineCopy } from "@/lib/i18n/native-dm-offline";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
import {
  approveProductionDmDefault, prepareProductionConversation, readProductionAdmission,
  writeProductionConsent, ProductionAdmissionError, type ProductionAdmission,
} from "@/lib/e2ee/native-production-admission";
import { nativeThreadPath } from "@/lib/e2ee/continuation-path";
import { nativeDevicePath } from "@/lib/e2ee/native-dm-config";
import { requestStepUp } from "@/lib/step-up";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";

const defaultChanged="incommon:dm-defaults-changed";
type Props = {ownerId: string; required?: boolean; registeredDevice?: boolean; portableKey?: boolean; conversationId?: string; onLegacyWriterChange?:(allowed:boolean)=>void};
const control = "inline-flex min-h-11 max-w-full items-center justify-center rounded-lg px-2.5 py-1 text-start text-sm font-medium leading-tight text-primary-text [overflow-wrap:anywhere] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
// Connectivity can change during an awaited server read.
const connected = () => navigator.onLine !== false;
function pending(s:ProductionAdmission) {return s.eligible && s.acceptingNew && s.mode==="opt-in";}

/** Ordinary Messages handles eligibility and explicitly granted defaults only.
 * All private keys and per-conversation MLS operations stay in the secure document. */
export function NativeProductionAdmissionPanel(props: Props) {
  const cache = useQueryClient();
  const viewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  return viewer === props.ownerId ? <Panel key={JSON.stringify([props.ownerId,props.conversationId])} {...props}/> : null;
}

function Panel({ownerId, conversationId, onLegacyWriterChange,required=false,registeredDevice=false,portableKey=false}: Props) {
  const cache = useQueryClient();
  const {language,t} = useI18n();
  const copy = nativeProductionAdmissionCopy(language), labels = nativeDmAccountCopy(language);
  const guide=privateSetupCopy(language);
  const filePreference = productionFilePreferenceEnabled() ? groupReleaseCopy(language) : null;
  const [snapshot,setSnapshot] = useState<ProductionAdmission|null>(null);
  const [busy,setBusy] = useState(false);
  const [problem,setProblem] = useState<ProductionAdmissionError["code"]|"manual_prepare"|null>(null);
  const retryAt = useAdmissionWait(problem === "unavailable" ? "dm" : null);
  const online = useNativeOnline();
  const [revision,setRevision] = useState({number:0, reconcileOnly:false});
  const refresh = (reconcileOnly = false) => setRevision(r => ({number:r.number+1,reconcileOnly}));
  const lostConnection = useRef(false);
  const lastReconcile = useRef<number | null>(null);
  const [expanded,setExpanded] = useState(false);
  const [confirmWithdrawal,setConfirmWithdrawal] = useState(false);
  const detailsId=useId(), disclosureId=useId();
  const operation = useRef<AbortController|null>(null);
  const alive = useRef(false);
  const current = () => alive.current && cachedViewer(cache) === ownerId;
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);setProblem(null);
    const valid=()=>current()&&!controller.signal.aborted;
    void (async()=>{
      try {
        if (!connected()) throw new Error("offline");
        const status=await readProductionAdmission(ownerId,conversationId,controller.signal);
        if(!valid())return;
        // An older per-account opt-in is NOT authority to prepare any room.
        // Prepare is idempotent, re-authorized server-side for this exact DM.
        // It never approves keys or converts the thread to encrypted messaging.
        const apply=conversationId && status.accountWideDm && status.accountApproved && pending(status) &&
          document.visibilityState==="visible" && connected();
        const next=apply && !revision.reconcileOnly ? await prepareProductionConversation(ownerId,conversationId!,controller.signal):status;
        if(!valid())return;
        // Room denials intentionally redact all enrollment state. Ask only for
        // this viewer’s account preference, never infer permission from denial.
        const account=!required && conversationId && onLegacyWriterChange && !next.eligible?
          await readProductionAdmission(ownerId,undefined,controller.signal):next;
        if(!valid())return;
        onLegacyWriterChange?.(!required && account.eligible && !account.accountWideDm && !next.accountWideDm && next.mode!=="active");
        setSnapshot(next);
        if (apply && revision.reconcileOnly && !next.ownApproved) setProblem("manual_prepare");
      } catch {
        if(valid()){onLegacyWriterChange?.(false);setSnapshot(null);setProblem("unavailable");}
      } finally {
        if(operation.current===controller)operation.current=null;
        if(valid())setBusy(false);
      }
    })();
    return () => {alive.current=false;controller.abort();operation.current?.abort();operation.current=null;};
  },[cache,ownerId,conversationId,revision,onLegacyWriterChange,required]);

  // Other tabs may enable the default while a legacy draft is open. The
  // signal carries no preference and grants nothing: stop composing until a
  // new owner-bound server read has resolved.
  useEffect(()=>{
    if(!conversationId)return;
    const invalidate=()=>{if(current()){onLegacyWriterChange?.(false);setSnapshot(null);refresh(true);}};
    const storage=(event:StorageEvent)=>{if(event.key===defaultChanged)invalidate();};
    const focus=()=>{if(!operation.current&&!problem && navigator.onLine!==false)invalidate();};
    window.addEventListener(defaultChanged,invalidate);window.addEventListener("storage",storage);
    window.addEventListener("focus",focus);
    return()=>{window.removeEventListener(defaultChanged,invalidate);window.removeEventListener("storage",storage);window.removeEventListener("focus",focus);};
  },[conversationId,ownerId,cache,onLegacyWriterChange,problem]);
  // Reconcile once, read-only, after an actual disconnect. A lost response
  // to a write says nothing about whether it succeeded. Never replay that
  // write from an online/visibility event, even when the new read is pending.
  useEffect(() => {
    if (!online) { lostConnection.current = true; return; }
    if (!lostConnection.current || busy) return;
    if (problem !== "unavailable") { lostConnection.current = false; return; }
    const reconcile = () => {
      if (!current() || operation.current || !lostConnection.current ||
          navigator.onLine === false || document.visibilityState !== "visible") return;
      lostConnection.current = false;
      const now = Date.now();
      if (lastReconcile.current !== null && now - lastReconcile.current < 10_000) return;
      lastReconcile.current = now;
      refresh(true);
    };
    reconcile();
    document.addEventListener("visibilitychange", reconcile);
    return () => document.removeEventListener("visibilitychange", reconcile);
  }, [online, busy, problem, cache, ownerId, conversationId]);
  const waitingForPeer=!!conversationId && !!snapshot && pending(snapshot) && (snapshot.accountWideDm || snapshot.ownApproved);
  useEffect(() => {
    if (!waitingForPeer || problem) return;
    let last = Date.now();
    const check = () => {
      if (!current() || operation.current || document.visibilityState !== "visible" ||
          navigator.onLine === false || Date.now()-last < 30_000) return;
      last = Date.now();refresh(true);
    };
    const timer = setInterval(check, 30_000);
    window.addEventListener("online",check);
    document.addEventListener("visibilitychange",check);
    return () => {
      clearInterval(timer);window.removeEventListener("online",check);
      document.removeEventListener("visibilitychange",check);
    };
  },[waitingForPeer,problem,ownerId,conversationId,cache]);

  const accepting=!!snapshot && snapshot.eligible && snapshot.acceptingNew && snapshot.mode!=="active";
  const canEnable=!conversationId && accepting && !snapshot?.accountWideDm;
  const canWithdraw=!!snapshot && snapshot.mode!=="active" && (conversationId?snapshot.ownApproved:snapshot.accountApproved);
  async function submit(action:"enable"|"withdraw") {
    if(!current() || navigator.onLine === false || operation.current || !snapshot || (action==="enable" ? !canEnable : !canWithdraw||!confirmWithdrawal))return;
    const controller=new AbortController();operation.current=controller;setBusy(true);setProblem(null);
    try {
      const updated=action==="enable"?await approveProductionDmDefault(ownerId,controller.signal):
        await writeProductionConsent(ownerId,conversationId,"withdraw",controller.signal);
      if(current()&&!controller.signal.aborted){
        setSnapshot(updated);setConfirmWithdrawal(false);
        if(!conversationId){
          void cache.invalidateQueries({queryKey:["private-setup-account",ownerId]});
          // Consent was explicit. Re-read authoritative admission in the same
          // Settings document, never infer authority from a button or event.
          void cache.invalidateQueries({queryKey:["native-production-document-admission",ownerId,undefined],exact:true});
          window.dispatchEvent(new Event(defaultChanged));
          try{localStorage.setItem(defaultChanged,crypto.randomUUID());}catch{/* metadata invalidation only */}
        } else if(!updated.eligible || updated.accountWideDm)onLegacyWriterChange?.(false);
      }
    } catch(error) {
      if(current()&&!controller.signal.aborted){
        const reason=error instanceof ProductionAdmissionError?error.code:"unavailable";setProblem(reason);
        if(reason==="unavailable"){onLegacyWriterChange?.(false);setSnapshot(null);}
        setConfirmWithdrawal(false);
      }
    } finally {if(operation.current===controller)operation.current=null;if(current())setBusy(false);}
  }
  async function stepUp() {
    if(!current() || navigator.onLine === false || operation.current)return;
    const controller=new AbortController();operation.current=controller;setBusy(true);
    try {
      const success=await requestStepUp();
      if(current()&&!controller.signal.aborted){setProblem(success?null:"unavailable");if(success)refresh();}
    } catch {if(current())setProblem("unavailable");}
    finally {if(operation.current===controller)operation.current=null;if(current())setBusy(false);}
  }

  const active=snapshot?.mode==="active", ready=snapshot?.mode==="ready", denied=snapshot?.eligible===false;
  const paused=snapshot?.eligible && !snapshot.acceptingNew && !ready && !active;
  const deviceAllowed=snapshot?.eligible && (active || (snapshot.accountApproved && (ready||snapshot.acceptingNew)));
  const actionable=snapshot?.eligible && !problem;
  const status=problem==="unavailable"?t("common.tryAgain"):denied?copy.ineligible:paused?copy.paused:
    active?nativeCutoverCopy(language).closed:waitingForPeer?copy.waiting:null;
  const settingsLink=<a href={nativeDevicePath} className={control}>{labels.setup}</a>;
  const primary=problem==="step_up_required"?<Button type="button" className="min-h-11" disabled={busy || !online} onClick={()=>void stepUp()}>{t("stepUp.confirmIdentity")}</Button>:
    problem==="manual_prepare" ? <Button type="button" className="min-h-11" variant="outline" disabled={busy || !online} onClick={()=>refresh()}>{copy.setup}</Button>:
    problem==="unavailable" || problem==="pending_legacy_writes" || denied ? <Button type="button" variant="ghost" className="min-h-11" disabled={busy || !online || !!retryAt} onClick={()=>refresh(true)}>{t("common.tryAgain")}</Button>:
    !actionable?null:conversationId?
      ready||active?<a href={nativeThreadPath(conversationId)} className={control}>{copy.setup}</a>:
      accepting&&!snapshot?.accountWideDm&&!snapshot?.ownApproved?settingsLink:
      waitingForPeer&&deviceAllowed?<a href={nativeDevicePath} className={control}>{labels.manage}</a>:null:
    canEnable?<Button type="button" aria-describedby={disclosureId} className="min-h-11 max-w-full whitespace-normal" disabled={busy || !online} onClick={()=>void submit("enable")}>{labels.enable}</Button>:
    deviceAllowed?<a href={nativeDevicePath} className={control}>{required&&!registeredDevice?labels.setup:required?guide.check:labels.manage}</a>:null;
  // The server reports whether this account has *a* registered device.
  // It cannot prove this browser owns a key, or that a chat is active.
  const keyCopy = nativeAccountKeyCopy(language);
  const setupSteps=portableKey?[guide.account,keyCopy.purpose,keyCopy.contactTrust]:[guide.account,guide.browser,guide.compare];
  const scopeText=portableKey?guide.blocked:required?nativePolicyIntroCopy(language).scope+" "+nativePolicyIntroCopy(language).backupUnavailable:labels.scope;
  const accountSetup=required&&!conversationId;
  const Icon=conversationId?(active?ShieldCheck:LockKeyholeOpen):KeyRound;
  return <section data-private-setup={accountSetup?"settings":undefined} aria-label={accountSetup?guide.title:labels.title} className={conversationId?"min-w-0 shrink-0 border-b border-border bg-card px-3":"min-w-0 rounded-2xl border border-border bg-card p-4 shadow-(--shadow-card) sm:p-5"} aria-busy={busy}>
    {accountSetup&&<header className="mb-3 space-y-2 border-b border-border pb-3">
      <h2 id="settings-account-e2ee" tabIndex={-1} className="flex items-center gap-2 text-lg font-semibold"><KeyRound className="size-5 shrink-0 text-primary-text" aria-hidden="true"/>{guide.title}</h2>
      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{guide.why}</p>
      <ol className="space-y-2 pt-1 text-sm">
        {setupSteps.map((step,i)=><li key={i} aria-current={snapshot?.eligible && i===(snapshot.accountApproved && snapshot.accountWideDm?1:0)?"step":undefined} className="flex items-baseline gap-2 aria-[current=step]:font-semibold">
          <b aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs text-primary-text">{new Intl.NumberFormat(language).format(i+1)}</b>{step}
        </li>)}
      </ol>
    </header>}
    <div className={conversationId?"grid min-h-12 grid-cols-[1rem_minmax(0,1fr)_minmax(0,auto)_2.75rem] items-center gap-x-1 sm:gap-x-2 [&>a]:max-w-[8rem] sm:[&>a]:max-w-none":"flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1"}>
      {!accountSetup&&<Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground"/>}
      <div className="min-w-0 flex-1 py-1 text-sm leading-tight [overflow-wrap:anywhere]">
        {conversationId?<span className="font-medium">{active || !snapshot ? labels.title : labels.plain}</span>:!accountSetup?<h3 id="settings-account-e2ee" tabIndex={-1} className="font-semibold">{labels.title}</h3>:null}
        {required&&conversationId&&snapshot&&!active&&<p role="status" className="mt-1 text-sm font-medium">{guide.blocked}</p>}
        {status&&problem!=="unavailable"&&<p role="status" className="mt-1 text-xs text-muted-foreground">{status}</p>}
      </div>
      {!conversationId&&canEnable&&<p id={disclosureId} className="w-full pb-1 text-sm leading-relaxed text-muted-foreground">{scopeText}{filePreference&&<> <a href="/settings?section=account#settings-account-encrypted-files" className="text-primary-text underline">{filePreference.files}</a></>}</p>}
      {primary}
      <button type="button" aria-expanded={expanded} aria-controls={detailsId} aria-label={labels.details} title={labels.details}
        onClick={()=>{setExpanded(!expanded);setConfirmWithdrawal(false);}}
        className="col-start-4 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
        <ChevronDown aria-hidden="true" className={"size-4"+(expanded?" rotate-180":"")}/>
      </button>
    </div>
    {!online && <NativeOfflineNotice/>}
    {problem==="pending_legacy_writes"&&<p role="alert" className="pb-2 text-sm text-muted-foreground">{labels.pendingWrites}</p>}
    {online && problem==="unavailable"&&<p role="alert" className="pb-2 text-sm text-muted-foreground">{retryAt ? nativeAdmissionWait(language,retryAt) : nativeConnectionCopy(language,"unavailable")}</p>}
    <div id={detailsId} hidden={!expanded} className="space-y-2 border-t border-border py-3 text-sm text-muted-foreground">
      <p>{portableKey ? guide.blocked : filePreference?labels.scope:copy.description}</p>{filePreference&&<a className="inline-flex min-h-11 items-center text-primary-text underline" href="/settings?section=account#settings-account-encrypted-files">{filePreference.allowFiles}</a>}<p>{nativePolicyIntroCopy(language).backupUnavailable}</p><p>{copy.pilotLimits}</p>
      {!portableKey && <p>{nativeDmOfflineCopy(language).delivery}</p>}
      {canWithdraw&&!confirmWithdrawal&&<Button type="button" variant="outline" className="min-h-11" disabled={busy || !online || !!problem} onClick={()=>setConfirmWithdrawal(true)}>{copy.withdraw}</Button>}
      {canWithdraw&&confirmWithdrawal&&<div className="space-y-2">
        <p>{conversationId?copy.withdrawRoomWarning:(copy.withdrawAccountWarning+" "+copy.pendingWithdrawal)}</p>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={busy || !online} onClick={()=>void submit("withdraw")}>{copy.withdraw}</Button><Button type="button" variant="ghost" className="min-h-11" disabled={busy || !online} onClick={()=>setConfirmWithdrawal(false)}>{t("common.cancel")}</Button></div>
      </div>}
    </div>
  </section>;
}
