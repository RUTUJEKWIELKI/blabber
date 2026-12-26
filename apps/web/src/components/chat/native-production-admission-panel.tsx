import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeProductionAdmissionCopy } from "@/lib/i18n/native-production-admission";
import { nativeDmCopy } from "@/lib/i18n/native-dm";
import { nativeDmOfflineCopy } from "@/lib/i18n/native-dm-offline";
import { nativeCutoverCopy } from "@/lib/i18n/native-cutover";
import { nativePolicyIntroCopy } from "@/lib/i18n/native-policy-intro";
import { readProductionAdmission, writeProductionConsent, ProductionAdmissionError, type ProductionAdmission } from "@/lib/e2ee/native-production-admission";
import { nativeThreadPath } from "@/lib/e2ee/continuation-path";
import { nativeDevicePath } from "@/lib/e2ee/native-dm-config";
import { requestStepUp } from "@/lib/step-up";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";

type Props = {ownerId: string; conversationId?: string};

/** Ordinary page exposes consent only. It never loads encryption keys or
 * claims that consent or an admission status encrypts ordinary messages. */
export function NativeProductionAdmissionPanel(props: Props) {
  const cache = useQueryClient();
  const viewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  return viewer === props.ownerId ? <Panel key={JSON.stringify([props.ownerId,props.conversationId])} {...props}/> : null;
}

function Panel({ownerId, conversationId}: Props) {
  const cache = useQueryClient();
  const {language,t} = useI18n();
  const copy = nativeProductionAdmissionCopy(language), cutover = nativeCutoverCopy(language);
  const [snapshot,setSnapshot] = useState<ProductionAdmission|null>(null);
  const [checked,setChecked] = useState(false);
  const [busy,setBusy] = useState(false);
  const [problem,setProblem] = useState<"unavailable"|"step_up_required"|null>(null);
  const [revision,setRevision] = useState(0);
  const [activated,setActivated] = useState(false);
  const [confirmWithdrawal,setConfirmWithdrawal] = useState(false);
  const operation = useRef<AbortController|null>(null);
  const alive = useRef(false);
  const current = () => alive.current && cachedViewer(cache) === ownerId;
  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);setProblem(null);
    void readProductionAdmission(ownerId,conversationId,controller.signal).then(result => {
      if(current() && !controller.signal.aborted) setSnapshot(result);
    }).catch(() => {
      if(current() && !controller.signal.aborted){ setSnapshot(null);setProblem("unavailable");}
    }).finally(() => { if(current() && !controller.signal.aborted){setBusy(false);operation.current=null;} });
    return () => {alive.current=false;controller.abort();operation.current?.abort();operation.current=null;};
  },[cache,ownerId,conversationId,revision]);

  // Waiting for the other person's opt-in is durable, not a simultaneous
  // presence requirement. Refresh metadata while this waiting panel is open,
  // and when returning to the foreground. Never auto-submit consent, step-up
  // or a previously failed operation; the ordinary page never touches keys.
  const waitingForPeer = activated && !!conversationId && snapshot?.eligible === true &&
    snapshot.ownApproved && !snapshot.peerApproved && snapshot.acceptingNew;
  useEffect(() => {
    if (!waitingForPeer || problem) return;
    let last = Date.now();
    const check = () => {
      if (!current() || operation.current || document.visibilityState !== "visible" ||
          navigator.onLine === false || Date.now()-last < 15_000) return;
      last = Date.now();
      setRevision(value => value + 1);
    };
    const timer = setInterval(check, 15_000);
    window.addEventListener("focus",check);
    window.addEventListener("online",check);
    document.addEventListener("visibilitychange",check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus",check);
      window.removeEventListener("online",check);
      document.removeEventListener("visibilitychange",check);
    };
  },[waitingForPeer,problem,ownerId,conversationId,cache]);

  async function submit(decision:"approve"|"withdraw") {
    if(!current() || operation.current || !snapshot || (decision==="approve" && (!checked || !snapshot.eligible || !snapshot.acceptingNew))) return;
    if(snapshot.mode==="active") return;
    const controller = new AbortController();operation.current=controller;
    setBusy(true);setProblem(null);
    // Account approval and room approval are distinct explicit actions. The
    // account consent is not a blanket room consent or a device approval.
    const scope = conversationId && (decision === "withdraw" ? snapshot.ownApproved : snapshot.accountApproved) ? conversationId : undefined;
    try {
      const updated = await writeProductionConsent(ownerId,scope,decision,controller.signal);
      if(current() && !controller.signal.aborted){
        setChecked(false);setConfirmWithdrawal(false);
        // An account-scoped response is not authority for the room whose
        // consenting users and eligibility may have changed during step-up.
        if (scope===undefined && conversationId) {setSnapshot(null);setRevision(r=>r+1);}
        else setSnapshot(updated);
      }
    } catch(error) {
      if(current() && !controller.signal.aborted){
        setProblem(error instanceof ProductionAdmissionError?error.code:"unavailable");
        setChecked(false);
        // Unknown/aborted transport may have committed; refresh, never
        // retry automatically or treat stale status as authorization.
        if(!(error instanceof ProductionAdmissionError && error.code==="step_up_required")) setSnapshot(null);
      }
    } finally {if(operation.current===controller)operation.current=null;if(current())setBusy(false);}
  }
  async function stepUp() {
    if(!current() || operation.current)return;
    const controller = new AbortController();operation.current=controller;setBusy(true);
    try {
      const success=await requestStepUp();
      if(current()&&!controller.signal.aborted){setProblem(success?null:"unavailable");setChecked(false);if(success)setRevision(r=>r+1);}
    } catch {if(current())setProblem("unavailable");}
    finally {if(operation.current===controller)operation.current=null;if(current())setBusy(false);}
  }
  // Keep the entry point when a live eligibility check denies admission. A
  // denial must not disappear or be confused with the global enrollment STOP.
  // Never identify which participant or exact privacy rule caused the denial.
  const ineligible = snapshot?.eligible === false;
  const ready = snapshot?.mode==="ready" || snapshot?.mode==="active";
  const waiting = snapshot?.accountApproved && conversationId && snapshot.ownApproved && !snapshot.peerApproved;
  const canApprove = !!snapshot?.eligible && snapshot.acceptingNew && snapshot.mode!=="active" &&
    (!snapshot.accountApproved || Boolean(conversationId && !snapshot.ownApproved));
  const canWithdraw = !!snapshot && snapshot.mode!=="active" &&
    (conversationId ? snapshot.ownApproved : snapshot.accountApproved);
  return <details className="min-w-0 shrink-0 border-b border-border bg-card px-3 py-1" open={activated} onToggle={event=>setActivated(event.currentTarget.open)}>
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-primary-text focus-visible:outline-2 focus-visible:outline-ring"><ShieldCheck className="size-4" aria-hidden="true"/><span className="min-w-0 flex-1">{copy.title}{ineligible&&<span role="status" className="block text-xs font-normal text-muted-foreground">{copy.ineligible}</span>}</span></summary>
    {activated&&<div className="space-y-3 pb-3 text-sm text-muted-foreground" aria-busy={busy}>
      <p>{copy.description}</p>
      <p>{nativePolicyIntroCopy(language).backupUnavailable}</p>
      <p>{copy.pilotLimits}</p>
      {snapshot?.eligible && !snapshot.acceptingNew&&!ready&&<p role="status">{copy.paused}</p>}
      {waiting&&<p role="status">{copy.waiting}</p>}
      {snapshot?.eligible && !ready && snapshot.acceptingNew && <p>{nativeDmOfflineCopy(language).delivery}</p>}
      {conversationId&&snapshot?.mode==="ready"&&<p role="status">{copy.ready}</p>}
      {snapshot?.mode==="active"&&<p role="status">{cutover.closed}</p>}
      {canApprove&&<label className="flex gap-2 items-start text-primary-text"><input type="checkbox" className="mt-1 size-4" checked={checked} disabled={busy} onChange={event=>setChecked(event.currentTarget.checked)}/>{snapshot?.accountApproved?copy.room:copy.account}</label>}
      {problem==="unavailable"&&<p role="alert">{t("common.tryAgain")}</p>}
      <div className="flex flex-wrap gap-2">
        {problem==="step_up_required"?<Button type="button" disabled={busy} onClick={()=>void stepUp()}>{t("stepUp.confirmIdentity")}</Button>:canApprove?<Button type="button" disabled={busy||!checked} onClick={()=>void submit("approve")}>{snapshot?.accountApproved?copy.room:copy.account}</Button>:null}
        {canWithdraw&&!confirmWithdrawal&&<Button type="button" variant="outline" disabled={busy} onClick={()=>setConfirmWithdrawal(true)}>{copy.withdraw}</Button>}
        {canWithdraw&&confirmWithdrawal&&<div className="w-full space-y-2 rounded-lg border border-border p-3">
          <p>{conversationId?copy.withdrawRoomWarning:(copy.withdrawAccountWarning+" "+copy.pendingWithdrawal)}</p>
          <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>void submit("withdraw")}>{copy.withdraw}</Button><Button type="button" variant="ghost" disabled={busy} onClick={()=>setConfirmWithdrawal(false)}>{t("common.cancel")}</Button></div>
        </div>}
        {waiting&&snapshot?.eligible&&snapshot.acceptingNew&&<a href={nativeDevicePath} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 font-medium text-primary-text">{nativeDmCopy(language).setup}</a>}
        {!conversationId&&snapshot?.eligible&&snapshot.mode==="ready"&&<a href={nativeDevicePath} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 font-medium text-primary-text">{copy.setup}</a>}
        {ready&&conversationId&&snapshot?.eligible&&<a href={nativeThreadPath(conversationId)} className="inline-flex min-h-11 items-center rounded-lg border border-border px-3 font-medium text-primary-text">{copy.setup}</a>}
        {(!ready || problem)&&<Button type="button" variant="ghost" disabled={busy} onClick={()=>{setChecked(false);setRevision(r=>r+1);}}>{t("common.tryAgain")}</Button>}
      </div>
    </div>}
  </details>;
}
