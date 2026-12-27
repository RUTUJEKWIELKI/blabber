import { useEffect, useId, useRef, useState } from "react";
import { Check, Copy, Download, FileKey, KeyRound } from "lucide-react";
import { Button } from "@blabber/ui/components/button";
import { ACCOUNT_RECOVERY_MAX_BYTES, generateAccountRecoveryKey, importAccountRecoveryKey, type NativeAccountRecoveryCredential } from "@/lib/e2ee/native-account-recovery";
import { nativeAccountKeyCopy } from "@/lib/i18n/native-account-key";
import { RESET_CONFIRMATION, secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { useI18n } from "@/lib/i18n";

type Generated = Awaited<ReturnType<typeof generateAccountRecoveryKey>>;
type Props = {
  publicKey: string | null;
  busy: boolean;
  onReset?: (newCredential: NativeAccountRecoveryCredential) => Promise<void>;
  onUse: (credential: NativeAccountRecoveryCredential) => Promise<void>;
};
const ctl = "min-h-11 max-w-full whitespace-normal text-start";

/** Kept in the owner-keyed, isolated device document. A pasted or downloaded
 * key never enters navigation, browser storage, mutation payloads, or logs. */
export function NativeAccountKeyForm({publicKey, busy, onUse, onReset}: Props) {
  const {language, t} = useI18n();
  const labels = nativeAccountKeyCopy(language), recovery = secureRecoveryCopy(language);
  const id = useId();
  const [generated, setGenerated] = useState<Generated | null>(null);
  const [text, setText] = useState("");
  const [resetting, setResetting] = useState(false), [confirmation, setConfirmation] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const [exported, setExported] = useState(false), [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false), [error, setError] = useState<"invalid"|"failure"|"original"|null>(null);
  const generation = useRef(0), locked = useRef(false);

  function clear() { setText(""); setGenerated(null); setExported(false); setSaved(false); setTrusted(false); setConfirmation(""); }
  useEffect(() => {
    const hide = () => { generation.current++; clear(); setResetting(false); setError(null); setPending(false); locked.current = false; };
    window.addEventListener("pagehide", hide);
    return () => {generation.current++; window.removeEventListener("pagehide", hide);};
  }, []);
  const disabled = busy || pending;
  async function act(work: (current: () => boolean) => Promise<void>) {
    if (busy || locked.current) return;
    locked.current = true;
    const token = generation.current, current = () => token === generation.current;
    setError(null); setPending(true);
    try { await work(current); }
    catch (e) {
      if (!current()) return;
      const code = e instanceof Error ? e.message : "";
      if (code === "NATIVE_RECOVERY_EXISTING_DEVICE_REQUIRED") { clear(); setError("original"); }
      else if (code === "NATIVE_RECOVERY_INVALID_KEY" || code === "NATIVE_RECOVERY_WRONG_ACCOUNT") { clear(); setError("invalid"); }
      else setError("failure");
    } finally { if (current()) {setPending(false); locked.current = false;} }
  }
  async function useKey(current: () => boolean) {
    if (resetting) {
      // Only a deliberate, separately downloaded replacement and the exact
      // confirmation text can reach this non-retried action.
      if (!onReset || !generated || !saved || !exported || confirmation !== RESET_CONFIRMATION || uncertain) return;
      try {await onReset(generated.credential);}
      catch {if (current()) {clear(); setUncertain(true);} }
      return;
    }
    if (!trusted) return;
    if (!publicKey) {
      if (generated && exported && saved) { await onUse(generated.credential); if (current()) clear(); }
      return;
    }
    const raw = text;
    if (!current()) return;
    setText("");
    const credential = await importAccountRecoveryKey(raw);
    if (!current()) return;
    if (credential.publicKey !== publicKey) throw Error("NATIVE_RECOVERY_WRONG_ACCOUNT");
    await onUse(credential);
  }
  const trustChoice = <div className="space-y-1 rounded-xl bg-muted/50 p-3">
    <p className="text-sm leading-relaxed text-muted-foreground" id={id+"-trust"}>{labels.contactTrust}</p>
    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={trusted} aria-describedby={id+"-trust"} disabled={disabled} onChange={event => setTrusted(event.target.checked)}/>{labels.acceptTrust}</label>
  </div>;
  function download() {
    if (disabled || !generated) return;
    const revoke = URL.revokeObjectURL.bind(URL);
    const url = URL.createObjectURL(new Blob([generated.backup + "\n"], {type:"text/plain;charset=utf-8"}));
    try {
      const link = document.createElement("a");
      link.href = url; link.download = resetting ? "incommon-new-account-key.txt" : "incommon-account-recovery-key.txt"; link.relList.add("noopener", "noreferrer");
      link.click(); setExported(true); setError(null);
    } finally { setTimeout(() => revoke(url), 1_000); }
  }

  if (uncertain) return <section role="alert" className="space-y-3 rounded-xl border border-border p-3">
    <p>{labels.resetUnknown}</p><Button type="button" className={ctl} variant="outline" onClick={() => window.location.reload()}>{t("common.tryAgain")}</Button>
  </section>;
  return <section className="space-y-3" aria-labelledby={id+"-title"} aria-busy={disabled}>
    <h3 id={id+"-title"} className="flex items-center gap-2 font-semibold"><FileKey className="size-4 shrink-0 text-primary-text" aria-hidden="true"/>{recovery.title}</h3>
    <p className="text-sm leading-relaxed text-muted-foreground">{labels.purpose}</p>
    {error && <p role="alert" className="rounded-lg border border-destructive/40 p-3 text-sm">{error === "original" ? labels.originalBrowser : recovery[error]}</p>}
    {resetting && <p id={id+"-warning"} role="alert" className="rounded-xl border border-destructive/40 p-3 text-sm font-medium">{labels.resetWarning}</p>}
    {error !== "original" && (!publicKey || resetting ? (generated ? <>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={ctl} disabled={disabled} onClick={() => void act(async () => download())}><Download aria-hidden="true" className="size-4"/>{recovery.download}</Button>
        {!resetting && <Button type="button" variant="outline" className={ctl} disabled={disabled} onClick={() => void act(async current => {
          await navigator.clipboard.writeText(generated.backup); if (current()) setExported(true);
        })}><Copy aria-hidden="true" className="size-4"/>{labels.copyKey}</Button>}
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={saved} disabled={disabled || !exported} onChange={event => setSaved(event.target.checked)}/>{recovery.saved}</label>
      {resetting ? <>
        <label className="block space-y-1 text-sm font-medium"><span>{recovery.typeReset} <code dir="ltr">{RESET_CONFIRMATION}</code></span>
          <input type="text" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} aria-describedby={id+"-warning"}
            className="block min-h-11 w-full rounded-lg border border-border bg-background px-3" value={confirmation}
            disabled={disabled || !exported || !saved} onChange={event => setConfirmation(event.target.value)} />
        </label>
        <Button variant="destructive" type="button" className={ctl} disabled={disabled || !saved || !exported || confirmation !== RESET_CONFIRMATION}
          aria-describedby={id+"-warning"} onClick={() => void act(current => useKey(current))}>{recovery.reset}</Button>
      </> : <>{trustChoice}
        <Button type="button" className={ctl} disabled={disabled || !saved || !exported || !trusted} onClick={() => void act(current => useKey(current))}><Check aria-hidden="true" className="size-4"/>{t("common.save")}</Button>
      </>}
    </> : <Button type="button" className={ctl} disabled={disabled} onClick={() => void act(async current => {
      const result = await generateAccountRecoveryKey(); if (current()) setGenerated(result);
    })}><KeyRound aria-hidden="true" className="size-4"/>{recovery.setup}</Button>) : <>
      <form className="space-y-2" onSubmit={event => {event.preventDefault(); if (text) void act(current => useKey(current));}}>
        <label htmlFor={id+"-paste"} className="block text-sm font-medium">{recovery.paste}</label>
        <input id={id+"-paste"} type="password" dir="ltr" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={ACCOUNT_RECOVERY_MAX_BYTES}
          className="min-h-11 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" disabled={disabled} value={text} onChange={event => {setError(null); setText(event.target.value);}}/>

      <label className="relative inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium focus-within:outline-2 focus-within:outline-ring">
        <FileKey aria-hidden="true" className="size-4 shrink-0"/>{labels.chooseFile}
        <input type="file" accept=".txt,text/plain" className="absolute inset-0 w-full cursor-pointer opacity-0" disabled={disabled}
          onChange={event => {const file = event.target.files?.[0]; event.target.value = ""; if (file) void act(async current => {
            if (!file.size || file.size > ACCOUNT_RECOVERY_MAX_BYTES) throw Error("NATIVE_RECOVERY_INVALID_KEY");
            const value=await file.text(); if (current()) setText(value);
          });}}/>
      </label>
        {trustChoice}
        <Button type="submit" className={ctl} disabled={disabled || !text || !trusted}>{recovery.newDevice}</Button>
      </form>
    </>)}
    {(publicKey || error === "original" || resetting) && onReset && <Button type="button" variant="ghost" className={ctl} disabled={disabled} onClick={() => {
      clear(); setError(null); setResetting(!resetting);
    }}>{resetting ? t("common.cancel") : recovery.lost}</Button>}
  </section>;
}
