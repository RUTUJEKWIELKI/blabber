import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BarChart3, CalendarClock, ImagePlus, Link2, Send, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ImageUploadButton } from "@/components/image-upload-button";
import { useI18n } from "@/lib/i18n";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { trpc } from "@/utils/trpc";
import { ENV } from "@/env";
import { QuotedPost } from "./post-extras";
import type { FeedPost } from "./post-card";

export const MAX_POST_LENGTH = 280;

function draftKey(parentId?: string) {
  return parentId ? `incommon:draft:reply:${parentId}` : "incommon:draft:post";
}

export type LocalDraft = { key: string; content: string; parentId: string | null; updatedAt: string };
export function listLocalDrafts(): LocalDraft[] {
  try {
    const rows: LocalDraft[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith("incommon:draft:")) continue;
      const content = window.localStorage.getItem(key) ?? "";
      if (!content.trim()) continue;
      rows.push({ key, content, parentId: key.startsWith("incommon:draft:reply:") ? key.slice("incommon:draft:reply:".length) : null, updatedAt: window.localStorage.getItem(`${key}:updated`) ?? "" });
    }
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch { return []; }
}
export function deleteLocalDraft(key: string) {
  try { window.localStorage.removeItem(key); window.localStorage.removeItem(`${key}:updated`); } catch {}
}
function readDraft(parentId?: string) {
  try {
    return window.localStorage.getItem(draftKey(parentId)) ?? "";
  } catch {
    return "";
  }
}

export function PostComposer({
  currentUser,
  parentId,
  placeholder,
  autoFocus = false,
  onPosted,
  className,
  quotedPost,
  initialContent,
}: {
  currentUser: { id: string; name: string; image?: string | null };
  parentId?: string;
  quotedPost?: FeedPost;
  initialContent?: string;
  placeholder?: string;
  autoFocus?: boolean;
  onPosted?: (post: unknown) => void;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const { t, tMessage } = useI18n();
  const fieldId = useId();
  const [content, setContent] = useState(() => initialContent ?? readDraft(parentId));
  const [error, setError] = useState<string | null>(null);
  const restoredDraft = useRef(content.length > 0);
  const [showPoll, setShowPoll] = useState(false);
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [showImage, setShowImage] = useState(false);
  const [imageUrl, setImageUrl] = useState("");
  const [imageAlt, setImageAlt] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  const [schedule, setSchedule] = useState("");
  const [linkPreview, setLinkPreview] = useState<null | { url: string; title?: string; description?: string; image?: string; siteName?: string }>(null);
  const [linkLoading, setLinkLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<Array<{ label: string; insert: string }>>([]);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const firstUrl = useMemo(() => content.match(/https?:\/\/[^\s<>"]+/)?.[0]?.replace(/[),.!?;:]+$/, "") ?? "", [content]);
  useEffect(() => {
    if (!firstUrl) { setLinkPreview(null); return; }
    const timeout = window.setTimeout(async () => {
      setLinkLoading(true);
      try {
        const server = ENV.VITE_SERVER_URL.replace(/\/$/, "");
        const response = await fetch(`${server}/link-preview?url=${encodeURIComponent(firstUrl)}`, { credentials: "include" });
        if (response.ok) setLinkPreview(await response.json());
        else setLinkPreview(null);
      } catch { setLinkPreview(null); } finally { setLinkLoading(false); }
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [firstUrl]);

  useEffect(() => {
    try {
      if (content) { window.localStorage.setItem(draftKey(parentId), content); window.localStorage.setItem(`${draftKey(parentId)}:updated`, new Date().toISOString()); }
      else { window.localStorage.removeItem(draftKey(parentId)); window.localStorage.removeItem(`${draftKey(parentId)}:updated`); }
    } catch {
      // Drafts are a convenience; posting must work without storage.
    }
  }, [content, parentId]);

  const createPost = useMutation(
    trpc.post.create.mutationOptions({
      onSuccess: async (post) => {
        setContent("");
        setImageUrl("");
        setImageAlt("");
        setShowImage(false);
        restoredDraft.current = false;
        setError(null);
        toast.success(schedule ? t("composer.scheduled") : parentId ? t("composer.replyPosted") : t("composer.published"));
        await queryClient.invalidateQueries();
        onPosted?.(post);
      },
      onError: (mutationError) => {
        setError(mutationError.message);
      },
    }),
  );

  const remaining = MAX_POST_LENGTH - content.length;
  const canSubmit = content.trim().length > 0 && content.length <= MAX_POST_LENGTH;
  const progress = Math.min(content.length / MAX_POST_LENGTH, 1);
  const circumference = 2 * Math.PI * 9;

  async function handleImageFile(file: File) {
    if (parentId || uploadingImage) return;
    setShowImage(true);
    setUploadingImage(true);
    setError(null);
    try {
      setImageUrl(await uploadImage(file, "post"));
    } catch (uploadError) {
      // Dictionary key for client failures, API message otherwise;
      // tMessage localizes both at render time.
      setError(
        uploadErrorKey(uploadError) ??
          (uploadError instanceof Error ? uploadError.message : "upload.failed"),
      );
    } finally {
      setUploadingImage(false);
    }
  }

  function submit() {
    if (!canSubmit || createPost.isPending || uploadingImage) return;
    setError(null);
    const options = showPoll ? pollOptions.map((o) => o.trim()).filter(Boolean) : [];
    if (showPoll && options.length < 2) { setError("composer.pollMinOptions"); return; }
    createPost.mutate({
      content: content.trim(), parentId: parentId ?? null,
      quotedPostId: quotedPost?.id ?? null,
      imageUrl: showImage && imageUrl.trim() ? imageUrl.trim() : null,
      imageAlt: showImage && imageAlt.trim() ? imageAlt.trim() : null,
      linkUrl: linkPreview?.url ?? null,
      linkTitle: linkPreview?.title ?? null,
      linkDescription: linkPreview?.description ?? null,
      linkImage: linkPreview?.image ?? null,
      scheduledAt: schedule ? new Date(schedule).toISOString() : null,
      pollOptions: options.length >= 2 ? options : undefined,
    });
  }

  async function updateSuggestions(value: string, caret: number) {
    const before = value.slice(0, caret);
    const match = before.match(/([@#])([\p{L}\p{N}_]{1,30})$/u);
    if (!match) { setSuggestions([]); return; }
    try {
      const result = await queryClient.fetchQuery(trpc.post.autocomplete.queryOptions({ query: match[2]! }));
      const items = match[1] === "@"
        ? result.users.filter((u: any) => u.username).map((u: any) => ({ label: `@${u.username} · ${u.name}`, insert: `@${u.username} ` }))
        : result.hashtags.map((tag: string) => ({ label: `#${tag}`, insert: `#${tag} ` }));
      setSuggestions(items); setSuggestionIndex(0);
    } catch { setSuggestions([]); }
  }
  function applySuggestion(item: { insert: string }) {
    const caret = textareaRef.current?.selectionStart ?? content.length;
    const before = content.slice(0, caret).replace(/[@#][\p{L}\p{N}_]{1,30}$/u, item.insert);
    setContent(before + content.slice(caret));
    setSuggestions([]);
    textareaRef.current?.focus();
  }
  return (
    <form
      className={cn(
        "rounded-panel border border-border bg-card p-4 sm:p-5",
        dragOver && "outline-2 outline-dashed outline-offset-2 outline-ring",
        className,
      )}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onDragEnter={(event) => {
        if (parentId || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragOver(true);
      }}
      onDragOver={(event) => {
        if (parentId || !event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragOver(false);
      }}
      onDrop={(event) => {
        if (parentId) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        const file = event.dataTransfer.files[0];
        if (file) void handleImageFile(file);
      }}
    >
      <div className="flex min-w-0 gap-3">
        <UserAvatar name={currentUser.name} image={currentUser.image} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <label htmlFor={fieldId} className="sr-only">
            {parentId ? t("composer.writeReply") : t("composer.writePost")}
          </label>
          <textarea
            id={fieldId}
            data-post-composer={!parentId ? true : undefined}
            value={content}
            autoFocus={autoFocus}
            maxLength={MAX_POST_LENGTH}
            rows={3}
            placeholder={placeholder ?? t("composer.placeholder")}
            ref={textareaRef}
            aria-autocomplete="list"
            aria-expanded={suggestions.length > 0}
            onChange={(event) => { setContent(event.target.value); void updateSuggestions(event.target.value, event.target.selectionStart ?? event.target.value.length); }}
            onPaste={(event) => {
              if (parentId) return;
              const file = [...event.clipboardData.items]
                .find((item) => item.kind === "file" && item.type.startsWith("image/"))
                ?.getAsFile();
              if (!file) return;
              event.preventDefault();
              void handleImageFile(file);
            }}
            onKeyDown={(event) => {
              if (suggestions.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                setSuggestionIndex((i) => (i + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
              } else if (suggestions.length && (event.key === "Enter" || event.key === "Tab")) {
                event.preventDefault(); applySuggestion(suggestions[suggestionIndex]!);
              } else if (event.key === "Escape") setSuggestions([]);
              else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                submit();
              }
            }}
            className="min-h-20 w-full resize-none bg-transparent font-display text-lg leading-7 text-foreground outline-none placeholder:text-muted-foreground"
            aria-describedby={error ? `${fieldId}-error` : `${fieldId}-hint`}
            aria-invalid={Boolean(error)}
          />

          {quotedPost && <QuotedPost post={quotedPost} />}
          {suggestions.length > 0 && (
            <ul role="listbox" aria-label={t("composer.suggestions")} className="mt-2 overflow-hidden rounded-control border border-border bg-card">
              {suggestions.map((item, index) => (
                <li key={item.insert}><button type="button" role="option" aria-selected={index === suggestionIndex} onMouseDown={(e) => { e.preventDefault(); applySuggestion(item); }} className={`min-h-11 w-full cursor-pointer px-3 text-left text-sm ${index === suggestionIndex ? "bg-accent font-semibold" : ""}`}>{item.label}</button></li>
              ))}
            </ul>
          )}
          {linkLoading && <p className="mt-2 text-xs text-muted-foreground" role="status">{t("composer.loadingPreview")}</p>}
          {linkPreview && (
            <div className="mt-3 flex gap-3 rounded-panel border border-border bg-background p-3">
              {linkPreview.image && <img src={linkPreview.image} alt="" className="size-16 shrink-0 rounded-control object-cover" />}
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{linkPreview.title || linkPreview.url}</p>{linkPreview.description && <p className="line-clamp-2 text-sm text-muted-foreground">{linkPreview.description}</p>}<p className="truncate text-xs text-muted-foreground">{linkPreview.siteName || linkPreview.url}</p></div>
              <button type="button" aria-label={t("composer.removePreview")} className="min-h-11 min-w-11 cursor-pointer text-muted-foreground" onClick={() => setLinkPreview(null)}><X className="size-4" aria-hidden="true" /></button>
            </div>
          )}
          {!parentId && (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap gap-1">
                <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-pressed={showPoll} onClick={() => setShowPoll((v) => !v)}><BarChart3 className="size-4" aria-hidden="true" /> {t("composer.poll")}</Button>
                <Button type="button" variant="ghost" size="sm" className="min-h-11" aria-pressed={showImage} onClick={() => setShowImage((v) => !v)}><ImagePlus className="size-4" aria-hidden="true" /> {t("composer.image")}</Button>
                <label className="inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm text-muted-foreground"><CalendarClock className="size-4" aria-hidden="true" /> {t("composer.schedule")}
                  <input type="datetime-local" value={schedule} onChange={(e) => setSchedule(e.target.value)} aria-label={t("composer.scheduleTime")} className="min-h-11 rounded-control border border-control-border bg-background px-2 text-sm text-foreground" />
                </label>
              </div>
              {showPoll && <div className="space-y-2 rounded-panel border border-border bg-background p-3">
                <p className="text-xs text-muted-foreground">{t("composer.pollEnds24")}</p>
                {pollOptions.map((option, index) => (
                  <label key={index} className="block text-sm">{t("composer.optionN", { count: index + 1 })}
                    <input value={option} maxLength={80} onChange={(e) => setPollOptions(pollOptions.map((o, i) => i === index ? e.target.value : o))} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-card px-3 text-base" /></label>
                ))}
                {pollOptions.length < 4 && <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setPollOptions([...pollOptions, ""])}>{t("composer.addOption")}</Button>}
              </div>}
              {showImage && <div className="space-y-2 rounded-panel border border-border bg-background p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <ImageUploadButton label={t("upload.chooseImage")} uploading={uploadingImage} onFile={(file) => void handleImageFile(file)} />
                  <span className="text-xs text-muted-foreground">{t("upload.formatsHint")}</span>
                </div>
                <p className="text-xs text-muted-foreground">{t("upload.dropHint")}</p>
                <span role="status" className="sr-only">{uploadingImage ? t("upload.uploading") : ""}</span>
                <label className="block text-sm">{t("composer.imageUrl")}<input type="url" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://example.com/photo.jpg" className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-card px-3 text-base" /></label>
                <label className="block text-sm">{t("composer.altText")}<input value={imageAlt} maxLength={300} onChange={(e) => setImageAlt(e.target.value)} placeholder={t("composer.altPlaceholder")} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-card px-3 text-base" /></label>
                {imageUrl && <div className="relative">
                  <img src={imageUrl} alt={imageAlt} className="max-h-64 w-full rounded-control object-cover" />
                  <button type="button" aria-label={t("upload.removeImage")} onClick={() => { setImageUrl(""); setImageAlt(""); }} className="absolute top-2 right-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-control border border-border bg-card text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"><X className="size-4" aria-hidden="true" /></button>
                </div>}
              </div>}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p id={`${fieldId}-hint`} className="flex items-center gap-2 text-xs text-muted-foreground">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="-rotate-90">
                <circle cx="12" cy="12" r="9" fill="none" stroke="var(--border)" strokeWidth="2.5" />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke={remaining <= 20 ? "var(--destructive)" : "var(--primary)"}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={circumference * (1 - progress)}
                />
              </svg>
              <span aria-live="polite" aria-atomic="true">
                {t("count.charactersLeft", { count: remaining })}
              </span>
              {content.length > 0 && (
                <span className="hidden sm:inline">
                  &middot; {restoredDraft.current ? t("composer.draftRestored") : t("composer.draftSaved")}
                </span>
              )}
              <span className="hidden lg:inline">&middot; {t("composer.ctrlEnter")}</span>
            </p>
            <Button type="submit" className="min-h-11 px-4" disabled={!canSubmit || createPost.isPending || uploadingImage}>
              {createPost.isPending ? (
                t("composer.posting")
              ) : (
                <>
                  <Send className="size-4" aria-hidden="true" />
                  {schedule ? t("composer.schedule") : parentId ? t("composer.reply") : t("composer.post")}
                </>
              )}
            </Button>
          </div>

          {error && (
            <p id={`${fieldId}-error`} className="mt-3 text-sm text-destructive" role="alert">
              {tMessage(error)}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}
