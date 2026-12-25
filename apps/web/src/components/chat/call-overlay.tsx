import { Button } from "@blabber/ui/components/button";
import { Ellipsis, Mic, MicOff, MonitorUp, Phone, PhoneOff, PictureInPicture2, Video, VideoOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FullscreenToggleButton, useFullscreen } from "@/components/fullscreen-overlay";
import { UserAvatar } from "@/components/user-avatar";
import { formatDuration } from "@/lib/chat-ui";
import { useI18n } from "@/lib/i18n";
import { subscribeViewer } from "@/lib/viewer-cache";

import { chatClient, isCurrentChatViewer, START_CALL_EVENT, useChatEvents, type ChatEvent } from "./chat-api";

type CallState = {
  phase: "outgoing" | "incoming" | "connecting" | "active";
  callId: string | null;
  conversationId: string | null;
  kind: "audio" | "video";
  name: string;
};

type Signal = { id: string; type: string; payload: unknown; senderId?: string };

function parsePayload(payload: unknown): Record<string, unknown> {
  if (typeof payload === "string") {
    try {
      return JSON.parse(payload) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  return (payload ?? {}) as Record<string, unknown>;
}

/**
 * 1:1 WebRTC calls. Signaling goes through trpc.chat.signal /
 * pollSignals, with SSE "call-signal" / "incoming-call" events as the
 * fast path. Mounted once by the app shell.
 */
export function CallHost({ myId }: { myId?: string }) {
  const { t } = useI18n();
  const [call, setCall] = useState<CallState | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [sharing, setSharing] = useState(false);
  const generation = useRef(0);
  const ownerLifetime = useRef(0);
  const accepting = useRef(false);
  const [answering, setAnswering] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const callRef = useRef<CallState | null>(null);
  const fullscreen = useFullscreen();
  const seenSignals = useRef(new Set<string>());
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const lastSignalId = useRef<string | undefined>(undefined);
  const pollInFlight = useRef<string | null>(null);
  callRef.current = call;
  const fullscreenActive = fullscreen.isFullscreen;
  const exitFullscreen = fullscreen.exit;
  useEffect(() => {
    if (!call && fullscreenActive) void exitFullscreen();
  }, [call, fullscreenActive, exitFullscreen]);

  const cleanup = useCallback(() => {
    generation.current += 1;
    accepting.current = false;
    setAnswering(false);
    const peer = pcRef.current;
    pcRef.current = null;
    peer?.close();
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    screenStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    screenStreamRef.current = null;
    seenSignals.current.clear();
    pendingIce.current = [];
    lastSignalId.current = undefined;
    pollInFlight.current = null;
    callRef.current = null;
    setMuted(false);
    setCameraOff(false);
    setSharing(false);
    setSeconds(0);
    setCall(null);
  }, []);

  useEffect(() => {
    // Don't wait for React to commit the new viewer before closing a live
    // microphone or invalidating a pending browser permission prompt.
    const unwatch = subscribeViewer(() => {
      if (!isCurrentChatViewer(myId)) {
        ownerLifetime.current++;
        cleanup();
      }
    });
    return () => { unwatch(); ownerLifetime.current++; cleanup(); };
  }, [cleanup, myId]);

  const sendSignal = useCallback(async (type: string, payload: unknown) => {
    const callId = callRef.current?.callId;
    if (!callId || !isCurrentChatViewer(myId)) return;
    try {
      await chatClient.signal.mutate({ callId, type, payload });
    } catch {
      // A lost ICE candidate is recoverable; offer/answer failures
      // surface as a stuck "connecting" state the user can hang up.
    }
  }, [myId]);

  const handleSignal = useCallback(
    async (signal: Signal, callId: string) => {
      const current = callRef.current;
      if (!isCurrentChatViewer(myId) || !current || current.callId !== callId || seenSignals.current.has(signal.id)) return;
      // While ringing, don't advance the signal cursor past the persisted
      // offer/ICE before the callee has accepted and created a peer. Accept
      // reads them back in order. Cancellation must still arrive immediately.
      if (current.phase === "incoming" && signal.type !== "hangup" && signal.type !== "reject") return;
      if (myId && signal.senderId === myId) {
        seenSignals.current.add(signal.id);
        lastSignalId.current = signal.id;
        return;
      }
      seenSignals.current.add(signal.id);
      const payload = parsePayload(signal.payload);
      const pc = pcRef.current;
      try {
        if (signal.type === "hangup" || signal.type === "reject") {
          toast.info(t("chat.callEnded"));
          cleanup();
        } else if (signal.type === "offer" && pc && current.phase !== "outgoing") {
          await pc.setRemoteDescription({ type: "offer", sdp: String(payload.sdp ?? "") });
          for (const candidate of pendingIce.current) await pc.addIceCandidate(candidate);
          pendingIce.current = [];
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (pcRef.current === pc && callRef.current?.callId === callId) {
            await sendSignal("answer", { sdp: answer.sdp });
          }
        } else if (signal.type === "answer" && pc && current.phase === "outgoing") {
          await pc.setRemoteDescription({ type: "answer", sdp: String(payload.sdp ?? "") });
          for (const candidate of pendingIce.current) await pc.addIceCandidate(candidate);
          pendingIce.current = [];
          setCall((c) => c?.callId === callId && c.phase === "outgoing"
            ? { ...c, phase: "connecting" } : c);
        } else if (signal.type === "ice") {
          const candidate = payload as RTCIceCandidateInit;
          if (pc?.remoteDescription) await pc.addIceCandidate(candidate);
          else pendingIce.current.push(candidate);
        }
      } catch {
        if (!isCurrentChatViewer(myId) || callRef.current?.callId !== callId) return;
        toast.error(t("chat.callFailed"));
        cleanup();
      }
    },
    [cleanup, myId, sendSignal, t],
  );

  const setupPeer = useCallback(
    async (kind: "audio" | "video", attempt: number) => {
      if (!isCurrentChatViewer(myId)) return null;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === "video",
      });
      if (attempt !== generation.current || !isCurrentChatViewer(myId)) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
      localStreamRef.current = stream;
      let iceServers: RTCIceServer[] = [];
      try {
        const result = await chatClient.iceServers.query();
        iceServers = (result?.iceServers ?? []) as RTCIceServer[];
      } catch {
        iceServers = [];
      }
      if (attempt !== generation.current || !isCurrentChatViewer(myId)) {
        // An identity change also triggers cleanup; do not retain tracks
        // if a permission grant resolved between the notification and this await.
        if (localStreamRef.current === stream) {
          stream.getTracks().forEach(track => track.stop());
          localStreamRef.current = null;
        }
        return null;
      }
      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;
      for (const track of stream.getTracks()) pc.addTrack(track, stream);
      pc.ontrack = (event) => {
        if (!isCurrentChatViewer(myId) || pcRef.current !== pc) return;
        const [remote] = event.streams;
        if (remoteVideoRef.current && remote) remoteVideoRef.current.srcObject = remote;
      };
      pc.onicecandidate = (event) => {
        if (pcRef.current === pc && event.candidate) void sendSignal("ice", event.candidate.toJSON());
      };
      pc.onconnectionstatechange = () => {
        if (!isCurrentChatViewer(myId) || pcRef.current !== pc) return;
        if (pc.connectionState === "connected") {
          setCall((c) => (c ? { ...c, phase: "active" } : c));
        } else if (pc.connectionState === "failed") {
          toast.error(t("chat.callFailed"));
          cleanup();
        }
      };
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      return pc;
    },
    [cleanup, myId, sendSignal, t],
  );

  const startOutgoing = useCallback(
    async (conversationId: string, kind: "audio" | "video", name: string) => {
      if (callRef.current || !isCurrentChatViewer(myId)) return;
      const attempt = ++generation.current;
      const lifetime = ownerLifetime.current;
      callRef.current = { phase: "outgoing", callId: null, conversationId, kind, name };
      setCall(callRef.current);
      try {
        const pc = await setupPeer(kind, attempt);
        if (!pc || attempt !== generation.current || !isCurrentChatViewer(myId)) return;
        const { callId } = await chatClient.startCall.mutate({ conversationId, kind });
        if (ownerLifetime.current !== lifetime || !isCurrentChatViewer(myId)) return;
        if (attempt !== generation.current) {
          // The local call ended while its server ID was being allocated.
          void chatClient.signal.mutate({ callId, type: "hangup", payload: {} }).catch(() => undefined);
          return;
        }
        callRef.current = { phase: "outgoing", callId, conversationId, kind, name };
        setCall(callRef.current);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (attempt === generation.current) await sendSignal("offer", { sdp: offer.sdp });
      } catch {
        if (attempt !== generation.current || !isCurrentChatViewer(myId)) return;
        toast.error(t("chat.cameraDenied"));
        cleanup();
      }
    },
    [cleanup, myId, sendSignal, setupPeer, t],
  );

  useEffect(() => {
    function onStart(event: Event) {
      const detail = (event as CustomEvent).detail as {
        ownerId?: string;
        conversationId: string;
        kind: "audio" | "video";
        name: string;
      };
      if (!isCurrentChatViewer(myId) || detail?.ownerId !== myId ||
          typeof detail.conversationId !== "string" || !detail.conversationId ||
          (detail.kind !== "audio" && detail.kind !== "video") || typeof detail.name !== "string") return;
      void startOutgoing(detail.conversationId, detail.kind, detail.name);
    }
    window.addEventListener(START_CALL_EVENT, onStart);
    return () => window.removeEventListener(START_CALL_EVENT, onStart);
  }, [myId, startOutgoing]);

  useChatEvents((event: ChatEvent) => {
    if (!isCurrentChatViewer(myId)) return;
    if (event.type === "incoming-call" && !callRef.current && event.callId) {
      const incoming: CallState = {
        phase: "incoming",
        callId: event.callId,
        conversationId: event.conversationId ?? null,
        kind: event.payload?.kind === "video" || event.kind === "video" ? "video" : "audio",
        name: event.callerName ?? event.from?.name ?? event.name ?? "",
      };
      callRef.current = incoming;
      setCall(incoming);
      // The event carries no display name; resolve it from the DM.
      if (!incoming.name && incoming.conversationId) {
        void chatClient.getConversation
          .query({ conversationId: incoming.conversationId })
          .then((conversation: { name?: string | null }) => {
            if (isCurrentChatViewer(myId) && conversation.name) {
              setCall((current) =>
                current?.callId === incoming.callId ? { ...current, name: conversation.name! } : current,
              );
            }
          })
          .catch(() => undefined);
      }
    } else if (event.type === "call-signal" && event.callId && event.callId === callRef.current?.callId) {
      void handleSignal({
        id: String(event.payload?.signalId ?? `${event.payload?.signalType}-${Date.now()}`),
        type: String(event.payload?.signalType ?? ""),
        payload: event.payload?.data,
        senderId: event.userId,
      }, event.callId);
    }
  }, myId);

  // Only an ordered polling response advances the cursor. A newer
  // SSE frame can arrive before an older frame and cannot cover that gap.
  const pollSignals = useCallback(async (callId: string) => {
    if (!isCurrentChatViewer(myId) || pollInFlight.current === callId || callRef.current?.callId !== callId) return;
    pollInFlight.current = callId;
    try {
      const result = await chatClient.pollSignals.query({ callId, sinceId: lastSignalId.current });
      const items = (result?.items ?? []) as (Signal & { fromUserId?: string })[];
      for (const signal of items) {
        if (!isCurrentChatViewer(myId) || callRef.current?.callId !== callId) return;
        await handleSignal({ ...signal, senderId: signal.fromUserId }, callId);
        if (!isCurrentChatViewer(myId) || callRef.current?.callId !== callId) return;
        lastSignalId.current = signal.id;
      }
    } finally {
      if (pollInFlight.current === callId) pollInFlight.current = null;
    }
  }, [handleSignal, myId]);

  useEffect(() => {
    const callId = call?.callId;
    if (!callId || call.phase === "incoming") return;
    const run = () => { void pollSignals(callId).catch(() => undefined); };
    run();
    const timer = window.setInterval(run, 1500);
    return () => window.clearInterval(timer);
  }, [call?.callId, call?.phase, pollSignals]);

  useEffect(() => {
    if (call?.phase !== "active") return;
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [call?.phase]);

  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
  }, [call?.phase]);

  if (!call || !isCurrentChatViewer(myId)) return null;

  async function accept() {
    if (!isCurrentChatViewer(myId) || !call || call.phase !== "incoming" || accepting.current) return;
    const attempt = ++generation.current;
    accepting.current = true;
    setAnswering(true);
    try {
      const pc = await setupPeer(call.kind, attempt);
      if (!pc || attempt !== generation.current || !isCurrentChatViewer(myId)) return;
      setCall({ ...call, phase: "connecting" });
      callRef.current = { ...call, phase: "connecting" };
      // The poll effect immediately replays the persisted offer.
    } catch {
      if (attempt !== generation.current || !isCurrentChatViewer(myId)) return;
      toast.error(t("chat.cameraDenied"));
      cleanup();
    } finally {
      if (attempt === generation.current) {
        accepting.current = false;
        setAnswering(false);
      }
    }
  }

  async function hangup() {
    const sent = sendSignal(call?.phase === "incoming" ? "reject" : "hangup", {});
    cleanup();
    await sent;
  }

  function toggleMute() {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (track) track.enabled = muted;
    setMuted((value) => !value);
  }

  function toggleCamera() {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (track) track.enabled = cameraOff;
    setCameraOff((value) => !value);
  }

  async function toggleShare() {
    const pc = pcRef.current;
    if (!isCurrentChatViewer(myId) || !pc) return;
    const sender = pc.getSenders().find((s) => s.track?.kind === "video");
    try {
      if (sharing) {
        screenStreamRef.current?.getTracks().forEach((track) => track.stop());
        screenStreamRef.current = null;
        const camera = localStreamRef.current?.getVideoTracks()[0] ?? null;
        if (sender) await sender.replaceTrack(camera);
        if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
        setSharing(false);
      } else {
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
        if (!isCurrentChatViewer(myId) || pcRef.current !== pc) { screen.getTracks().forEach((item) => item.stop()); return; }
        screenStreamRef.current = screen;
        const [track] = screen.getVideoTracks();
        if (sender && track) {
          await sender.replaceTrack(track);
        } else if (track) {
          pc.addTrack(track, screen);
        }
        if (!isCurrentChatViewer(myId) || pcRef.current !== pc) return;
        if (localVideoRef.current) localVideoRef.current.srcObject = screen;
        track?.addEventListener("ended", () => {
          if (!isCurrentChatViewer(myId) || pcRef.current !== pc || screenStreamRef.current !== screen) return;
          screenStreamRef.current = null;
          const camera = localStreamRef.current?.getVideoTracks()[0] ?? null;
          const currentSender = pc.getSenders().find((item) => item.track === track);
          if (currentSender) void currentSender.replaceTrack(camera).catch(() => undefined);
          if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
          setSharing(false);
        });
        setSharing(true);
      }
    } catch {
      toast.error(t("chat.callFailed"));
    }
  }

  async function togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await remoteVideoRef.current?.requestPictureInPicture();
    } catch {
      toast.error(t("chat.callFailed"));
    }
  }

  const callerName = call.name || t("contentUi.unknownCaller");
  const statusText =
    call.phase === "incoming"
      ? t("chat.incomingFrom", { name: callerName })
      : call.phase === "outgoing"
        ? t("chat.calling", { name: callerName })
        : call.phase === "connecting"
          ? t("chat.callConnecting")
          : t("chat.callInProgress");

  const controlButton =
    "flex min-h-12 min-w-12 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";

  return (
    <div
      ref={fullscreen.ref}
      className={`fixed inset-0 z-(--layer-call) flex items-center justify-center overflow-y-auto overscroll-contain bg-black/60 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${fullscreen.isFullscreen ? "h-dvh w-full bg-black p-0" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={call.phase === "incoming" ? t("chat.incomingCall") : t(call.kind === "video" ? "chat.videoCall" : "chat.audioCall")}
    >
      <div className={fullscreen.isFullscreen ? "flex h-full w-full flex-col justify-center overflow-y-auto overscroll-contain bg-card p-5" : "max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card shadow-(--shadow-dialog) p-5"}>
        <div className="relative overflow-hidden rounded-2xl bg-muted">
          <video ref={remoteVideoRef} autoPlay playsInline className="aspect-video w-full object-cover" aria-label={callerName} />
          {call.kind === "audio" && (
            <div className="absolute inset-0 flex items-center justify-center">
              <UserAvatar name={callerName} size="lg" />
            </div>
          )}
          {call.kind === "video" && (
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="absolute right-3 bottom-3 aspect-video w-24 max-w-[40%] rounded-xl border border-border object-cover sm:w-28"
              aria-label={t("common.you")}
            />
          )}
        </div>
        <header className="mt-4 flex flex-wrap items-baseline justify-center gap-2">
          <h2 className="text-center text-xl font-semibold wrap-anywhere">{callerName}</h2>
          {call.phase === "active" && <time role="timer" aria-live="off" className="rounded-full bg-muted px-2 py-1 text-xs tabular-nums text-muted-foreground">{formatDuration(seconds)}</time>}
        </header>
        <p className="mt-1 text-center text-sm text-muted-foreground" role="status">
          {statusText}
        </p>
        <div className="sticky bottom-0 mt-5 flex flex-wrap items-center justify-center gap-2 bg-card py-2">
          {call.phase === "incoming" ? (
            <>
              <Button type="button" className="min-h-12 rounded-full px-5" disabled={answering} onClick={() => void accept()}>
                <Phone className="size-5" aria-hidden="true" /> {t("chat.acceptCall")}
              </Button>
              <Button type="button" variant="destructive" className="min-h-12 rounded-full px-5" aria-label={t("chat.rejectCall")} onClick={() => void hangup()}>
                <PhoneOff className="size-5" aria-hidden="true" /> {t("chat.rejectCall")}
              </Button>
            </>
          ) : (
            <>
              <button type="button" aria-label={muted ? t("chat.unmuteMic") : t("chat.muteMic")} aria-pressed={muted} className={controlButton} onClick={toggleMute}>
                {muted ? <MicOff className="size-5" aria-hidden="true" /> : <Mic className="size-5" aria-hidden="true" />}
              </button>
              {call.kind === "video" && (
                <>
                  <button type="button" aria-label={cameraOff ? t("chat.cameraOn") : t("chat.cameraOff")} aria-pressed={cameraOff} className={controlButton} onClick={toggleCamera}>
                    {cameraOff ? <VideoOff className="size-5" aria-hidden="true" /> : <Video className="size-5" aria-hidden="true" />}
                  </button>
                  <button type="button" aria-label={sharing ? t("chat.stopSharing") : t("chat.shareScreen")} aria-pressed={sharing} className={controlButton} onClick={() => void toggleShare()}>
                    <MonitorUp className="size-5" aria-hidden="true" />
                  </button>

                </>
              )}
              <details className="relative">
                <summary aria-label={t("nav.more")} className={controlButton + " list-none [&::-webkit-details-marker]:hidden"}>
                  <Ellipsis className="size-5" aria-hidden="true" />
                </summary>
                <div className="absolute bottom-full end-0 z-10 mb-2 flex gap-1 rounded-xl border border-border bg-card p-1 shadow-(--shadow-popover)">
                {call.kind === "video" && document.pictureInPictureEnabled && (
                  <button type="button" aria-label={t("chat.pip")} className={controlButton} onClick={() => void togglePip()}>
                    <PictureInPicture2 className="size-5" aria-hidden="true" />
                  </button>
                )}
                <FullscreenToggleButton
                isFullscreen={fullscreen.isFullscreen}
                onToggle={() => void fullscreen.toggle()}
                enterLabel={t("chat.fullscreen")}
                exitLabel={t("chat.exitFullscreen")}
                className={controlButton}
              />
                </div>
              </details>
              <Button type="button" variant="destructive" className="min-h-12 rounded-full px-5" aria-label={t("chat.hangup")} onClick={() => void hangup()}>
                <PhoneOff className="size-5" aria-hidden="true" /> {t("chat.hangup")}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
