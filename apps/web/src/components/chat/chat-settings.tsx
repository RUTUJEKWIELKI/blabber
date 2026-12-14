import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Archive, ArchiveRestore, Bell, BellOff, Copy, LogOut, Pin, PinOff, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { UserAvatar } from "@/components/user-avatar";
import { DISAPPEARING_OPTIONS, MUTE_OPTIONS, isModeratorRole, muteUntilIso } from "@/lib/chat-ui";
import { formatDateTime } from "@/lib/format";
import { useI18n, type MessageKey } from "@/lib/i18n";

import { chat, type ConversationDetail } from "./chat-api";
import { PushSettings, QrInvite } from "./etap1-panels";

const WALLPAPERS = ["", "paper", "green", "clay", "ink", "dots"] as const;
const WALLPAPER_CLASSES: Record<string, string> = {
  paper: "bg-accent",
  green: "bg-primary/15",
  clay: "bg-[#9A3B1E]/15",
  ink: "bg-foreground/10",
  dots: "bg-[radial-gradient(var(--primary)_1.5px,transparent_1.5px)] bg-[length:16px_16px] bg-accent/50",
};
export function wallpaperClass(wallpaper: string | null | undefined): string {
  return (wallpaper && WALLPAPER_CLASSES[wallpaper]) || "";
}

const COLORS = ["", "green", "clay", "ink", "plum", "ochre"] as const;
const COLOR_SWATCH: Record<string, string> = {
  green: "bg-primary",
  clay: "bg-[#9A3B1E]",
  ink: "bg-foreground",
  plum: "bg-[#6B2D5B]",
  ochre: "bg-[#8A5F0B]",
};

const inputClass =
  "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15";
const labelClass = "block text-sm font-medium text-foreground";
const toggleRow = "flex min-h-11 items-center justify-between gap-3 text-sm";

function useInvalidate() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries();
  };
}

export function ConversationSettings({
  conversation,
  myId,
}: {
  conversation: ConversationDetail;
  myId?: string;
}) {
  const { t, tError, language } = useI18n();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const isAdmin = conversation.myRole === "owner" || conversation.myRole === "admin";
  const isOwner = conversation.myRole === "owner";
  // The API lets moderators add members and rotate invite links, but
  // only the owner changes roles and only admins remove members.
  const isModerator = isModeratorRole(conversation.myRole);
  const [nickname, setNickname] = useState(
    conversation.participants.find((p) => p.id === myId)?.nickname ?? "",
  );
  const [folder, setFolder] = useState(conversation.folder ?? "");
  const [name, setName] = useState(conversation.name ?? "");
  const [description, setDescription] = useState(conversation.description ?? "");
  const [announcement, setAnnouncement] = useState(conversation.announcement ?? "");
  const [inviteToken, setInviteToken] = useState(conversation.inviteToken ?? "");
  const [peopleQuery, setPeopleQuery] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);

  const mySettings = useMutation(
    chat.updateMySettings.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.settingsSaved"));
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const updateConversation = useMutation(
    chat.updateConversation.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.settingsSaved"));
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const createInvite = useMutation(
    chat.createInvite.mutationOptions({
      onSuccess: (result: { token: string }) => setInviteToken(result.token),
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const addMembers = useMutation(
    chat.addMembers.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.memberAdded"));
        setPeopleQuery("");
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const removeMember = useMutation(
    chat.removeMember.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.memberRemoved"));
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const setRole = useMutation(
    chat.setRole.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.roleUpdated"));
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const leave = useMutation(
    chat.leave.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.leftToast"));
        await invalidate();
        void navigate({ to: "/messages" });
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  const statsQuery = useQuery({
    ...chat.channelStats.queryOptions({ conversationId: conversation.id }),
    enabled: conversation.type === "channel" && isAdmin,
  });
  const peopleSearch = useQuery({
    // Reuses the existing people search to pick members to add.
    queryKey: ["chat-people-search", peopleQuery],
    queryFn: async () => {
      const { trpcClient } = await import("@/utils/trpc");
      return trpcClient.user.search.query({ query: peopleQuery, sort: "newest" });
    },
    enabled: peopleQuery.trim().length >= 2,
  });

  const inviteLink = inviteToken
    ? `${window.location.origin}/messages?invite=${encodeURIComponent(inviteToken)}`
    : "";

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(inviteLink);
      toast.success(t("chat.copied"));
    } catch {
      toast.error(t("chat.copyFailed"));
    }
  }

  const roleLabel = (role: string | null | undefined) =>
    role === "owner"
      ? t("chat.roleOwner")
      : role === "admin"
        ? t("chat.roleAdmin")
        : role === "subscriber"
          ? t("chat.roleSubscriber")
          : t("chat.roleMember");

  return (
    <div className="space-y-6 px-4 py-4">
      <section className="space-y-3" aria-label={t("chat.settings")}>
        <div>
          <label className={labelClass} htmlFor="chat-nickname">{t("chat.nickname")}</label>
          <div className="mt-1 flex gap-2">
            <input id="chat-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} className={inputClass} />
            <Button type="button" variant="outline" className="min-h-11 shrink-0 rounded-full font-semibold" onClick={() => mySettings.mutate({ conversationId: conversation.id, nickname: nickname.trim() || null })}>
              {t("common.save")}
            </Button>
          </div>
        </div>
        <div>
          <label className={labelClass} htmlFor="chat-folder">{t("chat.folder")}</label>
          <div className="mt-1 flex gap-2">
            <input id="chat-folder" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder={t("chat.folderPlaceholder")} className={inputClass} />
            <Button type="button" variant="outline" className="min-h-11 shrink-0 rounded-full font-semibold" onClick={() => mySettings.mutate({ conversationId: conversation.id, folder: folder.trim() || null })}>
              {t("common.save")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => mySettings.mutate({ conversationId: conversation.id, pinned: !conversation.pinned })}>
            {conversation.pinned ? <PinOff className="size-4" aria-hidden="true" /> : <Pin className="size-4" aria-hidden="true" />}
            {conversation.pinned ? t("chat.unpinConversation") : t("chat.pinConversation")}
          </Button>
          <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => mySettings.mutate({ conversationId: conversation.id, archived: !conversation.archived })}>
            {conversation.archived ? <ArchiveRestore className="size-4" aria-hidden="true" /> : <Archive className="size-4" aria-hidden="true" />}
            {conversation.archived ? t("chat.unarchive") : t("chat.archive")}
          </Button>
          {conversation.muted ? (
            <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => mySettings.mutate({ conversationId: conversation.id, mutedUntil: null })}>
              <Bell className="size-4" aria-hidden="true" /> {t("chat.unmute")}
            </Button>
          ) : (
            <span className="inline-flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 text-sm font-medium">
                <BellOff className="size-4" aria-hidden="true" /> {t("chat.mute")}
              </span>
              {MUTE_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => mySettings.mutate({ conversationId: conversation.id, mutedUntil: muteUntilIso(option.hours) })}
                  className="min-h-11 cursor-pointer rounded-xl border border-border px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {t(option.key as MessageKey)}
                </button>
              ))}
            </span>
          )}
        </div>
        <div>
          <p className={labelClass}>{t("chat.wallpaper")}</p>
          <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={t("chat.wallpaper")}>
            {WALLPAPERS.map((wallpaper) => (
              <button
                key={wallpaper || "none"}
                type="button"
                aria-pressed={(conversation.wallpaper ?? "") === wallpaper}
                aria-label={wallpaper || t("chat.wallpaperNone")}
                onClick={() => mySettings.mutate({ conversationId: conversation.id, wallpaper: wallpaper || null })}
                className={`flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border px-2 text-xs focus-visible:outline-2 focus-visible:outline-ring ${(conversation.wallpaper ?? "") === wallpaper ? "border-primary" : "border-border"} ${wallpaperClass(wallpaper)}`}
              >
                {!wallpaper && t("chat.wallpaperNone")}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className={labelClass}>{t("chat.accentColor")}</p>
          <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={t("chat.accentColor")}>
            {COLORS.map((color) => (
              <button
                key={color || "none"}
                type="button"
                aria-pressed={(conversation.color ?? "") === color}
                aria-label={color || t("chat.wallpaperNone")}
                onClick={() => mySettings.mutate({ conversationId: conversation.id, color: color || null })}
                className={`flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full border px-2 text-xs focus-visible:outline-2 focus-visible:outline-ring ${(conversation.color ?? "") === color ? "border-primary" : "border-border"}`}
              >
                {color ? <span className={`size-5 rounded-full ${COLOR_SWATCH[color]}`} aria-hidden="true" /> : t("chat.wallpaperNone")}
              </button>
            ))}
          </div>
        </div>
      </section>

      {isAdmin && conversation.type !== "dm" && (
        <section className="space-y-3 border-t border-border pt-4" aria-label={t("chat.settings")}>
          <div>
            <label className={labelClass} htmlFor="chat-name">
              {conversation.type === "channel" ? t("chat.channelName") : t("chat.groupName")}
            </label>
            <input id="chat-name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} className={`${inputClass} mt-1`} />
          </div>
          <div>
            <label className={labelClass} htmlFor="chat-description">{t("chat.description")}</label>
            <textarea id="chat-description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} rows={2} className={`${inputClass} mt-1 py-2`} />
          </div>
          <div>
            <label className={labelClass} htmlFor="chat-announcement">{t("chat.announcement")}</label>
            <textarea id="chat-announcement" value={announcement} maxLength={500} onChange={(e) => setAnnouncement(e.target.value)} placeholder={t("chat.announcementPlaceholder")} rows={2} className={`${inputClass} mt-1 py-2`} />
          </div>
          {conversation.type === "channel" && (
            <label className={toggleRow}>
              <span>{t("chat.publicChannel")}</span>
              <input
                type="checkbox"
                checked={Boolean(conversation.isPublic)}
                onChange={(e) => updateConversation.mutate({ conversationId: conversation.id, isPublic: e.target.checked })}
                className="size-5 accent-[var(--primary)]"
              />
            </label>
          )}
          <div>
            <p className={labelClass}>{t("chat.disappearing")}</p>
            <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={t("chat.disappearing")}>
              {DISAPPEARING_OPTIONS.map((option) => (
                <button
                  key={option.seconds}
                  type="button"
                  aria-pressed={(conversation.disappearingSeconds ?? 0) === option.seconds}
                  onClick={() => updateConversation.mutate({ conversationId: conversation.id, disappearingSeconds: option.seconds || null })}
                  className={`min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${(conversation.disappearingSeconds ?? 0) === option.seconds ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border text-muted-foreground"}`}
                >
                  {t(option.key as MessageKey)}
                </button>
              ))}
            </div>
          </div>
          <Button
            type="button"
            className="min-h-11 rounded-full font-semibold"
            disabled={updateConversation.isPending}
            onClick={() =>
              updateConversation.mutate({
                conversationId: conversation.id,
                name: name.trim() || undefined,
                description: description.trim() || null,
                announcement: announcement.trim() || null,
              })
            }
          >
            {t("common.save")}
          </Button>
        </section>
      )}

      {conversation.type !== "dm" && (
        <section className="border-t border-border pt-4" aria-label={t("chat.inviteLink")}>
          <h3 className="text-base font-semibold">{t("chat.inviteLink")}</h3>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("chat.inviteHint")}</p>
          {inviteLink ? (
            <div className="mt-2 space-y-2">
              <p className="rounded-xl bg-muted px-3 py-2 font-mono text-xs break-all">{inviteLink}</p>
              <p className="text-sm text-muted-foreground">
                {t("chat.inviteCode")}: <span className="font-mono font-semibold text-foreground">{inviteToken}</span>
              </p>
              <QrInvite link={inviteLink} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => void copyInvite()}>
                  <Copy className="size-4" aria-hidden="true" /> {t("chat.copyLink")}
                </Button>
                {isModerator && (
                  <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={createInvite.isPending} onClick={() => createInvite.mutate({ conversationId: conversation.id })}>
                    <RefreshCw className="size-4" aria-hidden="true" /> {t("chat.newInvite")}
                  </Button>
                )}
              </div>
            </div>
          ) : (
            isModerator && (
              <Button type="button" variant="outline" className="mt-2 min-h-11 rounded-full font-semibold" disabled={createInvite.isPending} onClick={() => createInvite.mutate({ conversationId: conversation.id })}>
                {t("chat.newInvite")}
              </Button>
            )
          )}
        </section>
      )}

      {conversation.type === "channel" && statsQuery.data && (
        <section className="border-t border-border pt-4" aria-label={t("chat.channelStats")}>
          <h3 className="text-base font-semibold">{t("chat.channelStats")}</h3>
          <dl className="mt-2 grid grid-cols-3 gap-3 text-center">
            {[
              [t("chat.subscribers", { count: statsQuery.data.subscribers ?? statsQuery.data.members ?? conversation.participants.length }), ""],
              [t("chat.statsMessages"), String(statsQuery.data.messages ?? statsQuery.data.messageCount ?? 0)],
              [t("chat.statsViews"), String(statsQuery.data.views ?? statsQuery.data.viewCount ?? 0)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-border px-2 py-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                {value && <dd className="mt-1 text-[17px] leading-6 font-semibold tabular-nums">{value}</dd>}
              </div>
            ))}
          </dl>
        </section>
      )}

      <section className="border-t border-border pt-4" aria-label={t("chat.members")}>
        <h3 className="text-base font-semibold">
          {t("chat.members")} · {t(conversation.type === "channel" ? "chat.subscribers" : "chat.members", { count: conversation.participants.length })}
        </h3>
        <ul className="mt-2 divide-y divide-border">
          {conversation.participants.map((person) => (
            <li key={person.id} className="flex min-w-0 items-center gap-3 py-2">
              <UserAvatar name={person.name} image={person.image} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">
                  {person.nickname || person.name}
                  {person.id === myId && <span className="font-normal text-muted-foreground"> ({t("common.you")})</span>}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {person.username ? `@${person.username} · ` : ""}
                  {roleLabel(person.role)}
                  {person.lastReadAt ? ` · ${t("chat.seen")} ${formatDateTime(person.lastReadAt, language)}` : ""}
                </span>
              </span>
              {isAdmin && person.id !== myId && person.role !== "owner" && (
                <span className="flex shrink-0 gap-1">
                  {isOwner && (
                    <button
                      type="button"
                      disabled={setRole.isPending}
                      onClick={() => setRole.mutate({ conversationId: conversation.id, userId: person.id, role: person.role === "admin" ? "member" : "admin" })}
                      className="min-h-11 cursor-pointer rounded-xl px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                    >
                      {person.role === "admin" ? t("chat.makeMember") : t("chat.makeAdmin")}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={t("chat.removeMember")}
                    disabled={removeMember.isPending}
                    onClick={() => removeMember.mutate({ conversationId: conversation.id, userId: person.id })}
                    className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {isModerator && conversation.type !== "dm" && (
          <div className="mt-3">
            <label className={labelClass} htmlFor="chat-add-people">{t("chat.addMembers")}</label>
            <input
              id="chat-add-people"
              value={peopleQuery}
              onChange={(e) => setPeopleQuery(e.target.value)}
              placeholder={t("chat.searchPeople")}
              className={`${inputClass} mt-1`}
            />
            <ul className="mt-1 divide-y divide-border">
              {(peopleSearch.data ?? [])
                .filter((person: { id: string }) => !conversation.participants.some((p) => p.id === person.id))
                .slice(0, 6)
                .map((person: { id: string; name: string; username: string | null; image: string | null }) => (
                  <li key={person.id} className="flex items-center gap-3 py-2">
                    <UserAvatar name={person.name} image={person.image} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{person.name}</span>
                    <button
                      type="button"
                      aria-label={t("chat.addMembers")}
                      disabled={addMembers.isPending}
                      onClick={() => addMembers.mutate({ conversationId: conversation.id, userIds: [person.id] })}
                      className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <UserPlus className="size-5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </section>

      {conversation.type !== "dm" && (
        <section className="border-t border-border pt-4">
          {confirmLeave ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="w-full text-sm font-medium">{t("chat.leaveConfirm")}</p>
              <Button type="button" variant="destructive" className="min-h-11 rounded-full font-semibold" disabled={leave.isPending} onClick={() => leave.mutate({ conversationId: conversation.id })}>
                {t("chat.leave")}
              </Button>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => setConfirmLeave(false)}>
                {t("common.cancel")}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="outline" className="min-h-11 text-destructive rounded-full font-semibold" onClick={() => setConfirmLeave(true)}>
              <LogOut className="size-4" aria-hidden="true" /> {t("chat.leave")}
            </Button>
          )}
        </section>
      )}
    </div>
  );
}

type Privacy = {
  chatWhoCanMessage?: string;
  chatWhoCanCall?: string;
  chatReadReceipts?: boolean;
  chatShowActivity?: boolean;
};

export function ChatPrivacySettings() {
  const { t, tError } = useI18n();
  const query = useQuery(chat.getChatPrivacy.queryOptions());
  const update = useMutation(
    chat.updateChatPrivacy.mutationOptions({
      onSuccess: async () => {
        toast.success(t("chat.settingsSaved"));
        await query.refetch();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const privacy = (query.data ?? {}) as Privacy;

  const audienceSelect = (label: string, value: string | undefined, field: keyof Privacy) => (
    <label className={toggleRow}>
      <span className="font-medium">{label}</span>
      <Select
        value={value ?? "everyone"}
        onChange={(e) => update.mutate({ [field]: e.target.value })}
        className="min-h-11 rounded-xl border border-border bg-card px-2 text-sm outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
      >
        <option value="everyone">{t("chat.privacyEveryone")}</option>
        <option value="following">{t("chat.privacyFollowers")}</option>
        <option value="nobody">{t("chat.privacyNobody")}</option>
      </Select>
    </label>
  );
  const toggle = (label: string, value: boolean | undefined, field: keyof Privacy) => (
    <label className={toggleRow}>
      <span className="font-medium">{label}</span>
      <input
        type="checkbox"
        checked={value ?? true}
        onChange={(e) => update.mutate({ [field]: e.target.checked })}
        className="size-5 accent-[var(--primary)]"
      />
    </label>
  );

  if (query.isPending) return <p className="px-4 py-6 text-sm text-muted-foreground" role="status">{t("common.loading")}</p>;
  if (query.isError)
    return (
      <div className="px-4 py-6 text-center">
        <p className="text-sm text-destructive" role="alert">{t("chat.loadError")}</p>
        <Button type="button" variant="outline" className="mt-3 min-h-11 rounded-full font-semibold" onClick={() => void query.refetch()}>{t("common.tryAgain")}</Button>
      </div>
    );

  return (
    <div className="divide-y divide-border px-4 py-2">
      {audienceSelect(t("chat.privacyWhoCanMessage"), privacy.chatWhoCanMessage, "chatWhoCanMessage")}
      {audienceSelect(t("chat.privacyWhoCanCall"), privacy.chatWhoCanCall, "chatWhoCanCall")}
      {toggle(t("chat.privacyReadReceipts"), privacy.chatReadReceipts, "chatReadReceipts")}
      {toggle(t("chat.privacyOnline"), privacy.chatShowActivity, "chatShowActivity")}
      <PushSettings />
    </div>
  );
}

export function CallHistory() {
  const { t, language } = useI18n();
  const query = useQuery(chat.callHistory.queryOptions());
  const items = (query.data?.items ?? query.data ?? []) as {
    id: string;
    kind: string;
    incoming?: boolean;
    missed?: boolean;
    status?: string;
    startedAt: string;
    peer?: { name: string; image: string | null } | null;
    conversationName?: string | null;
  }[];
  if (query.isPending) return <p className="px-4 py-6 text-sm text-muted-foreground" role="status">{t("common.loading")}</p>;
  if (query.isError || !items.length)
    return <p className="px-4 py-6 text-sm text-muted-foreground">{t("chat.historyEmpty")}</p>;
  return (
    <ul className="divide-y divide-border">
      {items.map((item) => {
        const name = item.peer?.name ?? item.conversationName ?? "";
        const label = item.missed
          ? t("chat.historyMissed")
          : item.incoming
            ? t("chat.historyIncoming")
            : t("chat.historyOutgoing");
        return (
          <li key={item.id} className="flex items-center gap-3 px-4 py-3">
            <UserAvatar name={name || "?"} image={item.peer?.image} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{name}</span>
              <span className="block text-xs text-muted-foreground">
                {label} · {item.kind === "video" ? t("chat.videoCall") : t("chat.audioCall")} · {formatDateTime(item.startedAt, language)}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
