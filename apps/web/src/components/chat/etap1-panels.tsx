import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Copy, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { useI18n } from "@/lib/i18n";
import { nativeDmBuild, nativeProductionDmBuild } from "@/lib/e2ee/native-dm-config";
import { securePilotBuild } from "@/lib/e2ee/pilot-config";
import { ordinaryBrowserPwaAllowed, subscribeOrdinaryNativePwaAllowed } from "@/lib/e2ee/native-production-browser";
import { nativeBrowserPreparationCopy } from "@/lib/i18n/native-browser-preparation";
import { nativeWorkerRetirementCopy } from "@/lib/i18n/native-worker-retirement";
import { qrSvg } from "@/lib/qr";
import { uploadToStorage } from "@/lib/upload";

import { etap1, etap1Client } from "./chat-api";

/* ------------------------------------------------------------------ */
/* GIF picker (only rendered when the server has a Tenor/Giphy key)    */
/* ------------------------------------------------------------------ */

type GifItem = { id: string; title: string; url: string; previewUrl: string };

export function useGifConfigured(): boolean {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ["etap1-gif-configured"],
    queryFn: async () => {
      try {
        const result = await etap1Client.gifSearch.query({ query: t("contentUi.gifGreeting") });
        return Boolean(result?.configured);
      } catch {
        return false;
      }
    },
    staleTime: 5 * 60_000,
  });
  return query.data === true;
}

export function GifPicker({ onPick }: { onPick: (gif: GifItem) => void }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query]);
  const results = useQuery({
    ...etap1.gifSearch.queryOptions({ query: debounced || t("contentUi.gifGreeting") }),
    enabled: true,
  });
  const items = (results.data?.items ?? []) as GifItem[];
  return (
    <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-3">
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("etap1.gifSearch")}
        aria-label={t("etap1.gifSearch")}
        className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
      />
      {results.isError ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {t("etap1.gifUnavailable")}
        </p>
      ) : results.isPending ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {t("common.loading")}
        </p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("etap1.gifEmpty")}</p>
      ) : (
        <div className="mt-2 grid max-h-64 grid-cols-3 gap-2 overflow-y-auto">
          {items.map((gif) => (
            <button
              key={gif.id}
              type="button"
              onClick={() => onPick(gif)}
              className="cursor-pointer overflow-hidden rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
              aria-label={gif.title || t("etap1.gif")}
            >
              <img src={gif.previewUrl} alt={gif.title} loading="lazy" className="aspect-square w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Custom sticker packs                                                */
/* ------------------------------------------------------------------ */

type StickerPack = {
  id: string;
  mine: boolean;
  name: string;
  shareToken: string | null;
  stickers: { id: string; imageUrl: string; emoji: string | null }[];
};

export function CustomStickerPacks({
  onPick,
}: {
  onPick: (sticker: { imageUrl: string }) => void;
}) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [packName, setPackName] = useState("");
  const [shareLinks, setShareLinks] = useState<Record<string, string>>({});
  const fileRefs = useRef(new Map<string, HTMLInputElement>());
  const packsQuery = useQuery(etap1.stickerPacks.queryOptions());
  const packs = (packsQuery.data?.items ?? []) as StickerPack[];

  const invalidate = () => queryClient.invalidateQueries({ queryKey: [["etap1"]] });
  const mutationOptions = (success?: string) => ({
    onSuccess: async () => {
      if (success) toast.success(success);
      await invalidate();
    },
    onError: (error: unknown) => toast.error(tError(error)),
  });
  const createPack = useMutation(
    etap1.createStickerPack.mutationOptions({
      ...mutationOptions(t("etap1.packCreated")),
      onSuccess: async () => {
        setPackName("");
        toast.success(t("etap1.packCreated"));
        await invalidate();
      },
    }),
  );
  const deletePack = useMutation(etap1.deleteStickerPack.mutationOptions(mutationOptions()));
  const uninstallPack = useMutation(etap1.uninstallStickerPack.mutationOptions(mutationOptions()));
  const removeSticker = useMutation(etap1.removeSticker.mutationOptions(mutationOptions()));
  const addSticker = useMutation(etap1.addSticker.mutationOptions(mutationOptions()));
  const sharePack = useMutation(
    etap1.shareStickerPack.mutationOptions({
      onSuccess: async (result: { token: string }, variables: { packId: string }) => {
        const link = `${window.location.origin}/messages?stickerPack=${encodeURIComponent(result.token)}`;
        setShareLinks((links) => ({ ...links, [variables.packId]: link }));
        try {
          await navigator.clipboard.writeText(link);
          toast.success(t("chat.copied"));
        } catch {
          toast.error(t("chat.copyFailed"));
        }
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  async function uploadSticker(packId: string, file: File) {
    try {
      const { publicUrl, key } = await uploadToStorage(file, "sticker", file.type);
      addSticker.mutate({ packId, imageUrl: publicUrl, imageKey: key });
    } catch (error) {
      toast.error(tError(error));
    }
  }

  const smallButton =
    "flex min-h-11 cursor-pointer items-center gap-1 rounded-xl px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-xs font-medium text-muted-foreground">{t("etap1.stickerPacks")}</p>
      {packsQuery.isPending ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {t("common.loading")}
        </p>
      ) : (
        packs.map((pack) => (
          <div key={pack.id} className="mt-3">
            <div className="flex flex-wrap items-center gap-1">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{pack.name}</span>
              {pack.mine ? (
                <>
                  <button type="button" className={smallButton} onClick={() => fileRefs.current.get(pack.id)?.click()}>
                    <Plus className="size-4" aria-hidden="true" /> {t("etap1.addStickerImage")}
                  </button>
                  <input
                    ref={(element) => {
                      if (element) fileRefs.current.set(pack.id, element);
                    }}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                    className="hidden"
                    aria-label={t("etap1.addStickerImage")}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void uploadSticker(pack.id, file);
                      event.target.value = "";
                    }}
                  />
                  <button type="button" className={smallButton} onClick={() => sharePack.mutate({ packId: pack.id })}>
                    <Copy className="size-4" aria-hidden="true" /> {t("etap1.sharePack")}
                  </button>
                  <button
                    type="button"
                    className={smallButton}
                    aria-label={t("etap1.deletePack")}
                    onClick={() => deletePack.mutate({ packId: pack.id })}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </>
              ) : (
                <button type="button" className={smallButton} onClick={() => uninstallPack.mutate({ packId: pack.id })}>
                  {t("etap1.uninstallPack")}
                </button>
              )}
            </div>
            {shareLinks[pack.id] && (
              <p className="mt-1 rounded-xl bg-muted px-2 py-1 font-mono text-xs break-all">
                {t("etap1.packShareLink")}: {shareLinks[pack.id]}
              </p>
            )}
            {pack.stickers.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">{t("etap1.packEmpty")}</p>
            ) : (
              <div className="mt-1 grid grid-cols-6 gap-1" role="group" aria-label={pack.name}>
                {pack.stickers.map((sticker) => (
                  <span key={sticker.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => onPick(sticker)}
                      className="flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      aria-label={t("contentUi.sendSticker", { sticker: sticker.emoji || t("etap1.stickerAlt") })}
                    >
                      <img src={sticker.imageUrl} alt={sticker.emoji ?? t("etap1.stickerAlt")} loading="lazy" className="size-10 object-contain" />
                    </button>
                    {pack.mine && (
                      <button
                        type="button"
                        aria-label={t("etap1.removeSticker")}
                        onClick={() => removeSticker.mutate({ stickerId: sticker.id })}
                        className="absolute -top-3 -right-3 flex size-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="flex size-6 items-center justify-center rounded-full bg-card shadow">
                          <X className="size-3.5" aria-hidden="true" />
                        </span>
                      </button>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))
      )}
      <div className="mt-3 flex gap-2">
        <input
          value={packName}
          onChange={(event) => setPackName(event.target.value)}
          placeholder={t("etap1.packName")}
          aria-label={t("etap1.packName")}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
        />
        <Button
          type="button"
          variant="outline"
          className="min-h-11 shrink-0 rounded-full font-semibold"
          disabled={!packName.trim() || createPack.isPending}
          onClick={() => createPack.mutate({ name: packName.trim() })}
        >
          {t("etap1.createPack")}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Channel comments                                                    */
/* ------------------------------------------------------------------ */

type ChannelComment = {
  id: string;
  author: { id: string; name: string };
  content: string | null;
  deleted: boolean;
  mine: boolean;
  createdAt: string;
};

export function ChannelComments({
  messageId,
  canComment,
  canModerate = false,
}: {
  messageId: string;
  canComment: boolean;
  canModerate?: boolean;
}) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const commentEditor = useRichTextEditor({ value: draft, onChange: setDraft, textareaRef: commentTextareaRef });
  const commentFullscreen = useFullscreen<HTMLDivElement>();
  const commentsQuery = useQuery(etap1.channelComments.queryOptions({ messageId }));
  const comments = (commentsQuery.data?.items ?? []) as ChannelComment[];
  const invalidate = () => queryClient.invalidateQueries({ queryKey: [["etap1"]] });
  const add = useMutation(
    etap1.addChannelComment.mutationOptions({
      onSuccess: async () => {
        setDraft("");
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const remove = useMutation(
    etap1.deleteChannelComment.mutationOptions({
      onSuccess: invalidate,
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  return (
    <div className="mt-2 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-3">
      <p className="text-sm font-semibold">{t("etap1.comments")}</p>
      {commentsQuery.isPending ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {t("common.loading")}
        </p>
      ) : commentsQuery.isError ? (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {t("chat.loadError")}{" "}
          <button type="button" className="min-h-11 cursor-pointer font-medium underline underline-offset-4" onClick={() => void commentsQuery.refetch()}>
            {t("common.tryAgain")}
          </button>
        </p>
      ) : comments.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("etap1.noComments")}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {comments.map((comment) => (
            <li key={comment.id} className="text-sm">
              <span className="font-semibold">{comment.author.name}</span>{" "}
              <span className={comment.deleted ? "text-muted-foreground italic" : ""}>
                {comment.deleted ? t("chat.deletedMessage") : <RichText content={comment.content ?? ""} mode="inline" />}
              </span>
              {(comment.mine || canModerate) && !comment.deleted && (
                <button
                  type="button"
                  aria-label={t("etap1.deleteComment")}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate({ commentId: comment.id })}
                  className="ml-2 inline-flex min-h-11 cursor-pointer items-center rounded-xl px-2 text-xs font-medium text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canComment ? (
        <div
          ref={commentFullscreen.ref}
          className={`mt-3 ${commentFullscreen.className} ${commentFullscreen.isFullscreen ? "overflow-y-auto bg-card p-4" : ""}`}
        >
          <RichTextToolbar
            editor={commentEditor}
            className="-ml-2"
            fullscreen={{ isFullscreen: commentFullscreen.isFullscreen, onToggle: () => void commentFullscreen.toggle() }}
          />
          <div className="mt-1 flex gap-2">
          <textarea
            ref={commentTextareaRef}
            value={draft}
            rows={1}
            onChange={(event) => commentEditor.onValueChange(event.target.value)}
            maxLength={2000}
            onKeyDown={(event) => {
              if (commentEditor.handleKeyDown(event)) return;
              if (event.key === "Enter" && !event.shiftKey && draft.trim() && !add.isPending) {
                event.preventDefault();
                add.mutate({ messageId, content: draft.trim() });
              }
            }}
            placeholder={t("etap1.commentPlaceholder")}
            aria-label={t("etap1.commentPlaceholder")}
            className="min-h-11 min-w-0 flex-1 resize-y rounded-xl border border-border bg-card px-3 py-2.5 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          <Button
            type="button"
            className="min-h-11 shrink-0 rounded-full font-semibold"
            disabled={!draft.trim() || add.isPending}
            onClick={() => add.mutate({ messageId, content: draft.trim() })}
          >
            {t("etap1.addComment")}
          </Button>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">{t("etap1.subscribeToComment")}</p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Invite QR                                                           */
/* ------------------------------------------------------------------ */

export function QrInvite({ link }: { link: string }) {
  const { t } = useI18n();
  const svg = useMemo(() => {
    try {
      return qrSvg(link, t("etap1.qrInvite"));
    } catch {
      return null;
    }
  }, [link, t]);
  if (!svg) return null;
  return (
    <figure className="mt-3 flex items-center gap-3">
      <span
        className="block size-36 shrink-0 rounded-2xl bg-white p-2 text-black [&>svg]:size-full"
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <figcaption className="text-sm text-muted-foreground">
        <span className="block font-medium text-foreground">{t("etap1.qrInvite")}</span>
        {t("etap1.qrHint")}
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Web Push settings                                                   */
/* ------------------------------------------------------------------ */

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(normalized);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function PushSettings() {
  const { t, tError, language } = useI18n();
  const browserPwaAllowed=useSyncExternalStore(subscribeOrdinaryNativePwaAllowed,ordinaryBrowserPwaAllowed,()=>false);
  const encryptedBuild = (nativeDmBuild && !nativeProductionDmBuild) || securePilotBuild || !browserPwaAllowed;
  const supported = !encryptedBuild &&
    typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;
  const keyQuery = useQuery({...etap1.pushPublicKey.queryOptions(), enabled: supported});
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        if (!cancelled) setSubscribed(Boolean(subscription));
      })
      .catch(() => {
        if (!cancelled) setSubscribed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [supported]);

  async function enable() {
    if (!supported || !ordinaryBrowserPwaAllowed()) return;
    const publicKey = keyQuery.data?.publicKey as string | undefined;
    if (!publicKey) return;
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error(t("etap1.pushDenied"));
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      if (!ordinaryBrowserPwaAllowed()) return;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
      const json = subscription.toJSON();
      await etap1Client.pushSubscribe.mutate({
        endpoint: subscription.endpoint,
        keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
        userAgent: navigator.userAgent,
      });
      setSubscribed(true);
      toast.success(t("etap1.pushEnabled"));
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!supported) return;
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await etap1Client.pushUnsubscribe
          .mutate({ endpoint: subscription.endpoint })
          .catch(() => undefined);
        await subscription.unsubscribe();
      }
      setSubscribed(false);
      toast.success(t("etap1.pushDisabled"));
    } catch (error) {
      toast.error(tError(error));
    } finally {
      setBusy(false);
    }
  }

  const test = useMutation(
    etap1.pushTest.mutationOptions({
      onSuccess: () => toast.success(t("etap1.pushTestSent")),
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );

  return (
    <section className="border-t border-border px-4 py-4" aria-label={t("etap1.pushTitle")}>
      <h3 className="text-base font-semibold">{t("etap1.pushTitle")}</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("etap1.pushHint")}</p>
      {!supported ? (
        <p className="mt-2 text-sm text-muted-foreground">{encryptedBuild ? (!browserPwaAllowed ? nativeBrowserPreparationCopy(language).disabled : nativeWorkerRetirementCopy(language).push) : t("etap1.pushUnsupported")}</p>
      ) : keyQuery.isPending ? (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          {t("common.loading")}
        </p>
      ) : !keyQuery.data?.configured ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("etap1.pushNotConfigured")}</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {subscribed ? (
            <>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={busy} onClick={() => void disable()}>
                <BellOff className="size-4" aria-hidden="true" /> {t("etap1.pushDisable")}
              </Button>
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={test.isPending} onClick={() => test.mutate()}>
                {t("etap1.pushTest")}
              </Button>
            </>
          ) : (
            <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={busy || subscribed === null} onClick={() => void enable()}>
              <Bell className="size-4" aria-hidden="true" /> {t("etap1.pushEnable")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** Banner for /messages?stickerPack=<token> share links. */
export function StickerPackShareBanner({ token }: { token: string }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const packQuery = useQuery(etap1.sharedStickerPack.queryOptions({ token }));
  const install = useMutation(
    etap1.installStickerPack.mutationOptions({
      onSuccess: async () => {
        toast.success(t("etap1.packInstalled"));
        await queryClient.invalidateQueries({ queryKey: [["etap1"]] });
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  if (packQuery.isPending || packQuery.isError || !packQuery.data) return null;
  const pack = packQuery.data as StickerPack;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4">
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold">{pack.name}</p>
        <p className="text-sm text-muted-foreground">{t("etap1.stickerPacks")}</p>
        <span className="mt-2 flex gap-1">
          {pack.stickers.slice(0, 8).map((sticker) => (
            <img
              key={sticker.id}
              src={sticker.imageUrl}
              alt={sticker.emoji ?? t("etap1.stickerAlt")}
              loading="lazy"
              className="size-10 object-contain"
            />
          ))}
        </span>
      </div>
      <Button
        type="button"
        className="min-h-11 rounded-full font-semibold"
        disabled={install.isPending}
        onClick={() => install.mutate({ token })}
      >
        {t("etap1.installPack")}
      </Button>
    </div>
  );
}
