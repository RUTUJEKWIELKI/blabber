import { Button } from "@blabber/ui/components/button";
import { useQueryClient } from "@tanstack/react-query";
import { ImageIcon, ImagePlus } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArtworkCropEditor } from "@/components/artwork-crop-editor";
import { MAX_IMAGE_BYTES } from "@/lib/upload";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import { conversationImageLabels } from "@/lib/i18n/conversation-images";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc, trpcClient } from "@/utils/trpc";
import { conversationName, type ConversationDetail } from "./chat-api";
import { canEditConversationImages, CONVERSATION_IMAGE_MIMES, conversationImagesKey, encodeConversationImage, type ConversationImages, type ImageIssue, type ImageKind } from "./conversation-images";

const fallbackImageError: ImageIssue = "saveError";

export function ConversationImageSettings({ conversation, viewerId, images }: {
  conversation: ConversationDetail;
  viewerId: string;
  images: ConversationImages;
}) {
  const { t, language } = useI18n();
  const labels = conversationImageLabels(language);
  const avatarTitle = useId();
  const bannerTitle = useId();
  const sectionTitle = useId();
  const hint = useId();
  const cache = useQueryClient();
  const avatarPicker = useRef<HTMLInputElement>(null);
  const bannerPicker = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [selection, setSelection] = useState<{ file: File; kind: ImageKind; scope: string } | null>(null);
  const scope = JSON.stringify([viewerId, conversation.id]);
  const liveScope = useRef<string | null>(null);
  const editable = images.available && canEditConversationImages(conversation);
  useLayoutEffect(() => {
    liveScope.current = editable ? scope : null;
    setSelection(previous => editable && previous?.scope === scope ? previous : null);
    return () => { liveScope.current = null; };
  }, [scope, editable]);
  const [busy, setBusy] = useState<ImageKind | null>(null);
  const [error, setErrorKey] = useState<ImageIssue | null>(null);
  const isSameViewer = () => cachedViewer(cache) === undefined || cachedViewer(cache) === viewerId;

  function choose(kind: ImageKind, file: File) {
    if (!editable || !isSameViewer() || inFlight.current) return;
    setErrorKey(null);
    if (!(CONVERSATION_IMAGE_MIMES as readonly string[]).includes(file.type)) { setErrorKey("format"); return; }
    if (!file.size || file.size > MAX_IMAGE_BYTES) { setErrorKey("size"); return; }
    setSelection({ kind, file, scope });
  }

  async function save(kind: ImageKind, file: File | null) {
    if (inFlight.current || !images.available || !canEditConversationImages(conversation) || !isSameViewer()) return;
    inFlight.current = true;
    setBusy(kind);
    setErrorKey(null);
    try {
      const image = file ? await encodeConversationImage(file, kind) : null;
      if (!isSameViewer() || liveScope.current !== scope) return;
      await trpcClient.chat.setConversationImage.mutate({ viewerId, conversationId: conversation.id, kind, image });
      if (!isSameViewer()) return;
      await Promise.all([
        cache.invalidateQueries({ queryKey: conversationImagesKey(viewerId, conversation.id) }),
        cache.invalidateQueries({ queryKey: trpc.chat.getConversation.queryKey({ conversationId: conversation.id }), exact: true }),
        cache.invalidateQueries({ queryKey: trpc.chat.listConversations.pathKey() }),
        cache.invalidateQueries({ queryKey: trpc.chat.channelCatalog.pathKey() }),
      ]);
      if (isSameViewer()) toast.success(labels.saved);
    } catch (failure) {
      if (!isSameViewer()) return;
      const message = failure instanceof Error ? failure.message : null;
      setErrorKey(message === "format" || message === "size" ? message : fallbackImageError);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  if (!canEditConversationImages(conversation)) return null;
  const bannerLabel = conversation.type === "channel" ? labels.channelCover : labels.groupBanner;
  const name = conversationName(conversation, viewerId);
  const avatar = images.avatar ?? conversation.imageUrl;

  return (
    <section aria-labelledby={sectionTitle} className="space-y-3 rounded-xl border border-border bg-muted/30 p-3 sm:p-4">
      {selection && editable && selection.scope === scope && <ArtworkCropEditor file={selection.file} kind={selection.kind} conversation
        onClose={() => setSelection(null)}
        onApply={file => { setSelection(null); if (liveScope.current === scope && isSameViewer()) void save(selection.kind, file); }} />}
      <h3 id={sectionTitle} className="flex items-center gap-2 text-sm font-semibold">
        <ImageIcon className="size-4 text-primary-text" aria-hidden="true" />{labels.title}
      </h3>
      {!images.available ? (
        images.failed ? <div className="space-y-1">
          <p role="alert" className="text-sm text-destructive">{labels.loadError}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void images.refresh()}>{t("common.tryAgain")}</Button>
        </div> : <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : <>
        <p id={hint} className="text-sm leading-5 text-muted-foreground">{labels.format}</p>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          {([
            ["avatar", avatarTitle, labels.avatar, avatar, avatarPicker],
            ["banner", bannerTitle, bannerLabel, images.banner, bannerPicker],
          ] as const).map(([kind, title, label, src, picker]) => (
            <section key={kind} aria-labelledby={title} className="min-w-0 rounded-lg border border-border bg-card p-3">
              <h4 id={title} className="text-sm font-semibold wrap-anywhere">{label}</h4>
              <div className="mt-2 flex h-16 min-w-0 items-center">
                {kind === "avatar" ? (
                  <UserAvatar name={name} image={src} size="lg" />
                ) : (
                  <div className="grid h-full w-full place-items-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground" aria-hidden="true">
                    {src ? <img src={src} alt="" decoding="async" className="h-full w-full object-cover" /> : <ImageIcon className="size-5" />}
                  </div>
                )}
              </div>
              <input ref={picker} type="file" accept={CONVERSATION_IMAGE_MIMES.join(",")} aria-label={label} aria-describedby={hint} hidden onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) choose(kind, file);
              }} />
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Button type="button" variant="outline" disabled={Boolean(busy)} className="min-h-11 max-w-full whitespace-normal" onClick={() => picker.current?.click()}>
                  <ImagePlus className="size-4" aria-hidden="true" />{labels.upload}
                </Button>
                {src && <Button type="button" variant="ghost" disabled={Boolean(busy)} className="min-h-11 max-w-full whitespace-normal" onClick={() => void save(kind, null)}>{labels.remove}</Button>}
              </div>
            </section>
          ))}
        </div>
        {busy && <p role="status" className="text-sm text-muted-foreground">{labels.saving}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{labels[error]}</p>}
      </>}
    </section>
  );
}
