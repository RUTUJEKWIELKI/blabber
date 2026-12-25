import { useEffect, useRef, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { NativeHistoryArchiveEntry } from "./native-history-archive-entry";
import { nativeDmCopy, nativeDmRestartCopy } from "@/lib/i18n/native-dm";
import { sameGeneration } from "@/lib/e2ee/native-dm-generation";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import { secureRecoveryCopy } from "@/lib/i18n/secure-recovery";
import { nativeDmMediaEnabled } from "@/lib/e2ee/native-dm-config";
import { nativeAttachmentObjectUrl } from "@/lib/e2ee/native-attachments";
import { NATIVE_DM_MEDIA_MAX_BYTES } from "@/lib/e2ee/native-dm-media";
import {
  nativeDm,
  type NativeDmAction,
  type NativeDmSnapshot,
} from "@/lib/e2ee/native-dm";
export function NativeDmPanel({
  ownerId,
  conversationId,
}: {
  ownerId: string;
  conversationId: string;
}) {
  const { language, t } = useI18n();
  const copy = nativeDmCopy(language);
  const restartCopy = nativeDmRestartCopy(language);
  const inbox = secureInboxCopy(language);
  const mediaCopy=secureRecoveryCopy(language);
  const mediaEnabled=nativeDmMediaEnabled();
  const fileInput=useRef<HTMLInputElement>(null);
  const operationAbort=useRef<AbortController|null>(null);
  const objectLeases=useRef(new Set<{revoke:()=>void}>());
  const [snapshot, setSnapshot] = useState<NativeDmSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState("");
  const [compare, setCompare] = useState("");
  const [restartOpen, setRestartOpen] = useState(false);
  const [text, setText] = useState("");
  const active = useRef(true),
    working = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      operationAbort.current?.abort();
      for(const lease of objectLeases.current)lease.revoke();
      objectLeases.current.clear();
    };
  }, [ownerId,conversationId]);
  async function run(action: NativeDmAction) {
    if (working.current) return;
    working.current = true;
    const controller=new AbortController();operationAbort.current=controller;
    setBusy(true);
    setFailed(false);
    if (action.kind === "request") setText("");
    setSnapshot((prev) =>
      prev ? { ...prev, canSend: false, messages: [] } : prev,
    );
    try {
      const result = await nativeDm(ownerId,conversationId,action.kind==="sendAttachment"||action.kind==="downloadAttachment"?{...action,signal:controller.signal}:action);
      if (!active.current||controller.signal.aborted) return;
      const {download,...next}=result;
      if(download){
        // Explicit download only. Never sniff the original MIME or navigate
        // to an active file. Release the object URL on timer or unmount.
        const lease=nativeAttachmentObjectUrl(download.blob);objectLeases.current.add(lease);
        const anchor=document.createElement("a");anchor.href=lease.url;anchor.download=download.name;anchor.rel="noopener noreferrer";
        document.body.appendChild(anchor);anchor.click();anchor.remove();
        setTimeout(()=>{lease.revoke();objectLeases.current.delete(lease);},1000);
      }
      setSnapshot(next);
      const changed = !sameGeneration(
        snapshot?.status.restartFrom ?? null,
        next.status.restartFrom ?? null,
      );
      if (next.recoveredPending || action.kind === "send" || changed)
        setText("");
      if (changed || action.kind === "request") {
        setSelected("");
        setRestartOpen(false);
        setCompare("");
      }
      if (action.kind === "request" || action.kind === "consent")
        setCompare("");
    } catch (error) {
      if (active.current&&!controller.signal.aborted) {
        setFailed(true);
        if (
          error instanceof Error &&
          [
            "NATIVE_GENERATION_TRANSITION_QUARANTINED",
            "NATIVE_GENERATION_LEDGER_MISSING",
            "NATIVE_GENERATION_LEDGER_INVALID",
          ].includes(error.message)
        ) {
          setSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  canSend: false,
                  messages: [],
                  transitionPending: false,
                  transitionBlocked: true,
                  restartAllowed: false,
                }
              : prev,
          );
          setRestartOpen(false);
          setText("");
          setCompare("");
        }
      }
    } finally {
      working.current = false;
      if(operationAbort.current===controller)operationAbort.current=null;
      if (active.current&&!controller.signal.aborted) setBusy(false);
    }
  }
  const status = snapshot?.status;
  const head = status?.restartFrom ?? null;
  const pendingRequest = snapshot?.transitionPending === true;
  const needsConsent =
    status?.state === "pending" &&
    !status.consentedDeviceIds.includes(snapshot!.self.deviceId);
  const needsRequest = status?.state === "unrequested";
  const isRestart =
    snapshot?.restartAvailable === true &&
    head !== null &&
    (restartOpen || needsRequest);
  const requestMode = needsRequest || isRestart;
  const peerChoices =
    requestMode && snapshot?.restartAvailable
      ? snapshot.restartCandidates
      : (snapshot?.peers ?? []);
  const peer =
    peerChoices.find((x) => x.record.deviceId === selected) ??
    (peerChoices.length === 1 ? peerChoices[0] : undefined);
  const showRestart =
    snapshot?.restartAllowed &&
    head !== null &&
    !needsRequest &&
    !restartOpen &&
    !pendingRequest;
  return (
    <section
      className="space-y-4 rounded-xl border border-border bg-card p-4"
      aria-busy={busy}
    >
      <div className="flex flex-wrap gap-2">
        {!snapshot && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => void run({ kind: "enroll" })}
          >
            {copy.setup}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => void run({ kind: "refresh" })}
        >
          {copy.refresh}
        </Button>
      </div>
      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          {inbox.checking}
        </p>
      )}
      {(failed || snapshot?.locallyBlocked) && (
        <p
          role="alert"
          className="rounded-lg border border-border p-3 text-sm text-destructive"
        >
          {copy.blocked}
        </p>
      )}
      {snapshot && (
        <>
          <section className="space-y-2">
            <label
              htmlFor="native-self-fingerprint"
              className="text-sm font-semibold"
            >
              {copy.fingerprint}
            </label>
            <input
              id="native-self-fingerprint"
              readOnly
              value={snapshot.fingerprint}
              className="min-h-11 w-full rounded-lg border border-border bg-muted px-2 font-mono text-sm"
            />
          </section>
          {pendingRequest && (
            <p role="status" className="text-sm text-muted-foreground">
              {restartCopy.restartPending}
            </p>
          )}
          {snapshot.restartAvailable &&
            !snapshot.restartAllowed &&
            !snapshot.transitionBlocked && (
              <p role="status" className="text-sm text-muted-foreground">
                {restartCopy.restartLimit}
              </p>
            )}
          {showRestart && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || !snapshot.restartCandidates.length}
              onClick={() => {
                setRestartOpen(true);
                setSelected("");
                setCompare("");
              }}
            >
              {restartCopy.restart}
            </Button>
          )}
          {(needsConsent ||
            (requestMode &&
              (!snapshot.restartAvailable || snapshot.restartAllowed))) &&
            !pendingRequest &&
            !snapshot.transitionBlocked && (
              <section className="space-y-3">
                {isRestart && (
                  <p role="status" className="text-sm font-medium">
                    {restartCopy.restartBoundary}
                  </p>
                )}
                <p className="text-sm text-muted-foreground">{copy.compare}</p>
                {peerChoices.map(({ record }) => (
                  <label
                    key={record.deviceId}
                    className="flex min-h-11 items-center gap-2 text-sm"
                  >
                    <input
                      type="radio"
                      name="native-device"
                      checked={peer?.record.deviceId === record.deviceId}
                      onChange={() => {
                        setSelected(record.deviceId);
                        setCompare("");
                      }}
                    />
                    {record.deviceId}
                  </label>
                ))}
                {peer && (
                  <>
                    <textarea
                      aria-label={copy.compare}
                      value={compare}
                      rows={2}
                      onChange={(event) => setCompare(event.target.value)}
                      className="w-full rounded-lg border border-border bg-background p-3 font-mono text-sm"
                      autoComplete="off"
                      spellCheck={false}
                    />
                    <Button
                      type="button"
                      disabled={
                        busy || !/^[A-Za-z0-9_-]{43}$/.test(compare.trim())
                      }
                      onClick={() =>
                        void run({
                          kind: requestMode ? "request" : "consent",
                          expectedHead: head,
                          peerDeviceId: peer.record.deviceId,
                          fingerprint: compare.trim(),
                        })
                      }
                    >
                      {isRestart
                        ? restartCopy.restart
                        : requestMode
                          ? copy.request
                          : copy.agree}
                    </Button>
                  </>
                )}
                {restartOpen && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setRestartOpen(false);
                      setSelected("");
                      setCompare("");
                    }}
                  >
                    {t("common.cancel")}
                  </Button>
                )}
              </section>
            )}
          {status?.state === "invalidated" ? (
            <p role="status">{copy.invalidated}</p>
          ) : !snapshot.canSend || restartOpen || pendingRequest ? (
            <p role="status" className="text-sm text-muted-foreground">
              {inbox.waiting}
            </p>
          ) : (
            <section className="space-y-3">
              <p role="status" className="text-sm text-muted-foreground">
                {inbox.ready}
              </p>
              <ol aria-label={inbox.conversations} className="space-y-2">
                {snapshot.messages.map((message) => (
                  <li
                    key={message.seq}
                    className={
                      "flex " +
                      (message.deviceId === snapshot.self.deviceId
                        ? "justify-end"
                        : "justify-start")
                    }
                  >
                    {message.attachment ? <div className="max-w-[85%] rounded-xl bg-muted p-3 text-sm space-y-2">
                      <div className="font-medium break-all">{message.attachment.name}</div>
                      <Button type="button" variant="outline" disabled={busy||!mediaEnabled}
                        onClick={()=>void run({kind:"downloadAttachment",seq:message.seq,expectedHead:head})}>{mediaCopy.downloadFile}</Button>
                    </div> : <span className="max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-muted p-3 text-sm">
                      {message.text}
                    </span>}
                  </li>
                ))}
              </ol>
              {!snapshot.messages.length && (
                <p className="text-sm text-muted-foreground">
                  {inbox.noMessages}
                </p>
              )}
              {snapshot.locallyVerified && snapshot.messages.some(message=>!message.attachment) && head && <NativeHistoryArchiveEntry key={head.groupId} ownerId={ownerId} loadCurrentThreads={async()=>{
                const current=await nativeDm(ownerId,conversationId,{kind:"refresh"});
                if(!current.canSend||!current.locallyVerified||current.status.state!=="active"||!sameGeneration(current.status.restartFrom??null,head)||!current.messages.some(message=>!message.attachment)) throw Error("NATIVE_ARCHIVE_SNAPSHOT_CHANGED");
                return [{conversationId,generation:head.generation,groupId:head.groupId,rosterHash:head.rosterHash,messages:current.messages.filter(message=>!message.attachment).map(({seq,deviceId,text})=>({seq,deviceId,text}))}];
              }}/>}
              <form
                className="flex items-end gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy && text.trim())
                    void run({ kind: "send", text, expectedHead: head });
                }}
              >
                <textarea
                  aria-label={inbox.write}
                  placeholder={inbox.write}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-background p-3 text-sm"
                />
                {mediaEnabled&&<>
                  <input ref={fileInput} type="file" hidden onChange={event=>{
                    const file=event.target.files?.[0];event.target.value="";
                    if(!file||busy)return;
                    if(file.size<1||file.size>NATIVE_DM_MEDIA_MAX_BYTES){setFailed(true);return;}
                    void run({kind:"sendAttachment",file,expectedHead:head});
                  }}/>
                  <Button type="button" variant="outline" disabled={busy} onClick={()=>fileInput.current?.click()}>{t("chat.attach")}</Button>
                </>}
                <Button type="submit" disabled={busy || !text.trim()}>
                  {inbox.send}
                </Button>
              </form>
              {mediaEnabled&&<p className="text-xs text-muted-foreground">{new Intl.NumberFormat(language,{style:"unit",unit:"megabyte",unitDisplay:"short"}).format(3)}</p>}
            </section>
          )}
        </>
      )}
    </section>
  );
}
