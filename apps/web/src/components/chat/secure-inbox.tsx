import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, KeyRound, MessageSquare, ShieldAlert, ShieldCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { SecureRecovery, downloadPrivateBlob } from "./secure-recovery";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { conversationCutoverBuild } from "@/lib/e2ee/pilot-config";
import { RESTART_CONFIRMATION, secureContinuationCopy } from "@/lib/i18n/secure-continuation";
import type { openSecureChat } from "@/lib/e2ee/matrix";
import "./secure-inbox.css";

type Session = Awaited<ReturnType<typeof openSecureChat>>;
type Verification = Parameters<NonNullable<Parameters<typeof openSecureChat>[0]["onVerification"]>>[0];
type Messages = Awaited<ReturnType<Session["messages"]>>;
type Props = { homeserverUrl: string; incommonUserId: string; boundAccount?: boolean; mappedConversationId?:string };
type Problem = "blocked" | "loginError" | "busyDevice" | "failed" | "reauth" | "recipientsError" | "newDeviceNote";
const describeError = (reason: unknown): Problem => {
  const code = reason instanceof Error ? reason.message : "";
  if (["unverified", "verification", "unsupported-room"].includes(code)) return "blocked";
  if (code === "step_up_required" || code === "step-up-required") return "reauth";
  if (code === "invalid-recipients") return "recipientsError";
  if (code === "signin-failed") return "loginError";
  if (code === "device-busy") return "busyDevice";
  return "failed";
};

// Deliberately never shared with the regular inbox, query cache or draft store.
export function SecureInbox(props: Props) {
  return <AccountInbox key={JSON.stringify([props.incommonUserId, props.homeserverUrl, props.boundAccount === true, props.mappedConversationId])} {...props} />;
}
function AccountInbox({ homeserverUrl, incommonUserId, boundAccount = false, mappedConversationId }: Props) {
  const { language } = useI18n();
  const c = {...secureRecoveryCopy(language), ...secureInboxCopy(language)};
  const mappedCopy=secureContinuationCopy(language);
  const [restartPhrase,setRestartPhrase]=useState("");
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
      stop(); setSession(null);  setVerification(null); setRoomId(""); setPeer("");
      setProblem(null); lock.current = false; setBusy(false);
    };
    window.addEventListener("pagehide", leavePage);
    return () => { window.removeEventListener("pagehide", leavePage); stop(); };
  }, []);
  const logIn = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (lock.current || !incommonUserId || (mappedConversationId && !boundAccount)) return;
    const form = e.currentTarget;
    const passwordInput = form.elements.namedItem("matrix-pass") as HTMLInputElement | null;
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const newDevice = boundAccount && problem==="newDeviceNote" && submitter instanceof HTMLButtonElement && submitter.value==="new-device";
    const auth = boundAccount ? {bound:true as const, ...(newDevice ? {newDevice:true} : {}), ...(mappedConversationId?{mappedConversationId}:{})} : {username:(form.elements.namedItem("mxid") as HTMLInputElement).value.trim(),password:passwordInput?.value ?? ""};
    if (passwordInput) passwordInput.value = "";
    lock.current = true; setBusy(true); setProblem(null);
    const current = ++generation.current;
    const controller = new AbortController(); connection.current = controller;
    try {
      const { openSecureChat } = await import("@/lib/e2ee/matrix");
      if (current !== generation.current) return;
      const opened = await openSecureChat({ homeserverUrl, incommonUserId, ...auth, signal: controller.signal,
        onChange: () => { if (current === generation.current) refresh(); },
        onClosed: () => {
          if(current!==generation.current)return;
          generation.current++; active.current=null; connection.current?.abort(); connection.current=null;
          setSession(null);setVerification(null);setRoomId("");setPeer("");setProblem(null);setBusy(false);lock.current=false;
        },
        onVerification: value => { if (current === generation.current) setVerification(value); },
      });
      if (current !== generation.current) { await opened.close(); return; }
      active.current = opened; setSession(opened);
    } catch (reason) {
      if (current === generation.current) {
        const code = reason instanceof Error ? reason.message : "";
        setProblem(boundAccount && ["unverified","device-binding-invalid"].includes(code) ? "newDeviceNote" : boundAccount && code==="signin-failed" ? "reauth" : describeError(reason));
      }
    } finally { if (current === generation.current) { lock.current = false; setBusy(false); } }
  };
  const logOut = async () => {
    const current = ++generation.current;
    connection.current?.abort(); connection.current = null;
    const old = active.current; active.current = null;
    setSession(null);  setVerification(null); setProblem(null); setRoomId(""); setPeer("");
    lock.current = true; setBusy(true);
    try { await old?.close(); } catch { if (current === generation.current) setProblem("failed"); }
    finally { if (current === generation.current) { lock.current = false; setBusy(false); } }
  };
  const run = async (task: (s: Session) => Promise<void>) => {
    if (!session || active.current !== session || lock.current) return;
    const current = generation.current;
    lock.current = true; setBusy(true); setProblem(null);
    try { await task(session); } catch (reason) { if (current === generation.current) setProblem(boundAccount && reason instanceof Error && reason.message==="signin-failed" ? "reauth" : describeError(reason)); }
    finally { if (current === generation.current) { lock.current = false; setBusy(false); refresh(); } }
  };

  // The mapped route never accepts a room identifier from the location or
  // offers standalone room creation. The SDK refreshes authoritative status
  // on its own schedule; sync hints update this snapshot without starting
  // more network requests or cancelling an in-flight status read.
  const snapshot=mappedConversationId?session?.mappedConversationStatus?.():null;
  const mappedStatus=snapshot?.conversationId===mappedConversationId?snapshot:null;
  const mappedFailure=!!mappedConversationId && !!session && !mappedStatus;
  useEffect(()=>{setRestartPhrase("");},[mappedStatus?.epoch,mappedStatus?.state,session]);
  const rooms = session?.rooms() ?? [];
  const selected = mappedConversationId
    ? mappedStatus?.state==="active" && mappedStatus.roomId ? rooms.find(r=>r.id===mappedStatus.roomId) : undefined
    : rooms.find(r => r.id === roomId);
  useEffect(() => {
    if (selected) roomHeading.current?.focus();
  }, [selected?.id, selected?.membership]);
  const backToRooms = () => {
    const id = roomId;
    setRoomId(""); setProblem(null);
    requestAnimationFrame(() => roomButtons.current.get(id)?.focus());
  };
  return <section className="secure-inbox" aria-labelledby="secure-inbox-heading">
    <header className="si-intro"><span className="si-mark" aria-hidden="true"><KeyRound /></span><div><h1 id="secure-inbox-heading">{c.title}</h1><p>{c.contentBoundary}</p></div></header>
    {!session ? <form className="si-card si-stack" onSubmit={logIn}>
      <h2>{boundAccount ? c.bound : c.login}</h2>{boundAccount ? <p>{c.accountNote}</p> : <><p>{c.serverNote} <bdi>{homeserverUrl}</bdi></p>
      <label>{c.identity}<input name="mxid" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} required disabled={busy} dir="ltr" /></label>
      <label>{c.password}<input name="matrix-pass" type="password" autoComplete="off" required disabled={busy} /></label></>}
      <button className="si-primary" disabled={busy}>{c.signIn}</button>{boundAccount && problem==="newDeviceNote" && <button type="submit" value="new-device" disabled={busy}>{c.newDevice}</button>}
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
      <SecureRecovery session={session} boundAccount={boundAccount} onReset={()=>void logOut()}>
      {mappedConversationId && <section className="si-card si-stack">
        <h2>{mappedCopy.title}</h2><p>{mappedCopy.scope}</p>
        {mappedStatus?.epoch!=null && <p>{mappedCopy.generation} {mappedStatus.epoch.toLocaleString(language)} · {mappedCopy.consent}: {mappedStatus.consentCount.toLocaleString(language)}/{mappedStatus.memberCount.toLocaleString(language)}</p>}
        {mappedFailure ? <p role="alert">{mappedCopy.unavailable}</p> : mappedStatus?.state==="paused" ? <p role="alert">{mappedCopy.paused}</p> : mappedStatus?.state==="invalidated" ? <p role="status">{mappedCopy.invalidated}</p> : !selected && <p role="status">{mappedCopy.waiting}</p>}
        {mappedStatus?.state==="paused" && mappedStatus.epoch!=null && session.restartMappedConversation && <form className="si-stack si-danger" onSubmit={event=>{
          event.preventDefault();
          if(restartPhrase!==RESTART_CONFIRMATION || busy)return;
          setRestartPhrase("");
          void run(s=>s.restartMappedConversation!(mappedStatus.epoch!,true));
        }}>
          <label>{mappedCopy.typeRestart} <code>{RESTART_CONFIRMATION}</code><input value={restartPhrase} onChange={event=>setRestartPhrase(event.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={busy}/></label>
          <button type="submit" disabled={busy||restartPhrase!==RESTART_CONFIRMATION}>{mappedCopy.restart}</button>
        </form>}
        <div className="si-actions">
          {mappedStatus?.state==="pending" && mappedStatus.epoch!=null && mappedStatus.consented && mappedStatus.memberCount>=2 && mappedStatus.consentCount===mappedStatus.memberCount && session.activateMappedConversation &&
            <button type="button" className="si-primary" disabled={busy} onClick={()=>void run(s=>s.activateMappedConversation!(mappedStatus.epoch!))}>{mappedCopy.activate}</button>}
          <button type="button" disabled={busy} onClick={()=>void run(async s=>{await s.refreshMappedConversation?.();})}>{c.retry}</button>
          <a className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring" href={"/messages/"+encodeURIComponent(mappedConversationId)}>{mappedStatus?.plaintextClosed?mappedCopy.archive:mappedCopy.back}</a>
        </div>
      </section>}
      <div className={mappedConversationId?"si-stack":"si-workspace"} data-selected={!!selected}>{!mappedConversationId && <div className="si-card si-stack si-directory">
        <h2>{c.conversations}</h2>
        {rooms.length > 0 ? <ul className="si-roomlist">{rooms.map(r => <li key={r.id}><button type="button" ref={el => {if (el) roomButtons.current.set(r.id, el); else roomButtons.current.delete(r.id);}} aria-pressed={roomId === r.id} onClick={() => {setRoomId(r.id); setProblem(null);}}><MessageSquare aria-hidden="true"/><span><bdi>{r.name || r.id}</bdi>{r.membership === "invite" && <small>{c.invitation}</small>}</span></button></li>)}</ul> : <p>{c.empty}</p>}
        {!conversationCutoverBuild && <form className="si-stack" onSubmit={e => {e.preventDefault(); void run(async s => { const inputs = peer.split(/[,\n]/).map(id => id.trim());
          if (inputs.length>7 || !inputs.length || inputs.some(id=>!id)) throw new Error("invalid-recipients");
          const handles=inputs.map(id=>id.replace(/^@/,"").toLowerCase());
          if (boundAccount && (!s.lookupPeer || !handles.every(id=>/^[a-z0-9_]{3,20}$/.test(id)))) throw new Error("invalid-recipients");
          if (!boundAccount && !inputs.every(id=>/^@[^:\s]+:[^\s]+$/.test(id))) throw new Error("invalid-recipients");
          const ids = boundAccount ? await Promise.all(handles.map(handle=>s.lookupPeer!(handle))) : inputs;
          if(active.current!==s)return;
          if(ids.includes(s.userId)||new Set(ids).size!==ids.length)throw new Error("invalid-recipients");
          const id=ids.length===1 ? await s.createRoom(ids[0]!) : await s.createGroup(ids); if (active.current === s) {setPeer(""); setRoomId(id);} });}}>
          <label>{boundAccount ? c.handles : c.ids}<textarea rows={2} maxLength={2048} value={peer} onChange={e => setPeer(e.target.value)} autoComplete="off" autoCorrect="off" spellCheck={false} autoCapitalize="none" dir="ltr" required /></label>
          <button type="submit" disabled={busy || !peer.trim() || (boundAccount && !session.lookupPeer)}>{c.newRoom}</button>
        </form>}
      </div>}
      {selected && <div className="si-detail">
        {!mappedConversationId && <button type="button" className="si-back" onClick={backToRooms}><ArrowLeft aria-hidden="true" />{c.conversations}</button>}
        <h2 className="si-room-heading" ref={roomHeading} tabIndex={-1}><bdi>{selected.name || selected.id}</bdi></h2>
        {selected.membership === "invite" ? <section className="si-card si-stack"><p>{c.invitation}</p><button disabled={busy} type="button" onClick={() => void run(s => s.acceptInvite(selected.id))}>{c.accept}</button></section>
        : <Thread key={selected.id} session={session} roomId={selected.id} name={selected.name || selected.id} isCurrent={()=>active.current===session} peers={selected.peerUserIds} epoch={epoch} refresh={refresh} verify={id => void run(s => s.startVerification(selected.id, id))} busy={busy} />}</div>}
      </div></SecureRecovery>
    </>}
    {problem && <p className="si-alert" role="alert">{c[problem]}</p>}
  </section>;
}
function Thread({ session, roomId, name, peers, epoch, refresh, verify, busy, isCurrent }: {session: Session; roomId: string; name: string; peers: string[]; epoch: number; refresh: () => void; verify: (id:string) => void; busy: boolean; isCurrent: () => boolean}) {
  const { language } = useI18n(); const c = {...secureRecoveryCopy(language), ...secureInboxCopy(language)};
  const [draft, setDraft] = useState("");
  const [includeRecovered,setIncludeRecovered]=useState(false);
  const [file, setFile] = useState<File | null>(null); const fileInput=useRef<HTMLInputElement>(null);
  const [fileError, setFileError]=useState(false);const downloading=useRef(false); const [downloadBusy,setDownloadBusy]=useState(false);
  const [snapshot, setSnapshot] = useState<{epoch: number; includeRecovered: boolean; messages: Messages; problem: Problem | null} | null>(null);
  const [sending, setSending] = useState(false); const sendLock = useRef(false);
  const alive = useRef(false);
  // Do not let a cached successful preflight, or one started before the
  // refusal, restore the verified badge/composer after an actual send failed.
  const refusedSend = useRef<{ problem: Problem } | null>(null);
  const [sendError, setSendError] = useState<Problem | null>(null);
  useEffect(() => { alive.current = true; return () => {alive.current = false;}; }, []);
  // Timeline events are hints, not permission to issue an unbounded series of
  // device-key queries. A single worker batches hints. The live send path still
  // does its own uncached checks, independent of this display-only result.
  const latestEpoch = useRef(epoch); latestEpoch.current=epoch;
  const schedule = useRef<(force?:boolean) => void>(()=>undefined);
  useEffect(() => {
    let live=true, running=false, pending=false, forceCheck=false, seenEpoch=-1;
    let nextRead=0, nextTrust=0, trust: Problem | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll=async()=>{
      timer=null; if(!live||running)return;
      const queriedEpoch=latestEpoch.current;seenEpoch=queriedEpoch;running=true;pending=false;
      const check=forceCheck||Date.now()>=nextTrust;forceCheck=false;
      const refusalAtStart=refusedSend.current;
      const [read, verified]=await Promise.allSettled([
        session.messages(roomId,includeRecovered),
        check ? session.preflight(roomId) : Promise.resolve(),
      ]);
      if(!live)return;
      if(check){nextTrust=Date.now()+15_000;trust=verified.status==="fulfilled"?null:describeError(verified.reason);}
      if (refusalAtStart && refusedSend.current === refusalAtStart && check && !trust && read.status === "fulfilled") {
        refusedSend.current = null;
        setSendError(null);
      }
      setSnapshot({epoch:queriedEpoch,includeRecovered,messages:read.status==="fulfilled"?read.value:[],problem:refusedSend.current?.problem ?? (read.status==="rejected"?describeError(read.reason):trust)});
      running=false;nextRead=Date.now()+4_000;
      if(pending)queue(forceCheck);
    };
    const queue=(force=false)=>{
      if(!live)return;
      if(!force && seenEpoch===latestEpoch.current)return;
      pending=true;if(force){forceCheck=true;nextRead=0;if(timer!==null){clearTimeout(timer);timer=null;}}
      if(running||timer!==null)return;
      const wait=Math.max(0,nextRead-Date.now());
      if(!wait)void poll();else timer=setTimeout(()=>void poll(),wait);
    };
    schedule.current=queue;queue(true);
    return ()=>{live=false;if(timer!==null)clearTimeout(timer);schedule.current=()=>undefined;};
  }, [session,roomId,includeRecovered]);
  useEffect(()=>{schedule.current();},[epoch]);
  const current=snapshot?.includeRecovered===includeRecovered?snapshot:null;
  const ready=!!current&&!current.problem;
  // Withhold old results immediately on new sync evidence. The SDK independently
  // authenticates each displayed event; receiving does not require the room to
  // be currently eligible for a new outbound group message.
  const history=current?.epoch===epoch ? current.messages : [];
  const send = async (event: FormEvent) => {
    event.preventDefault(); if (!ready || busy || sendLock.current || (!draft.trim() && !file) || (file && draft.trim())) return;
    sendLock.current = true; setSending(true); setSendError(null);
    try {
      // The adapter enforces a fresh, uncached send policy; the UI is not an authorization boundary.
      if (!alive.current || !isCurrent()) return;
      if (file) await session.sendAttachment(roomId, file); else await session.sendText(roomId, draft.trim());
      if (alive.current) {setDraft(""); setFile(null); if(fileInput.current)fileInput.current.value=""; refresh();}
    } catch (reason) { if (alive.current) {const error=describeError(reason);refusedSend.current={problem:error};setSendError(error);setSnapshot(old=>old?{...old,problem:error}:old);refresh();} }
    finally {if (alive.current) {sendLock.current = false; setSending(false);}}
  };
  return <section className="si-card si-stack" aria-label={name}>
    <p role="status" className="si-status">{ready ? <ShieldCheck aria-hidden="true"/> : <ShieldAlert aria-hidden="true"/>}{!current ? c.checking : current.problem ? c[current.problem] : c.ready}</p>
    {!ready && peers?.length>0 && <div className="si-actions">{peers.map(id=><button type="button" key={id} disabled={busy} onClick={()=>verify(id)}>{c.verify} · <bdi>{id}</bdi></button>)}</div>}
    {current?.problem && <button type="button" disabled={busy} onClick={()=>schedule.current(true)}>{c.retry}</button>}
    <label className="si-recovered-toggle"><input type="checkbox" checked={includeRecovered} onChange={e=>setIncludeRecovered(e.target.checked)} />{c.showRecovered}</label>
    {current && (history.length ? <ol className="si-timeline">{history.filter(m=>includeRecovered || !m.recovered).map(m => <li key={m.id} data-own={m.sender === session.userId}><small><bdi>{m.sender}</bdi></small>{m.recovered && <strong className="si-recovered-label">{c.unverifiedSender}</strong>}{m.body && <p dir="auto">{m.body}</p>}{!m.recovered && m.attachment && <button type="button" disabled={busy||downloadBusy} onClick={async()=>{
      if(downloading.current || !isCurrent() || !m.attachment)return;downloading.current=true;setDownloadBusy(true);setSendError(null);
      try{if(!alive.current||!isCurrent())return;const data=await session.downloadAttachment(roomId,m.id);if(alive.current&&isCurrent())downloadPrivateBlob(data,m.attachment.name);}
      catch(reason){if(alive.current)setSendError(describeError(reason));}finally{downloading.current=false;if(alive.current)setDownloadBusy(false);}
    }}>{c.downloadFile} · <bdi>{m.attachment.name}</bdi> <small>{new Intl.NumberFormat(language,{style:"unit",unit:"kilobyte",maximumFractionDigits:1}).format(m.attachment.size/1000)}</small></button>}</li>)}</ol> : current.epoch===epoch && ready ? <p>{c.noMessages}</p> : null)}
    <form className="si-stack" onSubmit={send}><label>{c.write}<textarea value={draft} onChange={e => setDraft(e.target.value)} maxLength={4000} autoComplete="off" spellCheck={false} disabled={!ready || sending || !!file} rows={2} /></label>
      <label className="si-file">{c.attachment}<input type="file" ref={fileInput} disabled={!ready||sending||!!draft.trim()} onChange={e=>{const picked=e.target.files?.[0]??null;
        if(picked && (!picked.size || picked.size>8*1024*1024)){e.target.value="";setFile(null);setFileError(true);return;}setFileError(false);setFile(picked);
      }}/></label>
      {file && <div className="si-actions"><bdi>{file.name}</bdi><button type="button" disabled={sending} onClick={()=>{setFile(null);if(fileInput.current)fileInput.current.value="";}}>{c.cancel}</button></div>}
      {fileError && <p role="alert">{c.sizeError}</p>}
      <button className="si-primary" disabled={!ready || (!draft.trim() && !file) || sending || busy}>{c.send}</button></form>
    {sendError && <p role="alert">{c[sendError]}</p>}
  </section>;
}
