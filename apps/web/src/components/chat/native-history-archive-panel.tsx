import { useEffect, useRef, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeHistoryCopy } from "@/lib/i18n/native-history";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { ConfirmAccountAction } from "@/components/account/confirm-account-action";
import { createNativeHistoryArchive, openNativeHistoryArchive, type NativeHistoryArchive, type NativeHistoryExport, type NativeHistoryThread } from "@/lib/e2ee/native-history-archive";
import { nativeArchiveStatus, readNativeArchive, saveNativeArchive, deleteNativeArchive, type NativeArchiveStatus } from "@/lib/e2ee/native-history-archive-api";

type Prepared = NativeHistoryExport & { expectedRevision: number; receipt: string };
export function NativeHistoryArchivePanel({ ownerId, loadCurrentThreads }: { ownerId:string; loadCurrentThreads?: () => Promise<NativeHistoryThread[]> }) {
  const { language, t } = useI18n();
  const copy = nativeHistoryCopy(language), recovery = secureRecoveryCopy(language);
  const [status,setStatus] = useState<NativeArchiveStatus | null>(null);
  const [prepared,setPrepared] = useState<Prepared | null>(null);
  const [downloaded,setDownloaded] = useState(false), [ack,setAck] = useState(false);
  const [key,setKey] = useState(""), [restored,setRestored] = useState<NativeHistoryArchive | null>(null);
  const [busy,setBusy] = useState(false), [failed,setFailed] = useState(false), [saved,setSaved] = useState(false);
  const active = useRef(true), working = useRef(false), pending = useRef<Prepared | null>(null);
  const downloads = useRef(new Set<string>());
  useEffect(() => { active.current=true; return () => {active.current=false; pending.current?.ciphertext.fill(0); pending.current=null; for(const url of downloads.current) URL.revokeObjectURL(url); downloads.current.clear();}; }, []);
  function discard() { pending.current?.ciphertext.fill(0); pending.current=null; setPrepared(null); setDownloaded(false); setAck(false); }
  async function run(action: "status" | "prepare" | "save" | "restore" | "delete") {
    if (working.current) return;
    working.current=true; setBusy(true); setFailed(false); setSaved(false);
    try {
      if (action === "status") { const next = await nativeArchiveStatus(ownerId); if(active.current)setStatus(next); }
      else if (action === "prepare" && loadCurrentThreads) {
        const source = await loadCurrentThreads();
        const base = await nativeArchiveStatus(ownerId);
        const result = await createNativeHistoryArchive(ownerId, source);
        if(!active.current){result.ciphertext.fill(0);return;}
        const value = {...result,expectedRevision:base.revision,receipt:crypto.randomUUID()};
        discard(); pending.current=value; setPrepared(value); setStatus(base); setRestored(null); setKey("");
      } else if (action === "save" && prepared && downloaded && ack) {
        // Retry uses the same ciphertext, expected revision and receipt. No key
        // is ever passed to the server API, even when the response is lost.
        const next=await saveNativeArchive(ownerId,prepared.expectedRevision,prepared.receipt,prepared.ciphertext);
        if(!next.present || next.revision!==prepared.expectedRevision+1 || next.size!==prepared.ciphertext.length) throw Error("NATIVE_ARCHIVE_ACK_MISMATCH");
        if(active.current){setStatus(next);setSaved(true);discard();}
      } else if (action === "restore" && status?.present && key.trim()) {
        setRestored(null);
        const supplied=key.trim(); setKey("");
        const encrypted=await readNativeArchive(ownerId);
        try { const history=await openNativeHistoryArchive(ownerId,supplied,encrypted); if(active.current)setRestored(history); }
        finally { encrypted.fill(0); }
      } else if (action === "delete" && status?.present) {
        const expected=status.revision;
        const next=await deleteNativeArchive(ownerId,expected,crypto.randomUUID());
        if(next.present || next.revision!==expected+1) throw Error("NATIVE_ARCHIVE_ACK_MISMATCH");
        if(active.current){setStatus(next);setRestored(null);setKey("");}
      }
    } catch { if(active.current){setFailed(true); if(action==="delete" || action==="status")setStatus(null);} }
    finally {working.current=false;if(active.current)setBusy(false);}
  }
  function download() {
    if (!prepared) return;
    const url=URL.createObjectURL(new Blob([prepared.recoveryKey+"\n"],{type:"text/plain;charset=utf-8"}));
    downloads.current.add(url);
    const anchor=document.createElement("a"); anchor.href=url;anchor.download="incommon-history-recovery-key.txt";anchor.rel="noopener noreferrer";
    document.body.append(anchor);anchor.click();anchor.remove();setDownloaded(true);
    window.setTimeout(()=>{if(downloads.current.delete(url)) URL.revokeObjectURL(url);},1000);
  }
  return <section className="space-y-4 rounded-xl border border-border bg-card p-4" aria-busy={busy}>
    <header className="space-y-2"><h2 className="font-semibold">{copy.title}</h2><p className="text-sm leading-5 text-muted-foreground">{copy.boundary}</p></header>
    {busy && <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}
    {failed && <p role="alert" className="text-sm text-destructive">{recovery.failure}</p>}
    {saved && <p role="status" className="text-sm text-primary-text">{copy.saved}</p>}
    {prepared ? <section className="space-y-3 rounded-lg border border-border p-3">
      {status?.present && <p className="text-sm font-semibold">{copy.replace}</p>}
      <p className="text-sm leading-5 text-muted-foreground">{recovery.keep}</p>
      <label htmlFor="native-history-generated-key" className="text-sm font-medium">{recovery.title}</label>
      <textarea id="native-history-generated-key" readOnly value={prepared.recoveryKey} rows={3} className="w-full break-all rounded-lg border border-border bg-muted p-2 font-mono text-sm" autoComplete="off" spellCheck={false}/>
      <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={download}>{recovery.download}</Button>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={ack} disabled={!downloaded||busy} onChange={event=>setAck(event.target.checked)}/>{recovery.saved}</label>
      <div className="flex flex-wrap gap-2"><Button type="button" className="min-h-11" disabled={busy||!downloaded||!ack} onClick={()=>void run("save")}>{copy.save}</Button><Button type="button" variant="outline" disabled={busy} className="min-h-11" onClick={discard}>{t("common.cancel")}</Button></div>
    </section> : <>
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={()=>void run("status")}>{copy.load}</Button>
        {loadCurrentThreads && <Button type="button" className="min-h-11" disabled={busy} onClick={()=>void run("prepare")}>{copy.prepare}</Button>}</div>
      {!loadCurrentThreads && <p className="text-sm text-muted-foreground">{copy.fromConversation}</p>}
      {status && !status.present && <p className="text-sm text-muted-foreground">{copy.empty}</p>}
      {status?.present && <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{copy.saved}{status.updatedAt ? ` · ${new Intl.DateTimeFormat(language,{dateStyle:"medium",timeStyle:"short"}).format(new Date(status.updatedAt))}` : ""}</p>
        <form className="space-y-2" onSubmit={event=>{event.preventDefault();if(!busy&&key.trim())void run("restore");}}><label htmlFor="native-history-input-key" className="text-sm font-medium">{recovery.paste}</label><input id="native-history-input-key" type="password" value={key} onChange={event=>setKey(event.target.value)} autoComplete="off" spellCheck={false} maxLength={100} className="min-h-11 w-full rounded-lg border border-border bg-background px-2 font-mono text-sm"/><Button type="submit" className="min-h-11" disabled={busy||!key.trim()}>{recovery.restore}</Button></form>
        <ConfirmAccountAction label={copy.delete} question={copy.deleteWarning} disabled={busy} onConfirm={()=>void run("delete")}/>
      </div>}
    </>}
    {restored && <section className="space-y-3 rounded-lg border border-border p-3"><h3 className="font-semibold">{copy.readOnly}</h3><p className="text-sm text-muted-foreground">{copy.boundary}</p>
      <Button type="button" className="min-h-11" variant="outline" onClick={()=>setRestored(null)}>{t("common.close")}</Button>
      {restored.threads.map(thread=><section key={thread.groupId} className="space-y-2"><code className="block break-all text-xs text-muted-foreground">{thread.conversationId} · {thread.generation}</code><ol className="space-y-2">{thread.messages.map(message=><li key={message.seq} className="space-y-1 rounded-lg bg-muted p-3"><code className="block break-all text-xs text-muted-foreground">{message.deviceId}</code><p className="whitespace-pre-wrap break-words text-sm">{message.text}</p></li>)}</ol></section>)}
    </section>}
  </section>;
}
