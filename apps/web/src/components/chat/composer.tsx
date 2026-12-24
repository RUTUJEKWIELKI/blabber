import { Button } from "@blabber/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@blabber/ui/components/dropdown-menu";
import { AnchoredOverlay } from "@blabber/ui/components/overlay";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BarChart3, CalendarClock, Mic, Paperclip, Plus, SendHorizontal, Square, Sticker, Timer, Type, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { chatDraftKey, DISAPPEARING_OPTIONS, formatDuration } from "@/lib/chat-ui";
import { formatShortDateTime } from "@/lib/format";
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
  /** Local acknowledgement, also used after a successful retry. Never sent to tRPC. */
  onConfirmed: () => void;
};

function localId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type Draft = { revision: string; text: string };
const draftSent = "incommon:chat-draft-sent";

function loadDraft(key: string): Draft | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (typeof value?.revision === "string" && typeof value.text === "string" && value.text.length <= 4000) {
      return { revision: value.revision, text: value.text };
    }
  } catch { /* Storage denied or corrupt: never hydrate arbitrary text. */ }
  return null;
}

type ComposerProps = {
  accountId: string;
  conversationId: string;
  replyTo?: ChatMessage | null;
  onClearReply?: (replyId: string) => void;
  disabled?: boolean;
  compact?: boolean;
  onOptimistic?: (send: OptimisticSend) => void;
  onOptimisticError?: (clientMessageId: string) => void;
};

export function ChatComposer(props: ComposerProps) {
  if (!props.accountId || !props.conversationId) return null;
  const draftKey = chatDraftKey(props.accountId, props.conversationId);
  // Reset undo history, file selection, recorder and pending controls together.
  return <ScopedComposer key={draftKey} {...props} draftKey={draftKey} />;
}

function ScopedComposer({
  draftKey,
  conversationId,
  replyTo,
  onClearReply,
  disabled,
  compact,
  onOptimistic,
  onOptimisticError,
}: ComposerProps & { draftKey: string }) {
  const { t, tError, formatNumber, language } = useI18n();
  const queryClient = useQueryClient();
  const mounted = useRef(false);
  const [draft, setDraft] = useState(() => loadDraft(draftKey));
  const [saveFailed, setSaveFailed] = useState(false);
  const text = draft?.text ?? "";

  // A mini chat can become a full thread before a send finishes. Clear only
  // the exact submitted revision, including when a later edit has equal text.
  useLayoutEffect(() => {
    mounted.current = true;
    const sent = (event: Event) => {
      const detail = (event as CustomEvent<{ key: string; revision: string }>).detail;
      if (detail?.key === draftKey) setDraft((current) => current?.revision === detail.revision ? null : current);
    };
    window.addEventListener(draftSent, sent);
    return () => {
      mounted.current = false;
      window.removeEventListener(draftSent, sent);
    };
  }, [draftKey]);

  const [panel, setPanel] = useState<Panel>("none");
  const [formattingOpen, setFormattingOpen] = useState(false);
  const showPicker = (next: Panel) => setPanel((current) => current === next ? "none" : next);
  // Wait for Base UI's menu to finish closing and release its focus
  // guards before opening a different overlay in the shared portal.
  const pendingPicker = useRef<Panel | null>(null);
  const pickerFrame = useRef<number | null>(null);
  const cancelPickerHandoff = () => {
    pendingPicker.current = null;
    if (pickerFrame.current !== null) cancelAnimationFrame(pickerFrame.current);
    pickerFrame.current = null;
  };
  useEffect(() => () => {
    pendingPicker.current = null;
    if (pickerFrame.current !== null) cancelAnimationFrame(pickerFrame.current);
  }, []);
  const showFromMenu = (next: Panel) => { pendingPicker.current = next; };
  const finishMenuHandoff = (open: boolean) => {
    if (open || !pendingPicker.current) return;
    const next = pendingPicker.current;
    pendingPicker.current = null;
    // The menu's focus restoration runs in a microtask on unmount.
    // Open on the next layout frame so that job cannot reclaim focus.
    pickerFrame.current = requestAnimationFrame(() => {
      pickerFrame.current = null;
      if (mounted.current) showPicker(next);
    });
  };
  const optionsRef = useRef<HTMLButtonElement>(null);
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
  const sendingRef = useRef(false);
  const uploadingRef = useRef(false);
  const editSequence = useRef(0);

  const invalidate = async () => {
    // Chat scope only: the previous second, unscoped invalidation
    // refetched every active query in the app after each send.
    await queryClient.invalidateQueries({ queryKey: [["chat"]] }).catch(() => undefined);
  };

  const send = useMutation(
    chat.sendMessage.mutationOptions({
      // Never resume an offline send under a later signed-in account.
      networkMode: "always",
      retry: false,
      onError: (error: unknown) => { if (mounted.current) toast.error(tError(error)); },
    }),
  );
  const typing = useMutation(chat.typing.mutationOptions({ networkMode: "always", retry: false, onError: () => undefined }));
  const gifConfigured = useGifConfigured();

  /** Send with a clientMessageId + optimistic local copy (Etap 1). */
  function sendWithOptimistic(
    payload: Record<string, unknown>,
    preview: Partial<OptimisticSend>,
    onSubmitConfirmed?: () => void,
    plainDraft?: Draft,
  ) {
    if (sendingRef.current) return;
    sendingRef.current = true;
    // The local revision is a receipt only for exactly this plain-text
    // payload. An edit, attachment, scheduled send or reply gets a fresh ID.
    // Reopening a draft after a lost response must not send it twice.
    const clientMessageId = plainDraft && plainDraft.revision.length <= 100 && plainDraft.revision
      ? plainDraft.revision : localId();
    const submittedAtEdit = editSequence.current;
    if (plainDraft && onOptimistic) setDraft(null);
    let confirmed = false;
    const onConfirmed = () => {
      if (confirmed) return;
      confirmed = true;
      onSubmitConfirmed?.();
      if (!mounted.current) return;
      if (replyTo) onClearReply?.(replyTo.id);
      setPanel((current) => current === panel ? "none" : current);
    };
    const fullPayload = { ...payload, clientMessageId };
    onOptimistic?.({
      clientMessageId,
      content: preview.content ?? null,
      mediaType: preview.mediaType ?? null,
      mediaName: preview.mediaName ?? null,
      mediaUrl: preview.mediaUrl ?? null,
      sticker: preview.sticker ?? null,
      payload: fullPayload,
      onConfirmed,
    });
    // mutate callbacks do not survive unmount. Settle the submitted snapshot,
    // not the latest render of the composer or its replacement.
    void send.mutateAsync(fullPayload).then(
      () => {
        onConfirmed();
        void invalidate();
      },
      () => {
        if (!mounted.current) return;
        onOptimisticError?.(clientMessageId);
        if (!confirmed && plainDraft && editSequence.current === submittedAtEdit) {
          setDraft(current => current ?? plainDraft);
        }
      },
    ).finally(() => { sendingRef.current = false; });
  }

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      discardRef.current = true;
      recorderRef.current?.stream.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const fullscreen = useFullscreen<HTMLDivElement>();
  const richEditor = useRichTextEditor({ value: text, onChange: onTextChange, textareaRef });

  // Keep the same input/selection as the composer gains height. Older
  // engines without field-sizing still grow for pasted/multiline drafts.
  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (!input || (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content"))) return;
    let lastWidth = input.clientWidth;
    const resize = () => {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    };
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (lastWidth === input.clientWidth) return;
      lastWidth = input.clientWidth;
      resize();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [text, recording, disabled]);

  function onTextChange(value: string) {
    editSequence.current++;
    const next = value ? { revision: localId(), text: value } : null;
    setDraft(next);
    // Persist only explicit input, never a mount, a stale render or a File.
    try {
      if (next) window.localStorage.setItem(draftKey, JSON.stringify(next));
      else window.localStorage.removeItem(draftKey);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
    const now = Date.now();
    if (value.trim() && now - lastTypingRef.current > 3000) {
      lastTypingRef.current = now;
      typing.mutate({ conversationId });
    }
  }

  async function submit() {
    const content = text.trim();
    if ((!content && !attachment) || sendingRef.current || uploadingRef.current || send.isPending || uploading) return;
    if (scheduledAt && new Date(scheduledAt).getTime() <= Date.now()) {
      toast.error(t("error.scheduledFuture"));
      return;
    }
    let media: Awaited<ReturnType<typeof uploadChatFile>> | null = null;
    if (attachment) {
      uploadingRef.current = true;
      setUploading(true);
      try {
        media = await uploadChatFile(attachment, conversationId);
        if (!mounted.current) return;
      } catch {
        if (!mounted.current) return;
        toast.error(t("chat.uploadFailed"));
        setUploading(false);
        return;
      } finally {
        uploadingRef.current = false;
      }
      setUploading(false);
    }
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
      () => {
        if (content && draft) {
          try {
            if (loadDraft(draftKey)?.revision === draft.revision) window.localStorage.removeItem(draftKey);
          } catch { /* Storage may have been disabled mid-send. */ }
          window.dispatchEvent(new CustomEvent(draftSent, { detail: { key: draftKey, revision: draft.revision } }));
        }
        if (!mounted.current) return;
        if (scheduledAt) toast.success(t("chat.scheduledToast"));
        setAttachment((current) => current === attachment ? null : current);
        setScheduledAt((current) => current === scheduledAt ? "" : current);
      },
      !attachment && !replyTo && !scheduledAt && !disappearing && draft ? draft : undefined,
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
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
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
        if (discardRef.current || !mounted.current) return;
        const type = (recorder.mimeType || "audio/webm").split(";")[0] ?? "audio/webm";
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const file = new File(chunksRef.current, `voice.${extension}`, { type });
        setUploading(true);
        try {
          const media = await uploadChatFile(file, conversationId);
          if (!mounted.current) return;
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
          if (mounted.current) toast.error(t("chat.uploadFailed"));
        } finally {
          setUploading(false);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      if (mounted.current) toast.error(t("chat.micDenied"));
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
          void invalidate();
          setPanel((current) => current === "poll" ? "none" : current);
          setPollQuestion("");
          setPollOptions(["", ""]);
        },
      },
    );
  }

  const toolButton =
    "flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-card-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-card-foreground disabled:opacity-50";

  const expiryOption = DISAPPEARING_OPTIONS.find(option => option.seconds === disappearing);
  const hasSendOptions = Boolean(scheduledAt || disappearing);

  if (disabled) {
    return (
      <p className="border-t border-border px-4 py-4 text-center text-sm text-muted-foreground">
        {t("chat.channelReadOnly")}
      </p>
    );
  }

  // A bounded picker floats above the Add button, not across the whole
  // thread. Moving back to the editor/outside dismisses the picker,
  // while keyboard dismissal restores focus to its launcher.
  const panelOverlay = (name: Panel, label: string, children: ReactNode) => (
    <AnchoredOverlay
      open={panel === name}
      onClose={() => setPanel("none")}
      anchor={optionsRef}
      side="top"
      align="start"
      offset={8}
      role="dialog"
      aria-label={label}
      autoFocus
      className="w-[min(24rem,calc(100dvw-1.25rem))] rounded-2xl"
    >
      {children}
    </AnchoredOverlay>
  );

  return (
    <div
      ref={fullscreen.ref}
      className={`room-thread-composer shrink-0 border-t border-border bg-card px-2.5 pt-2.5 sm:px-3 ${fullscreen.className} ${fullscreen.isFullscreen ? "flex flex-col justify-end overflow-y-auto pb-[max(0.75rem,env(safe-area-inset-bottom))]" : "max-h-[70%] overflow-y-auto overscroll-contain pb-2.5"}`}
    >
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-xl bg-accent px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 truncate">
            <span className="font-semibold">{t("chat.replyingTo", { name: replyTo.sender.name })}</span>{" "}
            <span className="text-muted-foreground">{replyTo.content ? <RichText content={replyTo.content} mode="snippet" /> : t("chat.previewFile")}</span>
          </span>
          <button type="button" aria-label={t("chat.cancelReply")} onClick={() => onClearReply?.(replyTo.id)} className={toolButton}>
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
            data-overlay-autofocus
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
            data-overlay-autofocus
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
          {hasSendOptions && (
            <div className="thread-compose-options">
              {scheduledAt && (
                <button type="button" className="thread-compose-option" aria-pressed={panel === "schedule"} onClick={() => showPicker("schedule")}>
                  <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
                  <span>{t("chat.scheduledFor", { date: formatShortDateTime(scheduledAt, language) })}</span>
                </button>
              )}
              {disappearing > 0 && expiryOption && (
                <button type="button" className="thread-compose-option" aria-pressed={panel === "disappearing"} onClick={() => showPicker("disappearing")}>
                  <Timer className="size-4 shrink-0" aria-hidden="true" />
                  <span>{t("chat.disappearing")}: {t(expiryOption.key)}</span>
                </button>
              )}
            </div>
          )}

          {(formattingOpen || fullscreen.isFullscreen) && (
            <div className="thread-compose-formatting">
              <RichTextToolbar
                editor={richEditor}
                variant="composer"
                className="min-w-0 flex-1"
                fullscreen={{ isFullscreen: fullscreen.isFullscreen, onToggle: () => void fullscreen.toggle() }}
              />
              {!fullscreen.isFullscreen && (
                <button
                  type="button"
                  aria-label={t("common.close")}
                  title={t("common.close")}
                  className={toolButton}
                  onClick={() => {
                    setFormattingOpen(false);
                    textareaRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          <div className="thread-compose-desk">
            {/* One action drawer at every viewport, including narrow desktop
                conversations and mini-chat. Keep file input mounted here so
                the native file chooser is always reachable. */}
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
            <DropdownMenu onOpenChange={open => { if (open) cancelPickerHandoff(); }} onOpenChangeComplete={finishMenuHandoff}>
              <DropdownMenuTrigger
                render={<button ref={optionsRef} type="button" className={`${toolButton} thread-compose-add`} aria-label={t("composer.options")} title={t("composer.options")} />}
              >
                <Plus className="size-5" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-60 motion-reduce:animate-none">
                <DropdownMenuItem className="min-h-11 wrap-anywhere" onClick={() => fileRef.current?.click()}>
                  <Paperclip aria-hidden="true" />{t("chat.attach")}
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11 wrap-anywhere" onClick={() => showFromMenu("stickers")}>
                  <Sticker aria-hidden="true" />{t("chat.stickers")}
                </DropdownMenuItem>
                {gifConfigured && (
                  <DropdownMenuItem className="min-h-11 wrap-anywhere" onClick={() => showFromMenu("gif")}>
                    {t("etap1.gif")}
                  </DropdownMenuItem>
                )}
                {!compact && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="min-h-11 wrap-anywhere" onClick={() => showFromMenu("poll")}>
                      <BarChart3 aria-hidden="true" />{t("chat.poll")}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-11 wrap-anywhere" onClick={() => showFromMenu("schedule")}>
                      <CalendarClock aria-hidden="true" />{t("chat.schedule")}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-11 wrap-anywhere" onClick={() => showFromMenu("disappearing")}>
                      <Timer aria-hidden="true" />{t("chat.disappearing")}
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem className="min-h-11 wrap-anywhere" checked={formattingOpen || fullscreen.isFullscreen}
                  disabled={fullscreen.isFullscreen} onCheckedChange={setFormattingOpen} closeOnClick>
                  <Type aria-hidden="true" />{t("format.toolbar")}
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="thread-compose-field">
              <textarea
                ref={textareaRef}
                value={text}
                rows={1}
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
                className="text-card-foreground"
              />
            </div>

            {text.trim() || attachment ? (
              <Button
                type="button"
                size="icon"
                className="size-11 shrink-0 rounded-full bg-foreground text-background hover:bg-foreground hover:text-background"
                aria-label={t("chat.send")}
                disabled={send.isPending || uploading}
                onClick={() => void submit()}
              >
                <SendHorizontal className="size-5" aria-hidden="true" />
              </Button>
            ) : (
              <button type="button" aria-label={t("chat.recordVoice")} title={t("chat.recordVoice")} className={toolButton} disabled={uploading} onClick={() => void startRecording()}>
                <Mic className="size-5" aria-hidden="true" />
              </button>
            )}
          </div>
        </>
      )}
      {saveFailed && text && (
        <p className="mt-1 px-2 text-xs text-destructive" role="status">{t("composer.draftNotSaved")}</p>
      )}
      {uploading && (
        <p className="mt-1 px-2 text-xs text-muted-foreground" role="status">
          {t("chat.uploading")}
        </p>
      )}
    </div>
  );
}
