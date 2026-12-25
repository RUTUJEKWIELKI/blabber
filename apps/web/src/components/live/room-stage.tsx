import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { cn } from "@blabber/ui/lib/utils";
import {
  ConnectionQuality,
  Room,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type Participant,
  type RemoteTrack,
  type TrackPublication,
} from "livekit-client";
import {
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Signal,
  Video,
  VideoOff,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { FullscreenToggleButton, useFullscreen } from "@/components/fullscreen-overlay";
import { useI18n, type MessageKey } from "@/lib/i18n";

export type LiveRole = "host" | "speaker" | "listener" | "broadcaster" | "viewer";

export type DevicePrefs = {
  microphoneId: string | null;
  cameraId: string | null;
  speakerId: string | null;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
};

export type IceServer = { urls: string[]; username?: string; credential?: string };

type Tile = {
  key: string;
  identity: string;
  name: string;
  isLocal: boolean;
  isScreen: boolean;
  isSpeaking: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  quality: ConnectionQuality;
  videoTrack: Track | null;
  audioTrack: Track | null;
};

const QUALITY_KEYS: Record<string, MessageKey> = {
  [ConnectionQuality.Excellent]: "live.qualityExcellent",
  [ConnectionQuality.Good]: "live.qualityGood",
  [ConnectionQuality.Poor]: "live.qualityPoor",
  [ConnectionQuality.Lost]: "live.qualityLost",
};

function publicationTrack(
  participant: Participant,
  source: Track.Source,
): Track | null {
  const publication: TrackPublication | undefined =
    participant.getTrackPublication(source);
  return publication?.track ?? null;
}

function tilesFromRoom(room: Room): Tile[] {
  const participants = [room.localParticipant, ...room.remoteParticipants.values()];
  const tiles: Tile[] = [];
  for (const participant of participants) {
    const base = {
      identity: participant.identity,
      name: participant.name || participant.identity,
      isLocal: participant === room.localParticipant,
      isSpeaking: participant.isSpeaking,
      micEnabled: participant.isMicrophoneEnabled,
      cameraEnabled: participant.isCameraEnabled,
      quality: participant.connectionQuality,
    };
    tiles.push({
      ...base,
      key: participant.identity,
      isScreen: false,
      videoTrack: publicationTrack(participant, Track.Source.Camera),
      audioTrack: base.isLocal
        ? null
        : publicationTrack(participant, Track.Source.Microphone),
    });
    const screen = publicationTrack(participant, Track.Source.ScreenShare);
    if (screen) {
      tiles.push({
        ...base,
        key: `${participant.identity}-screen`,
        isScreen: true,
        videoTrack: screen,
        audioTrack: base.isLocal
          ? null
          : publicationTrack(participant, Track.Source.ScreenShareAudio),
      });
    }
  }
  return tiles;
}

function ParticipantTile({ tile, speakerId }: { tile: Tile; speakerId: string | null }) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const element = videoRef.current;
    const track = tile.videoTrack;
    if (!element || !track) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [tile.videoTrack]);

  useEffect(() => {
    const element = audioRef.current;
    const track = tile.audioTrack as RemoteTrack | null;
    if (!element || !track) return;
    track.attach(element);
    return () => {
      track.detach(element);
    };
  }, [tile.audioTrack]);

  useEffect(() => {
    const element = audioRef.current as
      | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (element?.setSinkId && speakerId) {
      void element.setSinkId(speakerId).catch(() => undefined);
    }
  }, [speakerId, tile.audioTrack]);

  const label = tile.isScreen
    ? t("live.screenOf", { name: tile.name })
    : tile.isLocal
      ? `${tile.name} (${t("common.you")})`
      : tile.name;

  return (
    <figure
      className={cn(
        "relative min-w-0 overflow-hidden rounded-2xl border bg-card",
        tile.isSpeaking ? "border-primary" : "border-border",
      )}
    >
      <div className="aspect-video w-full bg-muted">
        {tile.videoTrack && (tile.cameraEnabled || tile.isScreen) ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={tile.isLocal}
            className={tile.isScreen ? "h-full w-full object-contain" : "h-full w-full object-cover"}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center px-4 text-center">
            <span aria-hidden="true" className="grid size-16 place-content-center rounded-2xl bg-card text-2xl font-semibold text-primary-text">
              {Array.from(tile.name.trim())[0]}
            </span>
          </div>
        )}
      </div>
      {!tile.isLocal && <audio ref={audioRef} autoPlay />}
      <figcaption className="flex items-center gap-2 px-3 py-2 text-sm">
        {tile.micEnabled ? (
          <Mic className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <MicOff className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {t(QUALITY_KEYS[tile.quality] ?? "live.qualityUnknown")}
        </span>
      </figcaption>
    </figure>
  );
}

type DeviceOption = { deviceId: string; label: string };

async function listDevices(): Promise<{
  microphones: DeviceOption[];
  cameras: DeviceOption[];
  speakers: DeviceOption[];
}> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return { microphones: [], cameras: [], speakers: [] };
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  const pick = (kind: MediaDeviceKind) =>
    devices
      .filter((device) => device.kind === kind && device.deviceId)
      .map((device, index) => ({ deviceId: device.deviceId, label: device.label || String(index + 1) }));
  return {
    microphones: pick("audioinput"),
    cameras: pick("videoinput"),
    speakers: pick("audiooutput"),
  };
}

export function RoomStage({
  url,
  token,
  role,
  iceServers,
  initialPrefs,
  onSavePrefs,
  onLeave,
}: {
  url: string;
  token: string;
  role: LiveRole;
  iceServers: IceServer[];
  initialPrefs: DevicePrefs;
  onSavePrefs: (prefs: DevicePrefs) => Promise<void>;
  onLeave: () => void;
}) {
  const { t, tError } = useI18n();
  const canPublish = role === "host" || role === "speaker" || role === "broadcaster";
  const roomRef = useRef<Room | null>(null);
  const fullscreen = useFullscreen();
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [connection, setConnection] = useState<"connecting" | "connected" | "disconnected">(
    "connecting",
  );
  const [quality, setQuality] = useState<ConnectionQuality>(ConnectionQuality.Unknown);
  const [micOn, setMicOn] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [prefs, setPrefs] = useState<DevicePrefs>(initialPrefs);
  const [devices, setDevices] = useState<{
    microphones: DeviceOption[];
    cameras: DeviceOption[];
    speakers: DeviceOption[];
  }>({ microphones: [], cameras: [], speakers: [] });
  const [outputUnsupported, setOutputUnsupported] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const audioOptions = useCallback(
    (current: DevicePrefs) => ({
      deviceId: current.microphoneId ?? undefined,
      noiseSuppression: current.noiseSuppression,
      echoCancellation: current.echoCancellation,
      autoGainControl: current.autoGainControl,
    }),
    [],
  );

  const refresh = useCallback(() => {
    const room = roomRef.current;
    if (!room) return;
    setTiles(tilesFromRoom(room));
    setQuality(room.localParticipant.connectionQuality);
    setMicOn(room.localParticipant.isMicrophoneEnabled);
    setCameraOn(room.localParticipant.isCameraEnabled);
    setSharing(room.localParticipant.isScreenShareEnabled);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: audioOptions(prefsRef.current),
      videoCaptureDefaults: { deviceId: prefsRef.current.cameraId ?? undefined },
    });
    roomRef.current = room;
    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ConnectionQualityChanged,
      RoomEvent.MediaDevicesChanged,
    ] as const;
    for (const event of events) room.on(event, refresh);
    room.on(RoomEvent.Connected, () => {
      if (!cancelled) { setConnection("connected"); refresh(); }
    });
    room.on(RoomEvent.Disconnected, () => {
      if (!cancelled) { setConnection("disconnected"); refresh(); }
    });

    void (async () => {
      try {
        // The SDK uses the SFU's advertised ICE servers only when the
        // caller has not supplied rtcConfig.iceServers. In particular,
        // passing our default STUN entry would discard LiveKit Cloud's
        // authenticated TURN/TLS relays. Keep the existing explicit
        // external coturn override for self-hosted SFUs, not Cloud rooms.
        const managedCloud = new URL(url).hostname.endsWith(".livekit.cloud");
        const externalTurn = !managedCloud && iceServers.some(server =>
          Boolean(server.username?.trim() && server.credential?.trim() &&
            server.urls.some(value => /^turns?:/i.test(value))),
        );
        await room.connect(url, token, externalTurn ? { rtcConfig: { iceServers } } : undefined);
        if (cancelled) { await room.disconnect(); return; }
        setConnection("connected");
        if (canPublish) {
          // Mic first, then camera; a denied camera must not kill audio.
          await room.localParticipant
            .setMicrophoneEnabled(true, audioOptions(prefsRef.current))
            .catch(() => undefined);
          if (cancelled) { await room.disconnect(); return; }
          await room.localParticipant
            .setCameraEnabled(true, {
              deviceId: prefsRef.current.cameraId ?? undefined,
            })
            .catch(() => undefined);
        }
        if (cancelled) { await room.disconnect(); return; }
        const available = await listDevices();
        if (!cancelled) { setDevices(available); refresh(); }
      } catch (error) {
        if (!cancelled) {
          setConnection("disconnected");
          toast.error(tError(error, "live.joinFailed"));
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const event of events) room.off(event, refresh);
      void room.disconnect();
      roomRef.current = null;
    };
    // Connect once per token; device changes go through switchActiveDevice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, token]);

  const toggleMic = async () => {
    const room = roomRef.current;
    if (!room) return;
    await room.localParticipant
      .setMicrophoneEnabled(!micOn, audioOptions(prefs))
      .catch((error: unknown) => toast.error(tError(error, "live.actionFailed")));
    refresh();
  };

  const toggleCamera = async () => {
    const room = roomRef.current;
    if (!room) return;
    await room.localParticipant
      .setCameraEnabled(!cameraOn, { deviceId: prefs.cameraId ?? undefined })
      .catch((error: unknown) => toast.error(tError(error, "live.actionFailed")));
    refresh();
  };

  const toggleShare = async () => {
    const room = roomRef.current;
    if (!room) return;
    await room.localParticipant
      .setScreenShareEnabled(!sharing)
      .catch((error: unknown) => toast.error(tError(error, "live.actionFailed")));
    refresh();
  };

  const switchDevice = async (
    kind: "audioinput" | "videoinput" | "audiooutput",
    deviceId: string,
  ) => {
    const next: DevicePrefs = {
      ...prefs,
      microphoneId: kind === "audioinput" ? deviceId || null : prefs.microphoneId,
      cameraId: kind === "videoinput" ? deviceId || null : prefs.cameraId,
      speakerId: kind === "audiooutput" ? deviceId || null : prefs.speakerId,
    };
    setPrefs(next);
    const room = roomRef.current;
    if (!room || !deviceId) return;
    try {
      const switched = await room.switchActiveDevice(kind, deviceId);
      if (!switched && kind === "audiooutput") setOutputUnsupported(true);
    } catch {
      if (kind === "audiooutput") setOutputUnsupported(true);
    }
    refresh();
  };

  const toggleAudioProcessing = async (
    key: "noiseSuppression" | "echoCancellation" | "autoGainControl",
    value: boolean,
  ) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    const room = roomRef.current;
    const publication = room?.localParticipant.getTrackPublication(Track.Source.Microphone);
    const track = publication?.track as LocalAudioTrack | undefined;
    if (track?.applyConstraints) {
      await track
        .applyConstraints({
          noiseSuppression: next.noiseSuppression,
          echoCancellation: next.echoCancellation,
          autoGainControl: next.autoGainControl,
        })
        .catch(() => undefined);
    }
  };

  const deviceSelect = (
    label: string,
    kind: "audioinput" | "videoinput" | "audiooutput",
    options: DeviceOption[],
    value: string | null,
  ) => (
    <label className="block text-sm font-medium">
      {label}
      <Select
        className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none"
        value={value ?? ""}
        onChange={(event) => void switchDevice(kind, event.target.value)}
      >
        <option value="">{t("live.deviceDefault")}</option>
        {options.map((option, index) => (
          <option key={option.deviceId} value={option.deviceId}>
            {/^\d+$/.test(option.label)
              ? t("live.deviceUnnamed", { index: index + 1 })
              : option.label}
          </option>
        ))}
      </Select>
    </label>
  );

  return (
    <div
      ref={fullscreen.ref}
      className={fullscreen.isFullscreen ? `${fullscreen.className} overflow-y-auto overscroll-contain bg-background p-4 pb-[max(1rem,env(safe-area-inset-bottom))]` : undefined}
    >
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm text-muted-foreground" role="status">
        <Signal className="size-4" aria-hidden="true" />
        <span>
          {connection === "connected"
            ? t("live.connected")
            : connection === "connecting"
              ? t("live.connecting")
              : t("live.disconnected")}
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {t("live.quality")}: {t(QUALITY_KEYS[quality] ?? "live.qualityUnknown")}
        </span>
        {!canPublish && (
          <>
            <span aria-hidden="true">·</span>
            <span>{role === "viewer" ? t("live.watching") : t("live.listener")}</span>
          </>
        )}
        {role === "broadcaster" && (
          <>
            <span aria-hidden="true">·</span>
            <span>{t("live.broadcasting")}</span>
          </>
        )}
      </div>

      <div className={tiles.length < 2 ? "mt-3 grid" : "mt-3 grid gap-3 sm:grid-cols-2"}>
        {tiles.map((tile) => (
          <ParticipantTile key={tile.key} tile={tile} speakerId={prefs.speakerId} />
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card p-2" role="group" aria-label={t("live.devices")}>
        {canPublish && (
          <>
            <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={connection !== "connected"} onClick={() => void toggleMic()}>
              {micOn ? <MicOff className="size-4" aria-hidden="true" /> : <Mic className="size-4" aria-hidden="true" />}
              {micOn ? t("live.mute") : t("live.unmute")}
            </Button>
            <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={connection !== "connected"} onClick={() => void toggleCamera()}>
              {cameraOn ? <VideoOff className="size-4" aria-hidden="true" /> : <Video className="size-4" aria-hidden="true" />}
              {cameraOn ? t("live.cameraOff") : t("live.cameraOn")}
            </Button>
            <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={connection !== "connected"} onClick={() => void toggleShare()}>
              <MonitorUp className="size-4" aria-hidden="true" />
              {sharing ? t("live.stopSharing") : t("live.shareScreen")}
            </Button>
          </>
        )}
        <FullscreenToggleButton
          isFullscreen={fullscreen.isFullscreen}
          onToggle={() => void fullscreen.toggle()}
          enterLabel={t("chat.fullscreen")}
          exitLabel={t("chat.exitFullscreen")}
          className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        />
        <Button type="button" variant="destructive" className="min-h-11 rounded-full font-semibold" onClick={onLeave}>
          <PhoneOff className="size-4" aria-hidden="true" />
          {t("live.leave")}
        </Button>
      </div>

      <details className="mt-5 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4">
        <summary className="min-h-11 cursor-pointer text-sm font-semibold">{t("live.devices")}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {deviceSelect(t("live.microphone"), "audioinput", devices.microphones, prefs.microphoneId)}
          {deviceSelect(t("live.camera"), "videoinput", devices.cameras, prefs.cameraId)}
          {deviceSelect(t("live.speakerOutput"), "audiooutput", devices.speakers, prefs.speakerId)}
        </div>
        {outputUnsupported && (
          <p className="mt-2 text-sm text-muted-foreground">{t("live.outputUnsupported")}</p>
        )}
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2">
          {(
            [
              ["noiseSuppression", "live.noiseSuppression"],
              ["echoCancellation", "live.echoCancellation"],
              ["autoGainControl", "live.autoGainControl"],
            ] as const
          ).map(([key, labelKey]) => (
            <label key={key} className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={prefs[key]}
                onChange={(event) => void toggleAudioProcessing(key, event.target.checked)}
              />
              {t(labelKey)}
            </label>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          className="mt-3 min-h-11 rounded-full font-semibold"
          onClick={() =>
            void onSavePrefs(prefs).then(
              () => toast.success(t("live.devicesSaved")),
              (error: unknown) => toast.error(tError(error, "live.actionFailed")),
            )
          }
        >
          {t("live.saveDevices")}
        </Button>
      </details>
    </div>
  );
}
