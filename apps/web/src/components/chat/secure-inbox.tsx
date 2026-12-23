import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, KeyRound, MessageSquare, ShieldAlert, ShieldCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import type { openSecureChat } from "@/lib/e2ee/matrix";
import "./secure-inbox.css";

type Session = Awaited<ReturnType<typeof openSecureChat>>;
type Verification = Parameters<NonNullable<Parameters<typeof openSecureChat>[0]["onVerification"]>>[0];
type Messages = Awaited<ReturnType<Session["messages"]>>;
type Props = { homeserverUrl: string; incommonUserId: string };
type Problem = "blocked" | "loginError" | "busyDevice" | "failed";
const describeError = (reason: unknown): Problem => {
  const code = reason instanceof Error ? reason.message : "";
  if (["unverified", "verification", "unsupported-room"].includes(code)) return "blocked";
  if (code === "signin-failed") return "loginError";
  if (code === "device-busy") return "busyDevice";
  return "failed";
};

// Deliberately never shared with the regular inbox, query cache or draft store.
export function SecureInbox(props: Props) {
  return <AccountInbox key={JSON.stringify([props.incommonUserId, props.homeserverUrl])} {...props} />;
}
function AccountInbox({ homeserverUrl, incommonUserId }: Props) {
  const { language } = useI18n();
  const c = secureInboxCopy(language);
  const [session, setSession] = useState<Session | null>(null);
  const active = useRef<Session | null>(null);
  const generation = useRef(0);
  const connection = useRef<AbortController | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [roomId, setRoomId] = useState("");
  const roomButtons = useRef(new Map<string, HTMLButtonElement>());
  const roomHeading = useRef<HTMLHeadingElement>(null);
  const [peer, setPeer] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const refresh = () => setEpoch(value => value + 1);
  useEffect(() => {
    const stop = () => {
      generation.current++; connection.current?.abort(); connection.current = null;
      const closing = active.current; active.current = null;
      if (closing) void closing.close().catch(() => undefined);
    };
    const leavePage = () => {
      stop(); setSession(null); setVerification(null); setRoomId(""); setPeer("");
      setProblem(null); lock.current = false; setBusy(false);
    };
    window.addEventListener("pagehide", leavePage);
    return () => { window.removeEventListener("pagehide", leavePage); stop(); };
  }, []);
  const logIn = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (lock.current || !incommonUserId) return;
    const form = e.currentTarget;
    const username = (form.elements.namedItem("mxid") as HTMLInputElement).value.trim();
    const passwordInput = form.elements.namedItem("matrix-pass") as HTMLInputElement;
    const password = passwordInput.value;
    passwordInput.value = "";
    lock.current = true; setBusy(true); setProblem(null);
    const current = ++generation.current;
    const controller = new AbortController(); connection.current = controller;
    try {
      const { openSecureChat } = await import("@/lib/e2ee/matrix");
      if (current !== generation.current) return;
      const opened = await openSecureChat({ homeserverUrl, incommonUserId, username, password, signal: controller.signal,
        onChange: () => { if (current === generation.current) refresh(); },
        onVerification: value => { if (current === generation.current) setVerification(value); },
      });
      if (current !== generation.current) { await opened.close(); return; }
      active.current = opened; setSession(opened);
    } catch (reason) {
      if (current === generation.current) setProblem(describeError(reason));
    } finally { if (current === generation.current) { lock.current = false; setBusy(false); } }
  };
  const logOut = async () => {
    const current = ++generation.current;
    connection.current?.abort(); connection.current = null;
    const old = active.current; active.current = null;
    setSession(null); setVerification(null); setProblem(null); setRoomId(""); setPeer("");
    lock.current = true; setBusy(true);
    try { await old?.close(); } catch { if (current === generation.current) setProblem("failed"); }
    finally { if (current === generation.current) { lock.current = false; setBusy(false); } }
  };
  const run = async (task: (s: Session) => Promise<void>) => {
    if (!session || active.current !== session || lock.current) return;
    const current = generation.current;
    lock.current = true; setBusy(true); setProblem(null);
    try { await task(session); } catch (reason) { if (current === generation.current) setProblem(describeError(reason)); }
    finally { if (current === generation.current) { lock.current = false; setBusy(false); refresh(); } }
  };

  const rooms = session?.rooms() ?? [];
  const selected = rooms.find(r => r.id === roomId);
  useEffect(() => {
    if (selected) roomHeading.current?.focus();
  }, [selected?.id, selected?.membership]);
  const backToRooms = () => {
    const id = roomId;
    setRoomId(""); setProblem(null);
    requestAnimationFrame(() => roomButtons.current.get(id)?.focus());
  };
  return <section className="secure-inbox" aria-labelledby="secure-inbox-heading">
    <header className="si-intro"><span className="si-mark" aria-hidden="true"><KeyRound /></span><div><h1 id="secure-inbox-heading">{c.title}</h1><p>{c.boundary}</p></div></header>
    {!session ? <form className="si-card si-stack" onSubmit={logIn}>
      <h2>{c.login}</h2><p>{c.serverNote} <bdi>{homeserverUrl}</bdi></p>
      <label>{c.identity}<input name="mxid" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required disabled={busy} dir="ltr" /></label>
      <label>{c.password}<input name="matrix-pass" type="password" autoComplete="off" required disabled={busy} /></label>
      <button className="si-primary" disabled={busy}>{c.signIn}</button>
    </form> : <>
      <div className="si-account"><bdi>{session.userId}</bdi><div className="si-actions"><button type="button" disabled={busy} onClick={() => void run(s => s.verifyOwnDevice())}>{c.verifyOwn}</button><button type="button" onClick={() => void logOut()}>{c.signOut}</button></div></div>
      {verification && <section className="si-card si-stack" aria-label={c.verify}>
        <h2>{c.verify} · <bdi>{verification.peer}</bdi></h2>
        {verification.phase === "compare" && verification.transaction && verification.emoji?.length === 7 ? <>
          <p>{c.compare}</p><ol className="si-emoji">{verification.emoji.map(([symbol, name], i) => <li key={i}><span>{symbol}</span><small>{name}</small></li>)}</ol>
          <button type="button" className="si-primary" disabled={busy} onClick={() => void run(s => s.verificationAction("confirm", verification.transaction))}>{c.match}</button>
        </> : verification.phase === "requested" && verification.incoming ? <button type="button" disabled={busy} onClick={() => void run(s => s.verificationAction("accept", verification.transaction))}>{c.accept}</button>
          : verification.phase === "ready" ? <button type="button" disabled={busy} onClick={() => void run(s => s.verificationAction("start", verification.transaction))}>{c.verify}</button>
          : <p role="status">{verification.phase === "done" ? c.done : verification.phase === "cancelled" ? c.cancelled : c.waiting}</p>}
        {verification.phase !== "done" && verification.phase !== "cancelled" && <button type="button" disabled={busy} onClick={() => void run(s => s.verificationAction("cancel", verification.transaction))}>{c.cancel}</button>}
      </section>}
      <div className="si-workspace" data-selected={!!selected}><div className="si-card si-stack si-directory">
        <h2>{c.conversations}</h2>
        {rooms.length > 0 ? <ul className="si-roomlist">{rooms.map(r => <li key={r.id}><button type="button" ref={el => {if (el) roomButtons.current.set(r.id, el); else roomButtons.current.delete(r.id);}} aria-pressed={roomId === r.id} onClick={() => {setRoomId(r.id); setProblem(null);}}><MessageSquare aria-hidden="true"/><span><bdi>{r.name || r.id}</bdi>{r.membership === "invite" && <small>{c.invitation}</small>}</span></button></li>)}</ul> : <p>{c.empty}</p>}
        <form className="si-stack" onSubmit={e => {e.preventDefault(); void run(async s => { const id = await s.createRoom(peer.trim()); if (active.current === s) {setPeer(""); setRoomId(id);} });}}>
          <label>{c.recipient}<input value={peer} onChange={e => setPeer(e.target.value)} autoComplete="off" autoCorrect="off" spellCheck={false} autoCapitalize="none" dir="ltr" required /></label>
          <button type="submit" disabled={busy || !peer.trim()}>{c.newRoom}</button>
        </form>
      </div>
      {selected && <div className="si-detail">
        <button type="button" className="si-back" onClick={backToRooms}><ArrowLeft aria-hidden="true" />{c.conversations}</button>
        <h2 className="si-room-heading" ref={roomHeading} tabIndex={-1}><bdi>{selected.name || selected.id}</bdi></h2>
        {selected.membership === "invite" ? <section className="si-card si-stack"><p>{c.invitation}</p><button disabled={busy} type="button" onClick={() => void run(s => s.acceptInvite(selected.id))}>{c.accept}</button></section>
        : <Thread key={selected.id} session={session} roomId={selected.id} name={selected.name || selected.id} peerUserId={selected.peerUserId} epoch={epoch} refresh={refresh} verify={() => { if (selected.peerUserId) void run(s => s.startVerification(selected.id, selected.peerUserId!)); }} busy={busy} />}</div>}
      </div>
    </>}
    {problem && <p className="si-alert" role="alert">{c[problem]}</p>}
  </section>;
}
function Thread({ session, roomId, name, peerUserId, epoch, refresh, verify, busy }: {session: Session; roomId: string; name: string; peerUserId?: string; epoch: number; refresh: () => void; verify: () => void; busy: boolean}) {
  const { language } = useI18n(); const c = secureInboxCopy(language);
  const [draft, setDraft] = useState("");
  const [snapshot, setSnapshot] = useState<{epoch: number; messages: Messages; problem: Problem | null} | null>(null);
  const [sending, setSending] = useState(false); const sendLock = useRef(false);
  const alive = useRef(false);
  const [sendError, setSendError] = useState<Problem | null>(null);
  useEffect(() => { alive.current = true; return () => {alive.current = false;}; }, []);
  useEffect(() => {
    let live = true;
    void (async () => { try {
      await session.preflight(roomId);
      if (!live) return;
      const messages = await session.messages(roomId);
      if (live) setSnapshot({epoch, messages, problem: null});
    } catch (reason) { if (live) setSnapshot({epoch, messages: [], problem: describeError(reason)}); } })();
    return () => {live = false;};
  }, [session, roomId, epoch]);
  const current = snapshot?.epoch === epoch ? snapshot : null;
  const ready = !!current && !current.problem;
  const send = async (event: FormEvent) => {
    event.preventDefault(); if (!ready || busy || sendLock.current || !draft.trim()) return;
    sendLock.current = true; setSending(true); setSendError(null);
    try {
      // Repeat the check before handing the draft to the adapter; sendText also checks the live device list.
      await session.preflight(roomId); if (!alive.current) return;
      await session.sendText(roomId, draft.trim());
      if (alive.current) {setDraft(""); refresh();}
    } catch (reason) { if (alive.current) {setSendError(describeError(reason)); refresh();} }
    finally {if (alive.current) {sendLock.current = false; setSending(false);}}
  };
  return <section className="si-card si-stack" aria-label={name}>
    <p role="status" className="si-status">{ready ? <ShieldCheck aria-hidden="true"/> : <ShieldAlert aria-hidden="true"/>}{!current ? c.checking : current.problem ? c[current.problem] : c.ready}</p>
    {peerUserId && !ready && <button type="button" disabled={busy} onClick={verify}>{c.verify} · <bdi>{peerUserId}</bdi></button>}
    {current?.problem && <button type="button" disabled={busy} onClick={refresh}>{c.retry}</button>}
    {ready && (current.messages.length ? <ol className="si-timeline">{current.messages.map(m => <li key={m.id} data-own={m.sender === session.userId}><small><bdi>{m.sender}</bdi></small><p dir="auto">{m.body}</p></li>)}</ol> : <p>{c.noMessages}</p>)}
    <form className="si-stack" onSubmit={send}><label>{c.write}<textarea value={draft} onChange={e => setDraft(e.target.value)} maxLength={4000} autoComplete="off" spellCheck={false} disabled={!ready || sending} rows={2} /></label>
      <button className="si-primary" disabled={!ready || !draft.trim() || sending || busy}>{c.send}</button></form>
    {sendError && <p role="alert">{c[sendError]}</p>}
  </section>;
}
