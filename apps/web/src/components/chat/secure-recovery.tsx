import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Download, KeyRound } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { RESET_CONFIRMATION, secureRecoveryCopy } from "@/lib/i18n/secure-recovery";

export type RecoveryStatus = { hasKey: boolean; hasBackup: boolean; ready: boolean; confirmed: boolean };
export interface RecoverySession {
  recoveryStatus(): Promise<RecoveryStatus>;
  setupRecovery(): Promise<string>;
  restoreRecovery(key: string): Promise<{ imported: number; total: number }>;
  resetAccount?(confirmed: boolean): Promise<void>;
  acknowledgeRecoverySaved(): Promise<void>;
}

// Only explicit user gestures call this helper; never render decrypted files or keys as a URL.
export function downloadPrivateBlob(value: Blob, proposedName: string) {
  const name = proposedName.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 120) || "attachment.bin";
  const url = URL.createObjectURL(value);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.relList.add("noopener", "noreferrer");
  try { document.body.append(a); a.click(); } finally { a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

type RecoveryProps = { session: RecoverySession; boundAccount: boolean; onReset: () => void; children: ReactNode };

/** A session object is the lifetime of a single device connection, not just a user ID.
 * Drop the entire gate (including password inputs, pending download and child workspace)
 * synchronously on replacement, before any status from the new session can arrive. */
export function SecureRecovery(props: RecoveryProps) {
  const [boundary, setBoundary] = useState(() => ({ session: props.session, epoch: 0 }));
  if (boundary.session !== props.session) {
    setBoundary({ session: props.session, epoch: boundary.epoch + 1 });
    return null;
  }
  return <SessionRecovery key={boundary.epoch} {...props} />;
}

/** No remote backup is (re)created on mount. No secrets in URL, query caches, clipboard or web storage. */
function SessionRecovery({ session, boundAccount, onReset, children }: RecoveryProps) {
  const { language } = useI18n(); const c = secureRecoveryCopy(language); const common = secureInboxCopy(language);
  const [status, setStatus] = useState<RecoveryStatus | null>(null);
  const [pendingKey, setPendingKey] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const activatedHere = useRef(false);
  const [reset, setReset] = useState(false);
  const [error, setError] = useState<"invalid" | "failure" | "resetBlocked" | "reauth" | null>(null);
  const [busy, setBusy] = useState(true); const lock = useRef(true);
  const life = useRef(0); const operation = useRef(0);
  const [retry, setRetry] = useState(0);
  const [restored, setRestored] = useState<{imported:number;total:number} | null>(null);
  const keyInput = useRef<HTMLInputElement>(null); const phraseInput = useRef<HTMLInputElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    const current = ++life.current; lock.current = true; setBusy(true); setError(null);
    void session.recoveryStatus().then(s => {if(life.current===current)setStatus(s);},()=>{if(life.current===current){setError("failure");setStatus(null);}})
      .finally(()=>{if(life.current===current){lock.current=false;setBusy(false);}});
    return () => { life.current++; operation.current++; };
  }, [session,retry]);
  const perform = async (work: (isCurrent: () => boolean) => Promise<void>) => {
    if(lock.current) return;
    lock.current=true; setBusy(true); setError(null);
    const current=life.current; const op=++operation.current; const isCurrent=()=>life.current===current && operation.current===op;
    try { await work(isCurrent); }
    catch(e){if(isCurrent()){ const code=e instanceof Error?e.message:""; setError(["signin-failed","step_up_required","step-up-required"].includes(code)?"reauth":code==="invalid-recovery-key"?"invalid":code==="reset-blocked"?"resetBlocked":"failure");}}
    finally{if(isCurrent()){lock.current=false;setBusy(false);}}
  };
  const newKey = (key:string) => {if(!key.trim()) throw new Error("recovery-unavailable"); activatedHere.current=false;setPendingKey(key);setDownloaded(false);setReset(false);setConfirmed(false);setRestored(null);};
  const restore = (e:FormEvent) => { e.preventDefault(); const input=keyInput.current; if(!input?.value.trim()||lock.current)return;
    const key=input.value.trim(); input.value="";
    void perform(async current=>{const report=await session.restoreRecovery(key); if(!current())return; const s=await session.recoveryStatus();if(current()){setStatus(s);setRestored(report);}});
  };
  const replace = (e:FormEvent) => {e.preventDefault(); if(phraseInput.current?.value!==RESET_CONFIRMATION || lock.current || !reset)return;
    if (!boundAccount || !session.resetAccount) return;
    if(phraseInput.current)phraseInput.current.value="";setConfirmed(false);
    void perform(async current=>{await session.resetAccount!(true); if(current())onReset();});
  };
  const acknowledge = () => void perform(async current => {
    // A concurrent setup may have made some *other* backup ready. Only acknowledge
    // this download; if a later status read fails, retry it without replacing the key.
    if (!activatedHere.current) {
      try { await session.acknowledgeRecoverySaved(); }
      catch (err) {
        if (current() && err instanceof Error && err.message === "recovery-exists") {
          setPendingKey(""); setDownloaded(false); setStatus(null); setRetry(i => i + 1);
        }
        throw err;
      }
      if (!current()) return;
      activatedHere.current = true;
    }
    const next = await session.recoveryStatus();
    if (!current()) return;
    if (!next.ready || !next.confirmed) throw new Error("recovery-unavailable");
    setPendingKey(""); setDownloaded(false); setStatus(next);
  });
  if (status?.ready && status.confirmed && !pendingKey) return <>{restored && <p role="status">{c.restored} {restored.imported}/{restored.total}</p>}{children}</>;
  return <section className="si-card si-stack si-recovery" aria-label={c.title}><h2><KeyRound aria-hidden="true"/>{c.title}</h2>
    {!status && busy ? <p role="status">{common.checking}</p> : pendingKey ? <>
      <p>{c.keep}</p><button disabled={busy} type="button" onClick={()=>{try{downloadPrivateBlob(new Blob([pendingKey,"\n"],{type:"text/plain;charset=utf-8"}),"incommon-recovery-key.txt");setDownloaded(true);setError(null);}catch{setError("failure");}}}><Download aria-hidden="true"/>{c.download}</button>
      <button type="button" className="si-primary" disabled={busy||!downloaded} onClick={acknowledge}>{c.saved}</button>
    </> : !status ? <button type="button" disabled={busy} onClick={()=>setRetry(i=>i+1)}>{common.retry}</button>
    : reset ? <form className="si-stack si-danger" onSubmit={replace}><h3>{c.reset}</h3><p>{c.loss}</p>
      <label>{c.typeReset} <code>{RESET_CONFIRMATION}</code><input ref={phraseInput} autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="none" onChange={e=>setConfirmed(e.target.value===RESET_CONFIRMATION)} disabled={busy} required/></label>
      <div className="si-actions"><button type="button" disabled={busy} onClick={()=>{setReset(false);setConfirmed(false);setError(null);}}>{common.cancel}</button><button type="submit" disabled={busy||!confirmed}>{c.reset}</button></div>
    </form> : !status.hasKey ? <><p>{status.hasBackup ? c.partial : c.keep}</p><button type="button" className="si-primary" disabled={busy} onClick={()=>void perform(async current=>{const key=await session.setupRecovery(); if(current())newKey(key);})}>{c.setup}</button>
      {(status.hasBackup || !!error) && boundAccount && session.resetAccount && <button type="button" disabled={busy} onClick={()=>{setReset(true);setError(null);}}>{c.lost}</button>}</>
    : <form className="si-stack" onSubmit={restore}><p>{c.restoreNote}</p>{!status.hasBackup && <p>{c.partial}</p>}<label>{c.paste}<input ref={keyInput} type="password" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} disabled={busy} required maxLength={180}/></label>
      <div className="si-actions"><button type="submit" className="si-primary" disabled={busy}>{c.restore}</button>{boundAccount && session.resetAccount ? <button type="button" disabled={busy} onClick={()=>{if(keyInput.current)keyInput.current.value="";setReset(true);setError(null);}}>{c.lost}</button> : <small>{c.resetBlocked}</small>}</div>
    </form>}
    {error && <p className="si-alert" role="alert">{c[error]}</p>}
  </section>;
}
