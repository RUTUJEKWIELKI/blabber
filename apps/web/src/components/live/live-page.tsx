import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarClock, Globe2, Hand, LockKeyhole, Radio, UsersRound, Video } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
} from "@/components/extras/shared";
import { RoomHeading } from "@/components/room-heading";
import { UserAvatar } from "@/components/user-avatar";
import { formatDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { trpc, trpcClient } from "@/utils/trpc";

import { liveWorkspaceCopy } from "@/lib/i18n/live-workspace";

import type { DevicePrefs, IceServer, LiveRole } from "./room-stage";

// livekit-client (~590 kB chunk) loads only once a session is approved,
// not when the live page (room list) first renders.
const RoomStage = lazy(() =>
  import("./room-stage").then((m) => ({ default: m.RoomStage })),
);

type SessionKind = "live" | "broadcast" | "group_call";

type ActiveSession = {
  kind: SessionKind;
  sessionId: string;
  roomId: string | null;
  title: string;
  role: LiveRole;
  status: "waiting" | "approved" | "rejected" | "left";
  configured: boolean;
  token: string | null;
  url: string | null;
  iceServers: IceServer[];
};

type RoomItem = {
  id: string;
  sessionId: string | null;
  kind: SessionKind;
  title: string;
  host: { id: string; name: string; username: string | null; image: string | null } | null;
  isPublic: boolean;
  waitingRoom: boolean;
  participantCount: number;
  scheduledAt: string | null;
  startedAt: string | null;
  myRole: string | null;
  myStatus: string | null;
  mine: boolean;
};

type ParticipantRow = {
  user: { id: string; name: string; username: string | null; image: string | null };
  role: string;
  status: string;
  handRaised: boolean;
  requestedAt: string | null;
  joinedAt: string | null;
};

const ROLE_KEYS: Record<string, MessageKey> = {
  host: "live.host",
  speaker: "live.speaker",
  listener: "live.listener",
  broadcaster: "live.broadcaster",
  viewer: "live.viewer",
};

const DEFAULT_PREFS: DevicePrefs = {
  microphoneId: null,
  cameraId: null,
  speakerId: null,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
};

export function LivePage({ myId }: { myId?: string }) {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const [active, setActive] = useState<ActiveSession | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | "live" | "broadcast">("all");
  const [title, setTitle] = useState("");
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [isPublic, setIsPublic] = useState(true);
  const [conversationId, setConversationId] = useState("");
  const [joining, setJoining] = useState(false);
  const joinVersion = useRef(0);
  const pollInFlight = useRef(false);
  useEffect(() => () => { joinVersion.current += 1; }, []);
  const activeRef = useRef<ActiveSession | null>(null);
  activeRef.current = active;

  const status = useQuery(trpc.live.status.queryOptions());
  const rooms = useQuery({
    ...trpc.live.listRooms.queryOptions(),
    enabled: !active && status.isSuccess && status.data.configured,
    refetchInterval: active ? false : 10_000,
  });
  const prefs = useQuery(trpc.live.getDevicePrefs.queryOptions());
  const participants = useQuery({
    ...trpc.live.listParticipants.queryOptions({ sessionId: active?.sessionId }),
    enabled: Boolean(active?.sessionId),
    refetchInterval: active ? 5_000 : false,
  });

  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries();
  }, [queryClient]);

  const decide = useMutation(
    trpc.live.decideWaiting.mutationOptions({
      onSuccess: invalidate,
      onError: (error) => toast.error(tError(error, "live.actionFailed")),
    }),
  );
  const setRole = useMutation(
    trpc.live.setParticipantRole.mutationOptions({
      onSuccess: invalidate,
      onError: (error) => toast.error(tError(error, "live.actionFailed")),
    }),
  );
  const toggleWaiting = useMutation(
    trpc.live.setWaitingRoom.mutationOptions({
      onSuccess: invalidate,
      onError: (error) => toast.error(tError(error, "live.actionFailed")),
    }),
  );

  const join = useCallback(
    async (
      target:
        | { kind: "live"; roomId: string }
        | { kind: "broadcast"; sessionId: string }
        | { kind: "group_call"; conversationId: string },
      roomTitle: string,
    ) => {
      const version = ++joinVersion.current;
      setJoining(true);
      try {
        const result = await trpcClient.live.createJoinToken.mutate(target);
        // An approval obtained after leaving must never mount a media stage.
        if (version !== joinVersion.current) return;
        setActive({
          kind: result.kind,
          sessionId: result.sessionId,
          roomId: target.kind === "live" ? target.roomId : null,
          title: roomTitle,
          role: result.role,
          status: result.status,
          configured: result.configured,
          token: result.token,
          url: result.url,
          iceServers: result.iceServers as IceServer[],
        });
        await invalidate();
      } catch (error) {
        if (version === joinVersion.current) toast.error(tError(error, "live.joinFailed"));
      } finally {
        if (version === joinVersion.current) setJoining(false);
      }
    },
    [invalidate, tError],
  );

  // Waiting room: re-ask every few seconds; the same call returns a
  // token once the host approves (and "rejected" if they decline).
  useEffect(() => {
    if (!active || active.status !== "waiting") return;
    const timer = setInterval(() => {
      const current = activeRef.current;
      if (!current || current.status !== "waiting" || pollInFlight.current) return;
      if (current.kind === "live" && current.roomId) {
        pollInFlight.current = true;
        void join({ kind: "live", roomId: current.roomId }, current.title).finally(() => { pollInFlight.current = false; });
      } else if (current.kind === "broadcast") {
        pollInFlight.current = true;
        void join({ kind: "broadcast", sessionId: current.sessionId }, current.title).finally(() => { pollInFlight.current = false; });
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [active, join]);

  const leave = useCallback(async () => {
    const current = activeRef.current;
    joinVersion.current += 1;
    activeRef.current = null;
    setJoining(false);
    setActive(null);
    if (current?.sessionId) {
      await trpcClient.live.leaveSession
        .mutate({ sessionId: current.sessionId })
        .catch(() => undefined);
    }
    await invalidate();
  }, [invalidate]);

  const createRoom = async () => {
    if (!title.trim()) return;
    setJoining(true);
    try {
      const created = await trpcClient.chat.createLiveRoom.mutate({
        title: title.trim(),
        isPublic,
      });
      if (waitingRoom) {
        await trpcClient.live.setWaitingRoom.mutate({
          roomId: created.roomId,
          enabled: true,
        });
      }
      setTitle("");
      await join({ kind: "live", roomId: created.roomId }, title.trim());
    } catch (error) {
      toast.error(tError(error, "live.actionFailed"));
      setJoining(false);
    }
  };

  const startBroadcast = async () => {
    if (!title.trim()) return;
    setJoining(true);
    try {
      const result = await trpcClient.live.startBroadcast.mutate({
        title: title.trim(),
        isPublic,
        waitingRoom,
      });
      setActive({
        kind: "broadcast",
        sessionId: result.sessionId,
        roomId: null,
        title: result.title,
        role: result.role,
        status: result.status,
        configured: result.configured,
        token: result.token,
        url: result.url,
        iceServers: result.iceServers as IceServer[],
      });
      setTitle("");
      await invalidate();
    } catch (error) {
      toast.error(tError(error, "live.actionFailed"));
    } finally {
      setJoining(false);
    }
  };

  const stopActive = async () => {
    const current = activeRef.current;
    if (!current) return;
    try {
      if (current.kind === "broadcast") {
        await trpcClient.live.stopBroadcast.mutate({ sessionId: current.sessionId });
      } else if (current.kind === "live" && current.roomId) {
        await trpcClient.chat.endLiveRoom.mutate({ roomId: current.roomId });
      }
    } catch (error) {
      toast.error(tError(error, "live.actionFailed"));
      return;
    }
    await leave();
  };

  const savePrefs = useCallback(async (next: DevicePrefs) => {
    await trpcClient.live.saveDevicePrefs.mutate(next);
  }, []);

  const configured = status.data?.configured ?? false;
  // Live is only offered when the server says media is available.
  // While that is unknown, failed to load, or unavailable, the page
  // shows one honest state with actions instead of create/join
  // forms that could only fail. Diagnostics stay server-side/admin;
  // no configuration details are shown to users.
  const liveUnavailable = !active && status.isSuccess && !configured;
  const liveStatusFailed = !active && status.isError;
  const items = (rooms.data?.items ?? []) as RoomItem[];
  const shownRooms = items.filter((item) => kindFilter === "all" || item.kind === kindFilter);
  const isHost =
    active !== null &&
    (active.role === "host" || active.role === "broadcaster") &&
    active.status === "approved";
  const participantRows = (participants.data?.participants ?? []) as ParticipantRow[];
  const waitingRows = participantRows.filter((row) => row.status === "waiting");
  const approvedRows = participantRows.filter((row) => row.status === "approved");

  return (
    <section className="v3-page min-w-0">
      <RoomHeading title={t("live.title")} subtitle={t("live.subtitle")} icon={Radio} />

      {!active && status.isPending && (
        <div className="mt-6">
          <LoadingLine />
        </div>
      )}

      {(liveUnavailable || liveStatusFailed) && (
        <div className="mt-5 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-5" role="status">
          <span className="flex size-11 items-center justify-center rounded-avatar bg-accent text-primary-text">
            <Radio className="size-5" aria-hidden="true" />
          </span>
          <h2 className="mt-3 text-base font-semibold">
            {liveStatusFailed ? t("live.loadFailed") : t("live.notConfiguredTitle")}
          </h2>
          <p className="mt-1 max-w-prose text-sm leading-6 text-muted-foreground">
            {liveStatusFailed ? t("extras.loadError") : t("live.notConfiguredBody")}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 rounded-full font-semibold"
              disabled={status.isFetching}
              onClick={() => void status.refetch()}
            >
              {t("common.tryAgain")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              render={<Link to="/messages" />}
            >
              {t("live.unavailableAction")}
            </Button>
          </div>
        </div>
      )}

      {active ? (
        <div className="mt-6">
          <div className="flex flex-wrap items-start gap-3">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-avatar bg-accent text-primary-text">
              <Radio className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="wrap-anywhere text-xl font-semibold">{active.title}</h2>
              <p className="text-sm text-muted-foreground">
                {t(active.kind === "broadcast" ? "live.kindBroadcast" : active.kind === "group_call" ? "live.groupCallTitle" : "live.kindLive")}
                {" · "}
                {t(ROLE_KEYS[active.role] ?? "live.listener")}
              </p>
            </div>
            {isHost && active.kind !== "group_call" && (
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 shrink-0 rounded-full font-semibold"
                onClick={() => void stopActive()}
              >
                {active.kind === "broadcast" ? t("live.stopBroadcast") : t("live.endRoom")}
              </Button>
            )}
          </div>

          {active.status === "waiting" && (
            <div className={`${panelCls} mt-4`} role="status">
              <h3 className="text-base font-semibold">{t("live.waitingTitle")}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t("live.waitingBody")}</p>
              <Button
                type="button"
                variant="outline"
                className="mt-3 min-h-11 rounded-full font-semibold"
                onClick={() => void leave()}
              >
                {t("live.leave")}
              </Button>
            </div>
          )}

          {active.status === "rejected" && (
            <div className={`${panelCls} mt-4`} role="alert">
              <h3 className="text-base font-semibold">{t("live.rejectedTitle")}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{t("live.rejectedBody")}</p>
              <Button
                type="button"
                variant="outline"
                className="mt-3 min-h-11 rounded-full font-semibold"
                onClick={() => void leave()}
              >
                {t("live.leave")}
              </Button>
            </div>
          )}

          {active.status === "approved" && active.token && active.url && (
            <div className="mt-4">
              <Suspense fallback={<LoadingLine />}>
              <RoomStage
                key={active.sessionId}
                url={active.url}
                token={active.token}
                role={active.role}
                iceServers={active.iceServers}
                initialPrefs={(prefs.data as DevicePrefs | undefined) ?? DEFAULT_PREFS}
                onSavePrefs={savePrefs}
                onLeave={() => void leave()}
              />
              </Suspense>
            </div>
          )}

          {active.status === "approved" && (!active.token || !active.url) && (
            <div className={`${panelCls} mt-4`} role="status">
              <h3 className="text-base font-semibold">
                {t("live.notConfiguredTitle")}
              </h3>
              <p className="mt-1 max-w-prose text-sm leading-6 text-muted-foreground">
                {t("live.notConfiguredBody")}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  onClick={() => void leave()}
                >
                  {t("live.leave")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  render={<Link to="/messages" />}
                >
                  {t("live.unavailableAction")}
                </Button>
              </div>
            </div>
          )}

          {isHost && active.kind !== "group_call" && (
            <label className="mt-5 flex min-h-11 cursor-pointer items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={participants.data?.waitingRoom ?? false}
                onChange={(event) =>
                  toggleWaiting.mutate({
                    sessionId: active.sessionId,
                    enabled: event.target.checked,
                  })
                }
              />
              <span>
                <span className="font-medium">{t("live.waitingRoom")}</span>
                <span className="block text-muted-foreground">{t("live.waitingRoomHint")}</span>
              </span>
            </label>
          )}

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <section className={panelCls} aria-label={t("live.participants")}>
              <h3 className="text-base font-semibold">{t("live.participants")}</h3>
              {participants.isPending ? (
                <LoadingLine />
              ) : participants.isError ? <ErrorLine /> : approvedRows.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">{t("live.roomsEmpty")}</p>
              ) : (
                <ul className="mt-2 divide-y divide-border">
                  {approvedRows.map((row) => (
                    <li key={row.user.id} className="flex min-h-11 items-center gap-2 py-2">
                      <UserAvatar name={row.user.name} image={row.user.image} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {row.user.name}
                          {row.user.id === myId ? ` (${t("common.you")})` : ""}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {t(ROLE_KEYS[row.role] ?? "live.listener")}
                        </span>
                      </span>
                      {row.handRaised && (
                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <Hand className="size-4" aria-hidden="true" />
                          {t("live.handRaised")}
                        </span>
                      )}
                      {isHost && row.user.id !== myId && active.kind === "live" && (
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11 shrink-0 rounded-full font-semibold"
                          disabled={setRole.isPending}
                          onClick={() =>
                            setRole.mutate({
                              sessionId: active.sessionId,
                              userId: row.user.id,
                              role: row.role === "speaker" ? "listener" : "speaker",
                            })
                          }
                        >
                          {row.role === "speaker" ? t("live.makeListener") : t("live.makeSpeaker")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {isHost && (
              <section className={panelCls} aria-label={t("live.waitingTitle")}>
                <h3 className="text-base font-semibold">{t("live.waitingRoom")}</h3>
                {participants.isPending ? <LoadingLine /> : participants.isError ? <ErrorLine /> : waitingRows.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">{t("live.waitingEmpty")}</p>
                ) : (
                  <ul className="mt-2 divide-y divide-border">
                    {waitingRows.map((row) => (
                      <li key={row.user.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2">
                        <UserAvatar name={row.user.name} image={row.user.image} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {row.user.name}
                        </span>
                        <Button
                          type="button"
                          className="min-h-11 shrink-0 rounded-full font-semibold"
                          disabled={decide.isPending}
                          onClick={() =>
                            decide.mutate({
                              sessionId: active.sessionId,
                              userId: row.user.id,
                              approve: true,
                            })
                          }
                        >
                          {t("live.approve")}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11 shrink-0 rounded-full font-semibold"
                          disabled={decide.isPending}
                          onClick={() =>
                            decide.mutate({
                              sessionId: active.sessionId,
                              userId: row.user.id,
                              approve: false,
                            })
                          }
                        >
                          {t("live.reject")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </div>
      ) : status.isSuccess && configured ? (
        <>
          <div className="mt-6">
            {rooms.isPending ? (
              <LoadingLine />
            ) : rooms.isError ? (
              <div>
                <ErrorLine />
                <p className="mt-2 text-sm text-muted-foreground">{t("live.loadFailed")}</p>
                <Button
                  type="button"
                  variant="outline"
                  className="mt-3 min-h-11 rounded-full font-semibold"
                  onClick={() => void rooms.refetch()}
                >
                  {t("common.tryAgain")}
                </Button>
              </div>
            ) : items.length === 0 ? (
              <EmptyBox>{t("live.roomsEmpty")}</EmptyBox>
            ) : (
              <section aria-label={t("live.title")} className="space-y-3">
                <div role="group" aria-label={liveWorkspaceCopy(language).rooms} className="flex flex-wrap gap-1">
                  {(["all", "live", "broadcast"] as const).map((kind) => (
                    <Button type="button" key={kind} aria-pressed={kindFilter === kind}
                      variant={kindFilter === kind ? "secondary" : "ghost"}
                      className="min-h-11 rounded-full px-3" onClick={() => setKindFilter(kind)}>
                      {t(kind === "all" ? "common.all" : kind === "live" ? "live.kindLive" : "live.kindBroadcast")}
                    </Button>
                  ))}
                </div>
                {!shownRooms.length ? <EmptyBox>{t("beta5.searchNoResults")}</EmptyBox> : (
                  <ul className="grid min-w-0 gap-3 lg:grid-cols-2">
                    {shownRooms.map((item) => {
                      const Icon = item.kind === "broadcast" ? Radio : Video;
                      const scheduled = item.scheduledAt && new Date(item.scheduledAt) > new Date();
                      return (
                        <li key={item.kind + item.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-4">
                          <header className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                            <Icon className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
                            <span>{t(item.kind === "broadcast" ? "live.kindBroadcast" : "live.kindLive")}</span>
                            <span className="ms-auto flex items-center gap-1 text-xs">
                              {item.isPublic ? <Globe2 size={14} aria-hidden="true"/> : <LockKeyhole size={14} aria-hidden="true"/>}
                              {t(item.isPublic ? "live.public" : "live.private")}
                            </span>
                          </header>
                          <div>
                            <h2 className="text-xl font-semibold leading-tight wrap-anywhere">{item.title}</h2>
                            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                              {scheduled ? <CalendarClock className="size-4" aria-hidden="true"/> : null}
                              {scheduled ? t("live.scheduledFor", { date: formatDateTime(item.scheduledAt!, language) })
                                : item.startedAt ? t("live.liveNow") : null}
                              {item.waitingRoom && <span className="font-medium">{t("live.waitingRoom")}</span>}
                            </p>
                          </div>
                          {item.host && <p className="flex min-w-0 items-center gap-2 text-sm">
                            <UserAvatar name={item.host.name} image={item.host.image} size="sm"/>
                            <span className="min-w-0"><span className="block text-xs text-muted-foreground">{t("live.host")}</span>
                            <span className="block truncate font-medium">{item.host.name}</span></span>
                          </p>}
                          <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                              <UsersRound size={15} aria-hidden="true"/>{t("live.participantCount", { count: item.participantCount })}
                            </span>
                            <Button type="button" className="min-h-11 rounded-full px-4 font-semibold" disabled={joining}
                              onClick={() => void join(item.kind === "broadcast"
                                ? { kind: "broadcast", sessionId: item.id }
                                : { kind: "live", roomId: item.id }, item.title)}>
                              {item.kind === "broadcast" && !item.mine ? t("live.watch") : t("live.join")}
                            </Button>
                          </footer>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>

          <div className="mt-6 grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <section className={panelCls} aria-label={t("live.createTitle")}>
              <h2 className="text-base font-semibold">{t("live.createTitle")}</h2>
              <label className={`${labelCls} mt-3`}>
                {t("live.roomTitleLabel")}
                <input
                  className={inputCls}
                  value={title}
                  maxLength={120}
                  placeholder={t("live.roomTitlePlaceholder")}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={isPublic}
                  onChange={(event) => setIsPublic(event.target.checked)}
                />
                {t("live.public")}
              </label>
              <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-primary"
                  checked={waitingRoom}
                  onChange={(event) => setWaitingRoom(event.target.checked)}
                />
                <span>
                  <span className="font-medium">{t("live.waitingRoom")}</span>
                  <span className="block text-muted-foreground">{t("live.waitingRoomHint")}</span>
                </span>
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  type="button"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={joining || !title.trim()}
                  onClick={() => void createRoom()}
                >
                  {t("live.createRoom")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={joining || !title.trim()}
                  onClick={() => void startBroadcast()}
                >
                  {t("live.startBroadcast")}
                </Button>
              </div>
            </section>

            <details className={panelCls + " self-start"}>
              <summary className="cursor-pointer rounded-control py-2 text-base font-semibold focus-visible:outline-2 focus-visible:outline-ring">{t("live.groupCallTitle")}</summary>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {t("live.groupCallBody")}
              </p>
              <label className={`${labelCls} mt-3`}>
                {t("live.conversationIdLabel")}
                <input
                  className={inputCls}
                  value={conversationId}
                  placeholder={t("live.conversationIdPlaceholder")}
                  onChange={(event) => setConversationId(event.target.value)}
                />
              </label>
              <Button
                type="button"
                className="mt-3 min-h-11 rounded-full font-semibold"
                disabled={joining || !conversationId.trim()}
                onClick={() =>
                  void join(
                    { kind: "group_call", conversationId: conversationId.trim() },
                    t("live.groupCallTitle"),
                  )
                }
              >
                {t("live.joinGroupCall")}
              </Button>
            </details>
          </div>
        </>
      ) : null}
    </section>
  );
}
