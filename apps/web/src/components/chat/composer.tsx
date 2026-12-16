import { Button } from "@blabber/ui/components/button";
import { AnchoredOverlay } from "@blabber/ui/components/overlay";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BarChart3, CalendarClock, Mic, Paperclip, SendHorizontal, Square, Sticker, Timer, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { chatDraftKey, DISAPPEARING_OPTIONS, formatDuration } from "@/lib/chat-ui";
import { useI18n, type MessageKey } from "@/lib/i18n";

import { chat, MAX_CHAT_FILE_BYTES, uploadChatFile, type ChatMessage } from "./chat-api";
import { CustomStickerPacks, GifPicker, useGifConfigured } from "./etap1-panels";
import { StickerPicker } from "./stickers";

type Panel = "none" | "stickers" | "gif" | "poll" | "schedule" | "disappearing";

export type OptimisticSend = {
  clientMessageId: string;
  content: string | null;
  mediaType: string | null;
  mediaName: string | null;
  mediaUrl: string | null;
  sticker: string | null;
  payload: Record<string, unknown>;
};

export function ChatComposer({
  conversationId,
  replyTo,
  onClearReply,
  disabled,
  compact,
  onOptimistic,
  onOptimisticError,
}: {
  conversationId: string;
  replyTo?: ChatMessage | null;
  onClearReply?: () => void;
  disabled?: boolean;
  compact?: boolean;
  onOptimistic?: (send: OptimisticSend) => void;
  onOptimisticError?: (clientMessageId: string) => void;
}) {
  const { t, tError, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  // Drafts are per conversation: switching groups (or remounting the
  // thread) must neither lose this draft nor leak it into another group.
  // The draft state is keyed by conversation, so even if this composer
  // is reused for another conversation without a remount, the previous
  // text is never shown in — or persisted under — the new conversation.
  const draftKey = chatDraftKey(conversationId);
  const loadDraft = (key: string) => {
    try { return window.localStorage.getItem(key) ?? ""; } catch { return ""; }
  };
  const [draft, setDraft] = useState(() => ({ key: draftKey, text: loadDraft(draftKey) }));
  const text = draft.key === draftKey ? draft.text : loadDraft(draftKey);
  const setText = (value: string | ((current: string) => string)) =>
    setDraft((previous) => {
      const current = previous.key === draftKey ? previous.text : loadDraft(draftKey);
      return { key: draftKey, text: typeof value === "function" ? value(current) : value };
    });
  useEffect(() => {
    try {
      if (text) window.localStorage.setItem(draftKey, text);
      else window.localStorage.removeItem(draftKey);
    } catch { /* drafts are a convenience */ }
  }, [text, draftKey]);
  const [panel, setPanel] = useState<Panel>("none");
  const rootRef = useRef<HTMLDivElement>(null);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [scheduledAt, setScheduledAt] = useState("");
  const [disappearing, setDisappearing] = useState(0);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const discardRef = useRef(false);
  const lastTypingRef = useRef(0);

  const invalidate = async () => {
    // Chat scope only: the previous second, unscoped invalidation
    // refetched every active query in the app after each send.
    await queryClient.invalidateQueries({ queryKey: [["chat"]] }).catch(() => undefined);
  };

  const send = useMutation(
    chat.sendMessage.mutationOptions({
      onSuccess: async (_result: unknown, variables: { content?: string }) => {
        // Only clear what was sent; a draft typed while sending survives.
        setText((current) =>
          variables?.content && current.trim() === variables.content ? "" : current,
        );
        setAttachment(null);
        setScheduledAt("");
        setPanel("none");
        onClearReply?.();
        await invalidate();
      },
      onError: (error: unknown) => toast.error(tError(error)),
    }),
  );
  const typing = useMutation(chat.typing.mutationOptions({ onError: () => undefined }));
  const gifConfigured = useGifConfigured();

  /** Send with a clientMessageId + optimistic local copy (Etap 1). */
  function sendWithOptimistic(payload: Record<string, unknown>, preview: Partial<OptimisticSend>) {
    const clientMessageId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const fullPayload = { ...payload, clientMessageId };
    onOptimistic?.({
      clientMessageId,
      content: preview.content ?? null,
      mediaType: preview.mediaType ?? null,
      mediaName: preview.mediaName ?? null,
      mediaUrl: preview.mediaUrl ?? null,
      sticker: preview.sticker ?? null,
      payload: fullPayload,
    });
    send.mutate(fullPayload, {
      onError: () => onOptimisticError?.(clientMessageId),
    });
  }

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [editorFocused, setEditorFocused] = useState(false);
  const fullscreen = useFullscreen<HTMLDivElement>();
  const richEditor = useRichTextEditor({ value: text, onChange: onTextChange, textareaRef });

  function onTextChange(value: string) {
    setText(value);
    const now = Date.now();
    if (value.trim() && now - lastTypingRef.current > 3000) {
      lastTypingRef.current = now;
      typing.mutate({ conversationId });
    }
  }

  async function submit() {
    const content = text.trim();
    if ((!content && !attachment) || send.isPending || uploading) return;
    if (scheduledAt && new Date(scheduledAt).getTime() <= Date.now()) {
      toast.error(t("error.scheduledFuture"));
      return;
    }
    let media: Awaited<ReturnType<typeof uploadChatFile>> | null = null;
    if (attachment) {
      setUploading(true);
      try {
        media = await uploadChatFile(attachment);
      } catch {
        toast.error(t("chat.uploadFailed"));
        setUploading(false);
        return;
      }
      setUploading(false);
    }
    if (scheduledAt) toast.success(t("chat.scheduledToast"));
    sendWithOptimistic(
      {
        conversationId,
        ...(content ? { content } : {}),
        ...(media ?? {}),
        ...(replyTo ? { replyToId: replyTo.id } : {}),
        ...(scheduledAt ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
        ...(disappearing ? { disappearingSeconds: disappearing } : {}),
      },
      {
        content: content || null,
        mediaType: media?.mediaType ?? null,
        mediaName: media?.mediaName ?? null,
      },
    );
  }

  function pickFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_CHAT_FILE_BYTES) {
      toast.error(t("chat.uploadTooLarge"));
      return;
    }
    setAttachment(file);
  }

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      discardRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        setRecordSeconds(0);
        if (discardRef.current) return;
        const type = (recorder.mimeType || "audio/webm").split(";")[0] ?? "audio/webm";
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const file = new File(chunksRef.current, `voice.${extension}`, { type });
        setUploading(true);
        try {
          const media = await uploadChatFile(file);
          sendWithOptimistic(
            {
              conversationId,
              ...media,
              ...(replyTo ? { replyToId: replyTo.id } : {}),
              ...(disappearing ? { disappearingSeconds: disappearing } : {}),
            },
            { mediaType: media.mediaType, mediaName: media.mediaName },
          );
        } catch {
          toast.error(t("chat.uploadFailed"));
        } finally {
          setUploading(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      toast.error(t("chat.micDenied"));
    }
  }

  function submitPoll() {
    if (send.isPending) return;
    const options = pollOptions.map((option) => option.trim()).filter(Boolean);
    if (!pollQuestion.trim() || options.length < 2) {
      toast.error(t("chat.pollNeedsOptions"));
      return;
    }
    send.mutate(
      { conversationId, poll: { question: pollQuestion.trim(), options } },
      {
        onSuccess: () => {
          setPollQuestion("");
          setPollOptions(["", ""]);
        },
      },
    );
  }

  const toolButton =
    "flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-primary-text transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50";

  if (disabled) {
    return (
      <p className="border-t border-border px-4 py-4 text-center text-sm text-muted-foreground">
        {t("chat.channelReadOnly")}
      </p>
    );
  }

  // Picker panels are portalled overlays anchored above the whole
  // composer: they no longer shrink the thread, clip inside its
  // scroll container, or paint under sticky bars. Clicks inside the
  // composer (typing, toolbar toggles) do not dismiss them; outside
  // click and Escape do.
  const panelOverlay = (name: Panel, label: string, children: ReactNode) => (
    <AnchoredOverlay
      open={panel === name}
      onClose={() => setPanel("none")}
      anchor={rootRef}
      side="top"
      align="start"
      offset={8}
      matchAnchorWidth
      role="dialog"
      aria-label={label}
      restoreFocus={false}
      className="rounded-2xl"
    >
      {children}
    </AnchoredOverlay>
  );

  return (
    <div
      ref={(element) => {
        rootRef.current = element;
        fullscreen.ref.current = element;
      }}
      className={`border-t border-border bg-card px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${fullscreen.className} ${fullscreen.isFullscreen ? "flex flex-col justify-end overflow-y-auto" : ""}`}
    >
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{t("chat.replyingTo", { name: replyTo.sender.name })}</span>{" "}
            <span className="text-muted-foreground">{replyTo.content ? <RichText content={replyTo.content} mode="snippet" /> : t("chat.previewFile")}</span>
          </span>
          <button type="button" aria-label={t("chat.cancelReply")} onClick={onClearReply} className={toolButton}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {panelOverlay("stickers", t("chat.stickers"),
        <div className="rounded-2xl border border-border bg-popover text-popover-foreground shadow-(--shadow-popover) p-3">
          <StickerPicker
            onPick={(sticker) =>
              sendWithOptimistic(
                { conversationId, sticker, ...(replyTo ? { replyToId: replyTo.id } : {}) },
                { sticker },
              )
            }
          />
          <CustomStickerPacks
            onPick={(sticker) =>
              sendWithOptimistic(
                {
                  conversationId,
                  mediaUrl: sticker.imageUrl,
                  mediaType: "sticker",
                  ...(replyTo ? { replyToId: replyTo.id } : {}),
                },
                { mediaUrl: sticker.imageUrl, mediaType: "sticker" },
              )
            }
          />
        </div>,
      )}

      {gifConfigured && panelOverlay("gif", t("etap1.gif"),
        <div>
          <GifPicker
            onPick={(gif) =>
              sendWithOptimistic(
                {
                  conversationId,
                  mediaUrl: gif.url,
                  mediaType: "gif",
                  mediaName: gif.title || null,
                  ...(replyTo ? { replyToId: replyTo.id } : {}),
                },
                { mediaUrl: gif.url, mediaType: "gif", mediaName: gif.title || null },
              )
            }
          />
        </div>,
      )}

      {panelOverlay("poll", t("chat.poll"),
        <div className="space-y-2 rounded-2xl border border-border bg-popover text-popover-foreground shadow-(--shadow-popover) p-3">
          <input
            value={pollQuestion}
            onChange={(event) => setPollQuestion(event.target.value)}
            placeholder={t("chat.pollQuestion")}
            aria-label={t("chat.pollQuestion")}
            maxLength={300}
            className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          {pollOptions.map((option, index) => (
            <input
              key={index}
              value={option}
              onChange={(event) =>
                setPollOptions((options) => options.map((o, i) => (i === index ? event.target.value : o)))
              }
              placeholder={t("chat.pollOption", { number: formatNumber(index + 1) })}
              aria-label={t("chat.pollOption", { number: formatNumber(index + 1) })}
              maxLength={100}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
            />
          ))}
          <div className="flex flex-wrap gap-2">
            {pollOptions.length < 6 && (
              <Button type="button" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => setPollOptions((o) => [...o, ""])}>
                {t("chat.addOption")}
              </Button>
            )}
            <Button type="button" className="min-h-11 rounded-full font-semibold" disabled={send.isPending} onClick={submitPoll}>
              {t("chat.createPoll")}
            </Button>
          </div>
        </div>,
      )}

      {panelOverlay("schedule", t("chat.schedule"),
        <label className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-popover text-popover-foreground shadow-(--shadow-popover) p-3 text-sm">
          <span className="font-medium">{t("chat.scheduleAt")}</span>
          <input
            type="datetime-local"
            value={scheduledAt}
            onChange={(event) => setScheduledAt(event.target.value)}
            className="min-h-11 min-w-0 rounded-xl border border-border bg-card px-2 text-base outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          {scheduledAt && (
            <button type="button" onClick={() => setScheduledAt("")} className={toolButton} aria-label={t("common.clear")}>
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </label>,
      )}

      {panelOverlay("disappearing", t("chat.disappearing"),
        <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-border bg-popover text-popover-foreground shadow-(--shadow-popover) p-2" role="group" aria-label={t("chat.disappearing")}>
          {DISAPPEARING_OPTIONS.map((option) => (
            <button
              key={option.seconds}
              type="button"
              aria-pressed={disappearing === option.seconds}
              onClick={() => setDisappearing(option.seconds)}
              className={`min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${disappearing === option.seconds ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border text-muted-foreground"}`}
            >
              {t(option.key as MessageKey)}
            </button>
          ))}
        </div>,
      )}

      {attachment && (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm">
          <Paperclip className="size-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
          <button type="button" aria-label={t("chat.removeAttachment")} onClick={() => setAttachment(null)} className={toolButton}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {recording ? (
        <div className="flex items-center gap-2">
          <span className="flex min-h-11 flex-1 items-center gap-2 px-2 text-sm font-medium text-destructive" role="status">
            <span className="size-2.5 animate-pulse rounded-full bg-destructive motion-reduce:animate-none" aria-hidden="true" />
            {t("chat.recording", { time: formatDuration(recordSeconds) })}
          </span>
          <button
            type="button"
            aria-label={t("chat.cancelRecording")}
            className={toolButton}
            onClick={() => {
              discardRef.current = true;
              recorderRef.current?.stop();
            }}
          >
            <X className="size-5" aria-hidden="true" />
          </button>
          <Button type="button" className="min-h-11 rounded-full font-semibold" aria-label={t("chat.stopRecording")} onClick={() => recorderRef.current?.stop()}>
            <Square className="size-4" aria-hidden="true" />
            {!compact && t("chat.send")}
          </Button>
        </div>
      ) : (
        <>
        {(editorFocused || text.length > 0 || fullscreen.isFullscreen) && (
          <RichTextToolbar
            editor={richEditor}
            className="-ml-2 mb-1"
            fullscreen={{ isFullscreen: fullscreen.isFullscreen, onToggle: () => void fullscreen.toggle() }}
          />
        )}
        <div className="flex flex-wrap items-end gap-1">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,audio/webm,audio/mpeg,audio/ogg,application/pdf,text/plain,application/zip"
            className="hidden"
            aria-label={t("chat.attach")}
            onChange={(event) => {
              pickFile(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <button type="button" aria-label={t("chat.attach")} title={t("chat.attachHint")} className={toolButton} onClick={() => fileRef.current?.click()}>
            <Paperclip className="size-5" aria-hidden="true" />
          </button>
          {gifConfigured && (
            <button
              type="button"
              aria-label={t("etap1.gif")}
              aria-pressed={panel === "gif"}
              className={toolButton}
              onClick={() => setPanel(panel === "gif" ? "none" : "gif")}
            >
              <span className="text-xs font-semibold tracking-wide">{t("etap1.gif")}</span>
            </button>
          )}
          <button
            type="button"
            aria-label={t("chat.stickers")}
            aria-pressed={panel === "stickers"}
            className={toolButton}
            onClick={() => setPanel(panel === "stickers" ? "none" : "stickers")}
          >
            <Sticker className="size-5" aria-hidden="true" />
          </button>
          {!compact && (
            <>
              <button type="button" aria-label={t("chat.poll")} aria-pressed={panel === "poll"} className={toolButton} onClick={() => setPanel(panel === "poll" ? "none" : "poll")}>
                <BarChart3 className="size-5" aria-hidden="true" />
              </button>
              <button type="button" aria-label={t("chat.schedule")} aria-pressed={panel === "schedule"} className={toolButton} onClick={() => setPanel(panel === "schedule" ? "none" : "schedule")}>
                <CalendarClock className="size-5" aria-hidden="true" />
              </button>
              <button type="button" aria-label={t("chat.disappearing")} aria-pressed={panel === "disappearing"} className={toolButton} onClick={() => setPanel(panel === "disappearing" ? "none" : "disappearing")}>
                <Timer className="size-5" aria-hidden="true" />
              </button>
            </>
          )}
          <textarea
            ref={textareaRef}
            value={text}
            rows={1}
            onFocus={() => setEditorFocused(true)}
            onBlur={() => setEditorFocused(false)}
            onChange={(event) => richEditor.onValueChange(event.target.value)}
            onKeyDown={(event) => {
              // Some IMEs clear isComposing before the final Enter (keyCode 229).
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (richEditor.handleKeyDown(event)) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
            onPaste={(event) => {
              const file = [...event.clipboardData.files][0];
              if (file) pickFile(file);
            }}
            placeholder={t("chat.messagePlaceholder")}
            aria-label={t("chat.messagePlaceholder")}
            maxLength={4000}
            className="order-first max-h-32 min-h-11 w-full min-w-0 flex-none resize-y rounded-[22px] border border-border bg-card px-4 py-2.5 text-base outline-none transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 sm:order-none sm:w-auto sm:flex-1"
          />
          {text.trim() || attachment ? (
            <Button
              type="button"
              className="ml-auto min-h-11 min-w-11 sm:ml-0 rounded-full font-semibold"
              aria-label={t("chat.send")}
              disabled={send.isPending || uploading}
              onClick={() => void submit()}
            >
              <SendHorizontal className="size-5" aria-hidden="true" />
            </Button>
          ) : (
            <button type="button" aria-label={t("chat.recordVoice")} className={`${toolButton} ml-auto sm:ml-0`} disabled={uploading} onClick={() => void startRecording()}>
              <Mic className="size-5" aria-hidden="true" />
            </button>
          )}
        </div>
        </>
      )}
      {uploading && (
        <p className="mt-1 px-2 text-xs text-muted-foreground" role="status">
          {t("chat.uploading")}
        </p>
      )}
    </div>
  );
}
