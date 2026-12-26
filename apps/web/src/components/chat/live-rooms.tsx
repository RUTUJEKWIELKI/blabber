import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Hand, Radio, SendHorizontal } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import { formatDateTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";

import { chat, pollIntervalMs, useChatEvents, useRealtimeConnected } from "./chat-api";
import { RichText } from "@/components/rich-text";

type LiveParticipant = {
  id: string;
  name: string;
  image: string | null;
  role?: string;
  handRaised?: boolean;
};
type LiveRoom = {
  id: string;
  title: string;
  isPublic?: boolean;
  scheduledAt?: string | null;
  host?: { id: string; name: string } | null;
  listeners?: number;
  myRole?: string | null;
};
type LiveChatMessage = {
  id: string;
  content: string;
  createdAt: string;
  sender?: { id: string; name: string; image: string | null };
  user?: { id: string; name: string; image: string | null };
};

const REACTIONS = ["❤️", "👏", "🔥", "😂", "🎉"] as const;

function LiveRoomView({ room, myId }: { room: LiveRoom; myId?: string }) {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const joined = Boolean(room.myRole);
  const isHost = room.myRole === "host" || room.host?.id === myId;

  const realtimeConnected = useRealtimeConnected();
  const liveChat = useQuery({
    ...chat.liveChat.queryOptions({ roomId: room.id }),
    enabled: joined,
    refetchInterval: pollIntervalMs(realtimeConnected, 5000, 15_000),
  });
  useChatEvents((event) => {
    if (event.type === "live" || event.type === "resync") {
      void queryClient.invalidateQueries({ queryKey: [["chat"]] });
    }
  }, myId);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: [["chat"]] });
  };
  const options = {
    onSuccess: invalidate,
    onError: (error: unknown) => toast.error(tError(error)),
  };
  const join = useMutation(chat.joinLiveRoom.mutationOptions(options));
  const leave = useMutation(chat.leaveLiveRoom.mutationOptions(options));
  const end = useMutation(chat.endLiveRoom.mutationOptions(options));
  const setHand = useMutation(chat.setHand.mutationOptions(options));
  const setSpeaker = useMutation(chat.setSpeaker.mutationOptions(options));
  const react = useMutation(chat.liveReact.mutationOptions({ onError: () => undefined }));
  const sendChat = useMutation(
    chat.sendLiveChat.mutationOptions({
      onSuccess: async () => {
        setDraft("");
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  const roleLabel = (role?: string) =>
    role === "host" ? t("chat.liveHost") : role === "speaker" ? t("chat.liveSpeaker") : t("chat.liveListener");
  const messages = (liveChat.data?.items ?? []) as LiveChatMessage[];
  const participants = (liveChat.data?.participants ?? []) as LiveParticipant[];
  const myParticipant = participants.find((person) => person.id === myId);
  const count = room.listeners ?? participants.length;

  return (
    <article className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-avatar bg-accent text-primary-text">
          <Radio className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold">{room.title}</h3>
          <p className="text-xs text-muted-foreground">
            {room.scheduledAt && new Date(room.scheduledAt) > new Date()
              ? t("chat.liveScheduledFor", { date: formatDateTime(room.scheduledAt, language) })
              : t("chat.liveNow")}
            {" · "}
            {t("chat.liveParticipants", { count })}
            {room.host ? ` · ${t("chat.liveHost")}: ${room.host.name}` : ""}
          </p>
        </div>
        {!joined ? (
          <Button type="button" className="min-h-11 shrink-0 rounded-full font-semibold" disabled={join.isPending} onClick={() => join.mutate({ roomId: room.id })}>
            {t("chat.liveJoin")}
          </Button>
        ) : (
          <span className="flex shrink-0 flex-wrap gap-1">
            <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={leave.isPending} onClick={() => leave.mutate({ roomId: room.id })}>
              {t("chat.liveLeave")}
            </Button>
            {isHost && (
              <Button type="button" variant="destructive" className="min-h-11 rounded-full font-semibold" disabled={end.isPending} onClick={() => end.mutate({ roomId: room.id })}>
                {t("chat.liveEnd")}
              </Button>
            )}
          </span>
        )}
      </div>

      {joined && (
        <div className="mt-4 space-y-4">
          <p className="rounded-xl bg-accent px-3 py-2 text-sm leading-6">{t("chat.liveAudioNote")}</p>

          <ul className="divide-y divide-border" aria-label={t("chat.liveParticipants", { count })}>
            {participants.map((person) => (
              <li key={person.id} className="flex items-center gap-3 py-2">
                <UserAvatar name={person.name} image={person.image} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">
                    {person.name}
                    {person.id === myId && <span className="font-normal text-muted-foreground"> ({t("common.you")})</span>}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {roleLabel(person.role)}
                    {person.handRaised ? ` · ${t("chat.liveHandRaised")}` : ""}
                  </span>
                </span>
                {person.handRaised && <Hand className="size-5 shrink-0 text-primary-text" aria-label={t("chat.liveHandRaised")} />}
                {isHost && person.id !== myId && (
                  <button
                    type="button"
                    onClick={() =>
                      setSpeaker.mutate({
                        roomId: room.id,
                        userId: person.id,
                        role: person.role === "speaker" ? "listener" : "speaker",
                      })
                    }
                    className="min-h-11 shrink-0 cursor-pointer rounded-xl px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {person.role === "speaker" ? t("chat.liveMakeListener") : t("chat.liveMakeSpeaker")}
                  </button>
                )}
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-1">
            <Button
              type="button"
              variant={myParticipant?.handRaised ? "default" : "outline"}
              className="min-h-11 rounded-full font-semibold"
              aria-pressed={Boolean(myParticipant?.handRaised)}
              onClick={() => setHand.mutate({ roomId: room.id, raised: !myParticipant?.handRaised })}
            >
              <Hand className="size-4" aria-hidden="true" />
              {myParticipant?.handRaised ? t("chat.liveLowerHand") : t("chat.liveRaiseHand")}
            </Button>
            <span className="ml-2 flex flex-wrap gap-0.5" role="group" aria-label={t("chat.react")}>
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={t("contentUi.react", { emoji })}
                  onClick={() => react.mutate({ roomId: room.id, emoji })}
                  className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-lg hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {emoji}
                </button>
              ))}
            </span>
          </div>

          <div>
            <ul className="max-h-64 space-y-2 overflow-y-auto" aria-label={t("chat.liveChatPlaceholder")}>
              {messages.map((message) => {
                const sender = message.sender ?? message.user;
                return (
                  <li key={message.id} className="flex gap-2 text-sm">
                    <UserAvatar name={sender?.name ?? "?"} image={sender?.image} size="sm" />
                    <span className="min-w-0">
                      <span className="font-semibold">{sender?.name}</span>{" "}
                      <span className="break-words"><RichText content={message.content} mode="inline" /></span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <form
              className="mt-2 flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (draft.trim()) sendChat.mutate({ roomId: room.id, content: draft.trim() });
              }}
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={t("chat.liveChatPlaceholder")}
                aria-label={t("chat.liveChatPlaceholder")}
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
              />
              <Button type="submit" className="min-h-11 min-w-11 rounded-full font-semibold" aria-label={t("chat.send")} disabled={!draft.trim() || sendChat.isPending}>
                <SendHorizontal className="size-5" aria-hidden="true" />
              </Button>
            </form>
          </div>
        </div>
      )}
    </article>
  );
}

export function LiveRooms({ myId }: { myId?: string }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [isPublic, setIsPublic] = useState(true);
  const [scheduledAt, setScheduledAt] = useState("");
  const [showSchedule, setShowSchedule] = useState(false);

  const realtimeConnected = useRealtimeConnected();
  const roomsQuery = useQuery({
    ...chat.listLiveRooms.queryOptions(),
    refetchInterval: pollIntervalMs(realtimeConnected, 5000, 30_000),
  });
  const create = useMutation(
    chat.createLiveRoom.mutationOptions({
      onSuccess: async () => {
        setTitle("");
        setScheduledAt("");
        await queryClient.invalidateQueries();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const rooms = (roomsQuery.data?.items ?? roomsQuery.data ?? []) as LiveRoom[];

  return (
    <div className="space-y-3">
      <form
        className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          create.mutate({
            title: title.trim(),
            isPublic,
            ...(scheduledAt ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
          });
        }}
      >
        <label className="block text-sm font-medium" htmlFor="live-title">{t("chat.liveCreate")}</label>
        <input
          id="live-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("chat.liveTitlePlaceholder")}
          className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
        />
        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} className="size-5 accent-[var(--primary)]" />
            {t("chat.livePublic")}
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={showSchedule} onChange={(e) => setShowSchedule(e.target.checked)} className="size-5 accent-[var(--primary)]" />
            {t("chat.liveSchedule")}
          </label>
          {showSchedule && (
            <input
              type="datetime-local"
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              aria-label={t("chat.liveSchedule")}
              className="min-h-11 rounded-xl border border-border bg-card px-2 text-sm outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
            />
          )}
          <Button type="submit" className={cn("min-h-11", "ml-auto")} disabled={!title.trim() || create.isPending}>
            {t("chat.liveCreate")}
          </Button>
        </div>
      </form>

      {roomsQuery.isPending ? (
        <div className="space-y-3" role="status" aria-label={t("chat.loading")}>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : roomsQuery.isError ? (
        <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-8 text-center">
          <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
          <Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full font-semibold" onClick={() => void roomsQuery.refetch()}>
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : rooms.length === 0 ? (
        <p className="rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-10 text-center text-sm text-muted-foreground">
          {t("chat.liveEmpty")}
        </p>
      ) : (
        rooms.map((room) => <LiveRoomView key={room.id} room={room} myId={myId} />)
      )}
    </div>
  );
}
