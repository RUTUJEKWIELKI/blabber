import { Select } from "@blabber/ui/components/select";
import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Mail, Pin } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ArtworkCropEditor } from "@/components/artwork-crop-editor";
import {
  CONVERSATION_IMAGE_MIMES,
  encodeConversationImage,
  usePrivateImage,
  type ImageKind,
} from "@/components/chat/conversation-images";
import { inputCls, labelCls } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { conversationImageLabels } from "@/lib/i18n/conversation-images";
import { groupInviteInboxCopy } from "@/lib/i18n/group-invite-inbox";
import { spaceHubCopy } from "@/lib/i18n/space-hub-copy";
import { MAX_IMAGE_BYTES } from "@/lib/upload";
import { profileCoverStyle } from "@/lib/profile-cover";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { SpaceMark } from "./space-mark";

type Target = { viewerId: string; spaceId: string };
type Role = "owner" | "moderator" | "member" | null;
const button = "min-h-11 whitespace-normal rounded-full";
const primaryButton =
  button +
  " bg-foreground text-background hover:bg-foreground hover:underline active:bg-foreground";
function useSameViewer(viewerId: string) {
  const cache = useQueryClient();
  const actualViewer = useSyncExternalStore(
    subscribeViewer,
    () => cachedViewer(cache),
    () => undefined,
  );
  return (
    Boolean(viewerId) &&
    (actualViewer === undefined || actualViewer === viewerId)
  );
}
function useRefresh() {
  const cache = useQueryClient();
  return () =>
    Promise.all([
      cache.invalidateQueries({
        queryKey: trpc.spaceHub.invitations.pathKey(),
      }),
      cache.invalidateQueries({ queryKey: trpc.spaceHub.roster.pathKey() }),
      cache.invalidateQueries({ queryKey: trpc.extras.getSpace.pathKey() }),
      cache.invalidateQueries({ queryKey: trpc.extras.listSpaces.pathKey() }),
    ]);
}

export function SpaceInvitations({ viewerId }: { viewerId: string }) {
  const { t, language } = useI18n(),
    copy = spaceHubCopy(language),
    refresh = useRefresh();
  const allowed = useSameViewer(viewerId);
  const inbox = useQuery({
    ...trpc.spaceHub.invitations.queryOptions({ viewerId }),
    enabled: allowed,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    gcTime: 0,
    retry: false,
  });
  const respond = useMutation(
    trpc.spaceHub.respond.mutationOptions({
      onSuccess: refresh,
      onError: async () => {
        toast.error(t("error.generic"));
        await refresh();
      },
    }),
  );
  if (
    !allowed ||
    !inbox.isFetchedAfterMount ||
    !inbox.isSuccess ||
    !inbox.data.length
  )
    return null;
  return (
    <section className="space-hub-panel" aria-label={copy.invites}>
      <h2 className="space-section-title">
        <Mail size={17} aria-hidden="true" />
        {copy.invites}
      </h2>
      <p className="space-hub-hint">{copy.consent}</p>
      <ul className="space-hub-list">
        {inbox.data.map((s) => (
          <li key={s.id}>
            <div className="min-w-0 flex-1">
              <strong dir="auto">{s.name}</strong>
              <p>
                {groupInviteInboxCopy(language).inviter + ": " + s.ownerName}
              </p>
            </div>
            {(["accept", "decline"] as const).map((action) => (
              <Button
                className={button}
                key={action}
                type="button"
                size="sm"
                variant="outline"
                disabled={respond.isPending}
                onClick={() =>
                  respond.mutate({ spaceId: s.id, viewerId, action })
                }
              >
                {t(action === "accept" ? "chat.accept" : "chat.decline")}
              </Button>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SpaceArt({
  spaceId,
  viewerId,
  thumbnail = false,
}: {
  spaceId: string;
  viewerId: string;
  thumbnail?: boolean;
}) {
  const holder = useRef<HTMLSpanElement>(null);
  const allowed = useSameViewer(viewerId);
  const [visible, setVisible] = useState(!thumbnail);
  useEffect(() => {
    if (!thumbnail || !holder.current) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          watcher.disconnect();
        }
      },
      { rootMargin: "80px" },
    );
    watcher.observe(holder.current);
    return () => watcher.disconnect();
  }, [thumbnail]);
  const query = useQuery({
    ...trpc.spaceHub.art.queryOptions({
      viewerId,
      spaceId,
      avatarOnly: thumbnail,
    }),
    enabled: visible && allowed,
    staleTime: 30_000,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
  });
  const data =
    allowed && query.isSuccess && query.isFetchedAfterMount
      ? query.data
      : undefined;
  const avatar = usePrivateImage(data?.avatar, viewerId + ":" + spaceId),
    banner = usePrivateImage(data?.banner, viewerId + ":" + spaceId);
  return (
    <span
      ref={holder}
      className={thumbnail ? "space-art-stamp" : "space-art-header"}
    >
      {!thumbnail && banner && (
        <img
          className="space-banner"
          style={profileCoverStyle}
          src={banner}
          alt=""
        />
      )}
      {avatar ? (
        <img
          className={thumbnail ? "space-art-icon" : "space-art-icon is-large"}
          src={avatar}
          alt=""
        />
      ) : (
        <SpaceMark seed={spaceId} large={!thumbnail} />
      )}
    </span>
  );
}

function SpaceArtworkEditor({
  target,
  present,
}: {
  target: Target;
  present: Record<ImageKind, boolean>;
}) {
  const { t, language } = useI18n(),
    copy = spaceHubCopy(language),
    labels = conversationImageLabels(language);
  const refresh = useRefresh(),
    cache = useQueryClient();
  const [selection, setSelection] = useState<{
      kind: ImageKind;
      file: File;
    } | null>(null),
    [encoding, setEncoding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const save = useMutation(
    trpc.spaceHub.setArt.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          refresh(),
          cache.invalidateQueries({
            queryKey: trpc.spaceHub.art.queryKey(target),
          }),
        ]);
        if (mounted.current) toast.success(labels.saved);
      },
      onError: () => setErr(labels.saveError),
    }),
  );
  async function apply(kind: ImageKind, file: File | null) {
    if (save.isPending || encoding) return;
    setErr(null);
    setEncoding(true);
    try {
      const image = file ? await encodeConversationImage(file, kind) : null;
      const activeViewer = cachedViewer(cache);
      if (
        !mounted.current ||
        (activeViewer !== undefined && activeViewer !== target.viewerId)
      )
        return;
      await save.mutateAsync({ ...target, kind, image });
    } catch (e) {
      if (mounted.current)
        setErr(
          e instanceof Error && e.message === "size"
            ? labels.size
            : labels.saveError,
        );
    } finally {
      if (mounted.current) setEncoding(false);
    }
  }
  return (
    <div className="space-hub-art-editor">
      {selection && (
        <ArtworkCropEditor
          file={selection.file}
          kind={selection.kind}
          onClose={() => setSelection(null)}
          onApply={(file) => {
            setSelection(null);
            void apply(selection.kind, file);
          }}
        />
      )}
      {(["avatar", "banner"] as const).map((kind) => (
        <div key={kind}>
          <label className="space-hub-file">
            <span>
              <ImagePlus size={16} aria-hidden="true" />{" "}
              {kind === "avatar" ? copy.icon : copy.banner}
            </span>
            <input
              type="file"
              aria-label={kind === "avatar" ? copy.icon : copy.banner}
              accept={CONVERSATION_IMAGE_MIMES.join(",")}
              disabled={encoding || save.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                if (!CONVERSATION_IMAGE_MIMES.some((m) => m === file.type)) {
                  setErr(labels.format);
                  return;
                }
                if (!file.size || file.size > MAX_IMAGE_BYTES) {
                  setErr(labels.size);
                  return;
                }
                setErr(null);
                setSelection({ file, kind });
              }}
            />
          </label>
          {present[kind] && (
            <Button
              className={button}
              size="sm"
              variant="ghost"
              type="button"
              disabled={encoding || save.isPending}
              onClick={() => void apply(kind, null)}
              aria-label={
                labels.remove +
                " · " +
                (kind === "avatar" ? copy.icon : copy.banner)
              }
            >
              {labels.remove}
            </Button>
          )}
        </div>
      ))}
      {err && <p role="alert">{err}</p>}
    </div>
  );
}

export function SpaceHubControls({
  target,
  role,
  announcement,
  present,
  manage,
}: {
  target: Target;
  role: Role;
  announcement: string | null;
  present: Record<ImageKind, boolean>;
  manage: boolean;
}) {
  const { t, language } = useI18n(),
    copy = spaceHubCopy(language),
    invite = groupInviteInboxCopy(language),
    refresh = useRefresh();
  const allowed = useSameViewer(target.viewerId);
  const [text, setText] = useState<string | null>(null),
    [username, setUsername] = useState("");
  const [after, setAfter] = useState<string[]>([]),
    [confirm, setConfirm] = useState<string | null>(null);
  const error = () => toast.error(t("error.generic"));
  const roster = useQuery({
    ...trpc.spaceHub.roster.queryOptions({ ...target, after: after.at(-1) }),
    enabled: allowed && manage && role === "owner",
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const announce = useMutation(
    trpc.spaceHub.announce.mutationOptions({
      onSuccess: async () => {
        setText(null);
        await refresh();
        toast.success(copy.saved);
      },
      onError: error,
    }),
  );
  const send = useMutation(
    trpc.spaceHub.invite.mutationOptions({
      onSuccess: () => {
        setUsername("");
        toast.success(invite.delivery);
      },
      onError: error,
    }),
  );
  const withdraw = useMutation(
    trpc.spaceHub.withdraw.mutationOptions({
      onSuccess: () => {
        setUsername("");
        toast.success(copy.saved);
      },
      onError: error,
    }),
  );
  const member = useMutation(
    trpc.spaceHub.member.mutationOptions({
      onSuccess: async () => {
        setConfirm(null);
        await refresh();
      },
      onError: error,
    }),
  );
  const leave = useMutation(
    trpc.spaceHub.respond.mutationOptions({
      onSuccess: async () => {
        setConfirm(null);
        await refresh();
      },
      onError: error,
    }),
  );
  if (!allowed) return null;
  return (
    <>
      {announcement && (
        <aside className="space-notice">
          <Pin size={17} aria-hidden="true" />
          <div>
            <h2>{copy.announcement}</h2>
            <p dir="auto">{announcement}</p>
          </div>
        </aside>
      )}
      {(role === "member" || role === "moderator") && (
        <div className="space-hub-member-state">
          <span>{role === "moderator" ? copy.moderator : copy.member}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={button}
            disabled={leave.isPending}
            onClick={() =>
              confirm === "leave"
                ? leave.mutate({ ...target, action: "leave" })
                : setConfirm("leave")
            }
          >
            {confirm === "leave" ? copy.confirm : copy.leave}
          </Button>
          {confirm === "leave" && (
            <Button
              variant="ghost"
              className={button}
              onClick={() => setConfirm(null)}
            >
              {t("common.cancel")}
            </Button>
          )}
        </div>
      )}
      {manage && (role === "owner" || role === "moderator") && (
        <section className="space-hub-panel">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (text !== null) announce.mutate({ ...target, text });
            }}
          >
            <label className={labelCls}>
              {copy.announcement}
              <textarea
                className={inputCls}
                rows={3}
                maxLength={500}
                value={text ?? announcement ?? ""}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <Button
              type="submit"
              className={primaryButton}
              disabled={
                announce.isPending ||
                text === null ||
                text.trim() === (announcement ?? "")
              }
            >
              {t("common.save")}
            </Button>
          </form>
          {role === "owner" && (
            <>
              <SpaceArtworkEditor target={target} present={present} />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (username.trim()) send.mutate({ ...target, username });
                }}
              >
                <h3>{invite.invitePeople}</h3>
                <p className="space-hub-hint">{copy.consent}</p>
                <label className={labelCls}>
                  {t("common.username")}
                  <input
                    className={inputCls}
                    autoCapitalize="none"
                    spellCheck={false}
                    autoComplete="off"
                    maxLength={21}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button
                    className={primaryButton}
                    type="submit"
                    disabled={
                      !username.trim() || send.isPending || withdraw.isPending
                    }
                  >
                    {invite.invitePeople}
                  </Button>
                  <Button
                    type="button"
                    className={button}
                    variant="ghost"
                    disabled={
                      !username.trim() || send.isPending || withdraw.isPending
                    }
                    onClick={() => withdraw.mutate({ ...target, username })}
                  >
                    {copy.withdraw}
                  </Button>
                </div>
              </form>
              {roster.isError && <p role="alert">{t("error.generic")}</p>}
              {roster.isSuccess &&
                roster.isFetchedAfterMount &&
                (roster.data.members.length > 0 || after.length > 0) && (
                  <div>
                    <h3>{copy.members}</h3>
                    <ul className="space-hub-list">
                      {roster.data.members.map((row) => (
                        <li key={row.userId}>
                          <span dir="auto" className="min-w-0 flex-1">
                            {row.user.name}
                            {row.user.username && (
                              <small>@{row.user.username}</small>
                            )}
                          </span>
                          <Select
                            className={inputCls + " space-role-select"}
                            aria-label={row.user.name + " · " + copy.members}
                            value={row.role}
                            disabled={member.isPending}
                            onChange={(e) =>
                              member.mutate({
                                ...target,
                                userId: row.userId,
                                action:
                                  e.target.value === "moderator"
                                    ? "moderator"
                                    : "member",
                              })
                            }
                          >
                            <option value="member">{copy.member}</option>
                            <option value="moderator">{copy.moderator}</option>
                          </Select>
                          <Button
                            className={button}
                            variant="ghost"
                            size="sm"
                            disabled={member.isPending}
                            onClick={() =>
                              confirm === row.userId
                                ? member.mutate({
                                    ...target,
                                    userId: row.userId,
                                    action: "remove",
                                  })
                                : setConfirm(row.userId)
                            }
                          >
                            {confirm === row.userId
                              ? copy.confirm
                              : copy.remove}
                          </Button>
                          {confirm === row.userId && (
                            <Button
                              className={button}
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirm(null)}
                            >
                              {t("common.cancel")}
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                    {after.length > 0 && (
                      <Button
                        className={button}
                        variant="ghost"
                        onClick={() => setAfter((a) => a.slice(0, -1))}
                      >
                        {copy.prev}
                      </Button>
                    )}
                    {roster.data.next && (
                      <Button
                        className={button}
                        variant="ghost"
                        onClick={() =>
                          setAfter((a) => [...a, roster.data.next!])
                        }
                      >
                        {copy.next}
                      </Button>
                    )}
                  </div>
                )}
            </>
          )}
        </section>
      )}
    </>
  );
}
