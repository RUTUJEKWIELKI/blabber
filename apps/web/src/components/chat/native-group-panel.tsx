import { useEffect, useRef, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeGroupCopy } from "@/lib/i18n/native-group";
import { nativeDmCopy, nativeDmRestartCopy } from "@/lib/i18n/native-dm";
import { nativeDeviceCopy } from "@/lib/i18n/native-device";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { nativeDevicePath, nativeGroupMediaEnabled } from "@/lib/e2ee/native-dm-config";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { nativeAttachmentObjectUrl } from "@/lib/e2ee/native-attachments";
import { NATIVE_DM_MEDIA_MAX_BYTES } from "@/lib/e2ee/native-dm-media";
import { sameGeneration } from "@/lib/e2ee/native-dm-generation";
import { MAX_NATIVE_GROUP_DEVICES } from "@/lib/e2ee/native-group-generation";
import { NativeHistoryArchiveEntry } from "./native-history-archive-entry";
import { nativeGroup, type NativeGroupAction, type NativeGroupSnapshot } from "@/lib/e2ee/native-group";

const fingerprintPattern = /^[A-Za-z0-9_-]{43}$/;
export function NativeGroupPanel({ ownerId, conversationId }: { ownerId: string; conversationId: string }) {
  const { language, t } = useI18n();
  const group = nativeGroupCopy(language), dm = nativeDmCopy(language), restart = nativeDmRestartCopy(language), device = nativeDeviceCopy(language), inbox = secureInboxCopy(language);
  const mediaEnabled=nativeGroupMediaEnabled(),mediaCopy=secureRecoveryCopy(language);
  const fileInput=useRef<HTMLInputElement>(null),operationAbort=useRef<AbortController|null>(null);
  const leases=useRef(new Set<{revoke:()=>void}>());
  const [snapshot, setSnapshot] = useState<NativeGroupSnapshot | null>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [fingerprints, setFingerprints] = useState<Record<string, string>>({});
  const [restartOpen, setRestartOpen] = useState(false), [text, setText] = useState("");
  const alive = useRef(true), working = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false;operationAbort.current?.abort();for(const lease of leases.current)lease.revoke();leases.current.clear(); }; }, [ownerId,conversationId]);
  async function run(action: NativeGroupAction) {
    if (working.current) return;
    working.current = true;const controller=new AbortController();operationAbort.current=controller;setBusy(true); setFailed(false);
    if (action.kind === "request") setText("");
    setSnapshot(previous => previous ? { ...previous, canSend: false, messages: [] } : previous);
    try {
      const result=await nativeGroup(ownerId,conversationId,action.kind==="sendAttachment"||action.kind==="downloadAttachment"?{...action,signal:controller.signal}:action);
      if(!alive.current||controller.signal.aborted)return;
      const {download,...next}=result;
      if(download){const lease=nativeAttachmentObjectUrl(download.blob);leases.current.add(lease);const anchor=document.createElement("a");anchor.href=lease.url;anchor.download=download.name;anchor.rel="noopener noreferrer";document.body.appendChild(anchor);anchor.click();anchor.remove();setTimeout(()=>{lease.revoke();leases.current.delete(lease);},1000);}
      setSnapshot(next);
      const changed = !sameGeneration(snapshot?.status.restartFrom ?? null, next.status.restartFrom ?? null);
      if (next.recoveredPending || action.kind === "send" || changed) setText("");
      if (changed || action.kind === "request") { setSelected([]); setRestartOpen(false); }
      if (changed || action.kind === "request" || action.kind === "consent") setFingerprints({});
    } catch (error) {
      if (alive.current&&!controller.signal.aborted) {
        setFailed(true);
        if (error instanceof Error && /GENERATION_(?:TRANSITION_QUARANTINED|LEDGER_MISSING|LEDGER_INVALID)/.test(error.message)) {
          setSnapshot(previous => previous ? { ...previous, canSend: false, messages: [], transitionPending: false, transitionBlocked: true, restartAllowed: false } : previous);
          setRestartOpen(false); setText(""); setFingerprints({});
        }
      }
    } finally { working.current=false;if(operationAbort.current===controller)operationAbort.current=null;if(alive.current&&!controller.signal.aborted)setBusy(false); }
  }
  const status = snapshot?.status;
  const head = status?.restartFrom ?? null;
  const self = snapshot?.self.deviceId;
  const request = status?.state === "unrequested" || restartOpen;
  const needsConsent = status?.state === "pending" && self !== undefined && !status.consentedDeviceIds.includes(self);
  const pending = snapshot?.transitionPending === true;
  const blocked = snapshot?.transitionBlocked === true;
  const eligible = status?.eligibleMembers ?? [];
  const allCandidates = eligible.flatMap(member => member.devices);
  const selectedIds = allCandidates.filter(record => record.deviceId === self || selected.includes(record.deviceId)).map(record => record.deviceId).sort();
  const selectedForApproval = request ? selectedIds : status?.roster.map(record => record.deviceId).sort() ?? [];
  const otherIds = selectedForApproval.filter(id => id !== self);
  const validateFingerprints = otherIds.length > 0 && otherIds.every(id => fingerprintPattern.test(fingerprints[id]?.trim() ?? ""));
  const completeMembers = eligible.length >= 2 && eligible.every(member => { const count=member.devices.filter(record=>selectedIds.includes(record.deviceId)).length;return count>=1&&count<=2; });
  const validRequest = Boolean(self && selectedIds.includes(self) && completeMembers && selectedIds.length >= 2 && selectedIds.length <= MAX_NATIVE_GROUP_DEVICES && validateFingerprints && snapshot?.restartAllowed);
  const validConsent = Boolean(self && selectedForApproval.includes(self) && validateFingerprints && selectedForApproval.length >= 2 && !blocked);
  const showRestart = snapshot?.restartAllowed && head !== null && !request && !pending && !blocked;
  function toggle(id: string) {
    setSelected(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id]);
    setFingerprints(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== id)));
  }
  function approve() {
    if (busy || (request ? !validRequest : !validConsent)) return;
    const proof = Object.fromEntries(otherIds.map(id => [id, fingerprints[id]!.trim()]));
    void run(request ? { kind: "request", selectedDeviceIds: selectedIds, fingerprints: proof, expectedHead: head } : { kind: "consent", fingerprints: proof, expectedHead: head });
  }
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4" aria-busy={busy}>
    <div className="flex flex-wrap gap-2">
      {!snapshot && <Button type="button" className="min-h-11" disabled={busy} onClick={() => void run({ kind: "enroll" })}>{dm.setup}</Button>}
      <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => void run({ kind: "refresh" })}>{dm.refresh}</Button>
      <a href={nativeDevicePath} className="inline-flex min-h-11 items-center rounded-md px-2 text-sm text-primary-text underline underline-offset-2">{device.title}</a>
    </div>
    {busy && <p role="status" className="text-sm text-muted-foreground">{inbox.checking}</p>}
    {(failed || snapshot?.locallyBlocked) && <p role="alert" className="rounded-lg border border-border p-3 text-sm text-destructive">{dm.blocked}</p>}
    {snapshot && <>
      <div className="space-y-1"><label htmlFor="native-group-self-fingerprint" className="text-sm font-semibold">{dm.fingerprint}</label><input id="native-group-self-fingerprint" readOnly value={snapshot.fingerprint} className="min-h-11 w-full rounded-lg border border-border bg-muted px-2 font-mono text-sm"/></div>
      {pending && <p role="status" className="text-sm text-muted-foreground">{restart.restartPending}</p>}
      {head && !snapshot.restartAllowed && !blocked && head.generation >= 8 && <p className="text-sm text-muted-foreground">{restart.restartLimit}</p>}
      {showRestart && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => { setRestartOpen(true); setSelected([]); setFingerprints({}); }}>{restart.restart}</Button>}
      {(request || needsConsent) && !pending && !blocked && (!request || snapshot.restartAllowed) && <section className="space-y-4">
        {request && head && <p className="rounded-lg border border-border p-3 text-sm">{restart.restartBoundary}</p>}
        <p className="text-sm text-muted-foreground">{request ? group.select : group.verify}</p>
        {request && eligible.map((member, index) => <fieldset key={member.ownerId} className="min-w-0 space-y-2 rounded-lg border border-border p-3" disabled={busy}>
          <legend className="max-w-full px-1 text-sm font-medium">{group.member} {index + 1}</legend>
          <code className="block break-all text-xs text-muted-foreground">{member.ownerId}</code>
          {member.devices.length === 0 && <p className="text-sm text-muted-foreground">{device.empty}</p>}
          {member.devices.map(record => <label key={record.deviceId} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={selectedIds.includes(record.deviceId)} disabled={record.deviceId === self || busy || (!selectedIds.includes(record.deviceId) && (selectedIds.length >= MAX_NATIVE_GROUP_DEVICES || member.devices.filter(candidate=>selectedIds.includes(candidate.deviceId)).length >= 2))} onChange={() => toggle(record.deviceId)}/><code className="break-all">{record.deviceId}</code>{record.deviceId === self && <span className="text-xs text-muted-foreground">{device.thisBrowser}</span>}</label>)}
        </fieldset>)}
        {otherIds.length > 0 && <fieldset className="min-w-0 space-y-3" disabled={busy}>
          <legend className="mb-1 text-sm leading-5 text-muted-foreground">{group.verify}</legend>
          {otherIds.map(id => <label key={id} className="block space-y-1 text-sm"><code className="block break-all font-medium">{id}</code><textarea aria-label={`${group.verify}: ${id}`} value={fingerprints[id] ?? ""} onChange={event => setFingerprints(previous => ({ ...previous, [id]: event.target.value }))} rows={2} className="w-full rounded-lg border border-border bg-background p-3 font-mono text-sm" autoComplete="off" spellCheck={false}/></label>)}
        </fieldset>}
        <div className="flex flex-wrap gap-2"><Button type="button" className="min-h-11" disabled={busy || (request ? !validRequest : !validConsent)} onClick={approve}>{request ? head ? restart.restart : dm.request : dm.agree}</Button>
          {restartOpen && <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => { setRestartOpen(false); setSelected([]); setFingerprints({}); }}>{t("common.cancel")}</Button>}</div>
      </section>}
      {status?.state === "invalidated" ? <p role="status" className="text-sm text-muted-foreground">{dm.invalidated}</p>
        : !snapshot.canSend || restartOpen || pending || blocked ? <p role="status" className="text-sm text-muted-foreground">{inbox.waiting}</p>
        : <section className="space-y-3"><p role="status" className="text-sm text-muted-foreground">{inbox.ready}</p>
          <ol aria-label={inbox.conversations} className="space-y-2">{snapshot.messages.map(message => <li key={message.seq} className={`flex ${message.deviceId === self ? "justify-end" : "justify-start"}`}><div className="min-w-0 max-w-[85%] space-y-1 rounded-xl bg-muted p-3"><code className="block break-all text-xs text-muted-foreground">{message.deviceId}</code>{message.attachment?<div className="space-y-2"><p className="font-medium break-all text-sm">{message.attachment.name}</p><Button type="button" variant="outline" disabled={busy||!mediaEnabled} onClick={()=>void run({kind:"downloadAttachment",seq:message.seq,expectedHead:head})}>{mediaCopy.downloadFile}</Button></div>:<p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>}</div></li>)}</ol>
          {!snapshot.messages.length && <p className="text-sm text-muted-foreground">{inbox.noMessages}</p>}
          {snapshot.locallyVerified && snapshot.messages.some(message=>!message.attachment) && head && <NativeHistoryArchiveEntry key={head.groupId} ownerId={ownerId} loadCurrentThreads={async()=>{
            const current=await nativeGroup(ownerId,conversationId,{kind:"refresh"});
            if(!current.canSend||!current.locallyVerified||current.status.state!=="active"||!sameGeneration(current.status.restartFrom,head)||!current.messages.some(message=>!message.attachment)) throw Error("NATIVE_ARCHIVE_SNAPSHOT_CHANGED");
            return [{conversationId,generation:head.generation,groupId:head.groupId,rosterHash:head.rosterHash,messages:current.messages.filter(message=>!message.attachment).map(({seq,deviceId,text})=>({seq,deviceId,text}))}];
          }}/>}
          <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); if (!busy && text.trim()) void run({ kind: "send", text, expectedHead: head }); }}><textarea aria-label={inbox.write} placeholder={inbox.write} value={text} onChange={event => setText(event.target.value)} rows={2} maxLength={2000} className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-background p-3 text-sm"/>{mediaEnabled&&<><input ref={fileInput} type="file" hidden onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(!file||busy)return;if(file.size<1||file.size>NATIVE_DM_MEDIA_MAX_BYTES){setFailed(true);return;}void run({kind:"sendAttachment",file,expectedHead:head});}}/><Button type="button" variant="outline" disabled={busy} onClick={()=>fileInput.current?.click()}>{t("chat.attach")}</Button></>}<Button type="submit" className="min-h-11" disabled={busy || !text.trim()}>{inbox.send}</Button></form>
          {mediaEnabled&&<p className="text-xs text-muted-foreground">{new Intl.NumberFormat(language,{style:"unit",unit:"megabyte",unitDisplay:"short"}).format(3)}</p>}
        </section>}
    </>}
  </section>;
}
