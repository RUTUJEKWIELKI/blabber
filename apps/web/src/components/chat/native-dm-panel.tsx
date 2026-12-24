import { useEffect, useRef, useState } from "react";
import { Button } from "@blabber/ui/components/button";
import { useI18n } from "@/lib/i18n";
import { nativeDmCopy, nativeDmRestartCopy } from "@/lib/i18n/native-dm";
import { sameGeneration } from "@/lib/e2ee/native-dm-generation";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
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
    };
  }, []);
  async function run(action: NativeDmAction) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setFailed(false);
    if (action.kind === "request") setText("");
    setSnapshot((prev) =>
      prev ? { ...prev, canSend: false, messages: [] } : prev,
    );
    try {
      const next = await nativeDm(ownerId, conversationId, action);
      if (!active.current) return;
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
      if (active.current) {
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
      if (active.current) setBusy(false);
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
                    <span className="max-w-[85%] whitespace-pre-wrap break-words rounded-xl bg-muted p-3 text-sm">
                      {message.text}
                    </span>
                  </li>
                ))}
              </ol>
              {!snapshot.messages.length && (
                <p className="text-sm text-muted-foreground">
                  {inbox.noMessages}
                </p>
              )}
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
                <Button type="submit" disabled={busy || !text.trim()}>
                  {inbox.send}
                </Button>
              </form>
            </section>
          )}
        </>
      )}
    </section>
  );
}
