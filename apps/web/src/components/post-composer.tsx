import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@blabber/ui/components/button";
import { AnchoredOverlay } from "@blabber/ui/components/overlay";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, ArrowUp, BarChart3, CalendarClock, Check, Eye, FileText,
  Globe2, ImagePlus, ListOrdered, Loader2, LockKeyhole, PenLine, SlidersHorizontal, Users, X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { PostComposerDetails } from "./post-composer-details";
import { useI18n } from "@/lib/i18n";
import { deleteLocalDraft, readDraft, resolveDraftKey, saveDraft, type DraftOptions } from "@/lib/drafts";
import { formatDateTime } from "@/lib/format";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { trpc } from "@/utils/trpc";
import { getServerOrigin } from "@/lib/server-url";
import { QuotedPost } from "./post-extras";
import { MarkdownLite, readingTimeMinutes } from "./social/markdown";
import type { FeedPost } from "./post-card";

export const MAX_POST_LENGTH = 280;
export const MAX_THREAD_LENGTH = 5600;
export const MAX_ARTICLE_LENGTH = 20000;

export type ComposerMode = "post" | "thread" | "article";

const modes = [
  { value: "post", icon: PenLine },
  { value: "thread", icon: ListOrdered },
  { value: "article", icon: FileText },
] as const;

const toolClass = "min-h-11 min-w-11 gap-1.5 rounded-xl px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary-text aria-expanded:bg-primary/10 aria-expanded:text-primary-text";

/** Split long text into post-sized thread parts (preview + count). */
export function splitThreadPreview(text: string, maxLength = MAX_POST_LENGTH): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLength) return [clean];
  const parts: string[] = [];
  let rest = clean;
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength + 1);
    let cut = window.lastIndexOf("\n\n");
    if (cut < maxLength * 0.4) cut = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "), window.lastIndexOf("? "));
    if (cut >= maxLength * 0.4) cut += 1;
    else {
      cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = maxLength;
    }
    const part = rest.slice(0, cut).trim();
    if (part) parts.push(part);
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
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
  initialOptions,
  draftKey: draftKeyProp,
}: {
  currentUser: { id: string; name: string; image?: string | null };
  parentId?: string;
  quotedPost?: FeedPost;
  initialContent?: string;
  initialOptions?: DraftOptions;
  /** Stable draft identity when editing an existing draft (A04). */
  draftKey?: string;
  placeholder?: string;
  autoFocus?: boolean;
  onPosted?: (post: unknown) => void;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const { t, tMessage, language, formatNumber } = useI18n();
  const fieldId = useId();
  // One stable draft identity per account + context (post / reply /
  // quote). Editing an existing draft writes back to its exact key, so
  // autosave updates in place instead of creating duplicates (A04).
  const [draftIdentity] = useState(() => {
    try {
      const key = draftKeyProp ?? resolveDraftKey(window.localStorage, currentUser.id, parentId, quotedPost?.id);
      return { key, stored: readDraft(window.localStorage, key) };
    } catch {
      return { key: draftKeyProp ?? "", stored: null };
    }
  });
  const storedOptions: DraftOptions = initialOptions ?? draftIdentity.stored?.options ?? {};
  const [content, setContent] = useState(() => initialContent ?? draftIdentity.stored?.content ?? "");
  const fullscreen = useFullscreen<HTMLFormElement>();
  const [error, setError] = useState<string | null>(null);
  const restoredDraft = useRef(Boolean(draftIdentity.stored && (draftIdentity.stored.content || Object.keys(draftIdentity.stored.options).length)));
  const [showPoll, setShowPoll] = useState(Boolean(storedOptions.showPoll));
  const [pollOptions, setPollOptions] = useState(storedOptions.pollOptions?.length ? storedOptions.pollOptions : ["", ""]);
  const [showImage, setShowImage] = useState(storedOptions.showImage ?? Boolean(storedOptions.imageUrl || storedOptions.gallery?.length));
  const [imageUrl, setImageUrl] = useState(storedOptions.imageUrl ?? "");
  const [imageAlt, setImageAlt] = useState(storedOptions.imageAlt ?? "");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  const [schedule, setSchedule] = useState(storedOptions.schedule ?? "");
  const [linkPreview, setLinkPreview] = useState<null | { url: string; title?: string; description?: string; image?: string; siteName?: string }>(null);
  const [linkLoading, setLinkLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<Array<{ label: string; insert: string }>>([]);
  // Etap 3 publishing editor state.
  const [mode, setMode] = useState<ComposerMode>(storedOptions.mode ?? "post");
  const [articleTitle, setArticleTitle] = useState(storedOptions.articleTitle ?? "");
  const [visibility, setVisibility] = useState<"public" | "friends" | "closeFriends" | "list" | "onlyMe">((storedOptions.visibility as "public" | "friends" | "closeFriends" | "list" | "onlyMe") ?? "public");
  const [friendsListId, setFriendsListId] = useState(storedOptions.friendsListId ?? "");
  const [spoiler, setSpoiler] = useState(Boolean(storedOptions.spoiler));
  const [contentWarning, setContentWarning] = useState(storedOptions.contentWarning ?? "");
  const [replyPolicy, setReplyPolicy] = useState<"everyone" | "following" | "friends" | "nobody">((storedOptions.replyPolicy as "everyone" | "following" | "friends" | "nobody") ?? "everyone");
  const [quotePolicy, setQuotePolicy] = useState<"everyone" | "nobody">((storedOptions.quotePolicy as "everyone" | "nobody") ?? "everyone");
  const [gallery, setGallery] = useState<string[]>(storedOptions.gallery ?? []);
  const [showPreview, setShowPreview] = useState(false);
  const [focused, setFocused] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(draftIdentity.stored?.updatedAt || null);
  const friendsOverview = useQuery({ ...trpc.social.friendsOverview.queryOptions(), enabled: !parentId && !quotedPost });
  const friendLists = friendsOverview.data?.lists ?? [];
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const suggestionRequest = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const optionsButtonRef = useRef<HTMLButtonElement>(null);
  const optionsPanelId = useId();
  // Synchronous guard: isPending flips after a render, so a fast
  // double Enter/click could otherwise submit twice (A23).
  const submittingRef = useRef(false);
  const richEditor = useRichTextEditor({ value: content, onChange: setContent, textareaRef });
  const firstUrl = useMemo(() => content.match(/https?:\/\/[^\s<>"]+/)?.[0]?.replace(/[),.!?;:]+$/, "") ?? "", [content]);
  useEffect(() => {
    setLinkPreview(null);
    setLinkLoading(false);
    if (!firstUrl || mode !== "post") return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLinkLoading(true);
      try {
        const response = await fetch(`${getServerOrigin()}/link-preview?url=${encodeURIComponent(firstUrl)}`, {
          credentials: "include",
          signal: controller.signal,
        });
        const preview = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setLinkPreview(preview);
      } catch {
        // A preview is optional; the original link is still in the text.
      } finally {
        if (!controller.signal.aborted) setLinkLoading(false);
      }
    }, 700);
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [firstUrl, mode]);

  // Autosave content + attachments/options as one record. saveDraft
  // no-ops when the snapshot is unchanged, so opening the composer (or
  // /drafts) never moves updatedAt; only a real edit does (A04).
  useEffect(() => {
    if (!draftIdentity.key) {
      setSaveFailed(Boolean(content.trim() || articleTitle || imageUrl || gallery.length || showPoll || schedule));
      return;
    }
    try {
      const result = saveDraft(window.localStorage, draftIdentity.key, {
        content,
        options: {
          mode, articleTitle, imageUrl, imageAlt, gallery,
          showPoll, pollOptions, showImage, schedule,
          visibility, friendsListId, spoiler, contentWarning,
          replyPolicy, quotePolicy,
        },
      });
      if (result.changed || result.failed || result.removed) restoredDraft.current = false;
      setSaveFailed(Boolean(result.failed));
      setSavedAt(result.updatedAt || null);
    } catch {
      setSaveFailed(true);
      setSavedAt(null);
    }
  }, [content, mode, articleTitle, imageUrl, imageAlt, gallery, showPoll, pollOptions, showImage, schedule, visibility, friendsListId, spoiler, contentWarning, replyPolicy, quotePolicy, draftIdentity.key]);

  const resetEditor = async () => {
    richEditor.resetHistory();
    setContent("");
    setArticleTitle("");
    setGallery([]);
    setSpoiler(false);
    setContentWarning("");
    setShowPreview(false);
    setOptionsOpen(false);
    dismissSuggestions();
    setImageUrl("");
    setImageAlt("");
    setShowImage(false);
    setShowPoll(false);
    setPollOptions(["", ""]);
    setSchedule("");
    setMode("post");
    setVisibility("public");
    setFriendsListId("");
    setReplyPolicy("everyone");
    setQuotePolicy("everyone");
    try {
      if (draftIdentity.key) deleteLocalDraft(window.localStorage, draftIdentity.key);
    } catch {
      // Storage can become inaccessible while a post is being submitted.
    }
    restoredDraft.current = false;
    setError(null);
    await queryClient.invalidateQueries();
  };
  const createPost = useMutation(
    trpc.post.create.mutationOptions({
      onSuccess: async (post) => {
        toast.success(schedule ? t("composer.scheduled") : parentId ? t("composer.replyPosted") : t("composer.published"));
        await resetEditor();
        onPosted?.(post);
      },
      onError: (mutationError) => setError(mutationError.message),
      onSettled: () => { submittingRef.current = false; },
    }),
  );
  const setMeta = useMutation(trpc.social.setPostMeta.mutationOptions({}));
  const createThread = useMutation(
    trpc.social.createThread.mutationOptions({
      onSuccess: async (result) => {
        toast.success(t("social.threadPublished", { count: result.posts.length }));
        await resetEditor();
        onPosted?.(result);
      },
      onError: (mutationError) => setError(mutationError.message),
      onSettled: () => { submittingRef.current = false; },
    }),
  );
  const createArticle = useMutation(
    trpc.social.createArticle.mutationOptions({
      onSuccess: async (result) => {
        toast.success(t("social.articlePublished"));
        await resetEditor();
        onPosted?.(result);
      },
      onError: (mutationError) => setError(mutationError.message),
      onSettled: () => { submittingRef.current = false; },
    }),
  );
  const socialMeta = () => ({
    visibility,
    friendsListId: visibility === "list" && friendsListId ? friendsListId : null,
    spoiler,
    contentWarning: contentWarning.trim() || null,
    replyPolicy,
    quotePolicy,
    gallery: showImage && gallery.length ? gallery : undefined,
  });
  const metaIsDefault =
    visibility === "public" && !spoiler && !contentWarning.trim() && replyPolicy === "everyone" && quotePolicy === "everyone" && (!showImage || gallery.length === 0);

  const publishing = createPost.isPending || createThread.isPending || createArticle.isPending;
  const standalone = !parentId && !quotedPost;
  const optionsActive = visibility !== "public" || spoiler || Boolean(contentWarning.trim()) ||
    replyPolicy !== "everyone" || quotePolicy !== "everyone" || Boolean(schedule && mode === "post");
  const audience = {
    public: t("social.visibilityPublic"),
    friends: t("social.visibilityFriends"),
    closeFriends: t("social.visibilityCloseFriends"),
    onlyMe: t("social.visibilityOnlyMe"),
    list: friendLists.find((list: { id: string }) => list.id === friendsListId)?.name ??
      (friendsListId ? t("social.visibilityList") : t("social.visibilityPickList")),
  }[visibility];
  const AudienceIcon = visibility === "public" ? Globe2 : visibility === "onlyMe" ? LockKeyhole : Users;
  const expanded =
    fullscreen.isFullscreen || focused || autoFocus || Boolean(quotedPost) || content.length > 0 || mode !== "post" ||
    showPoll || showImage || optionsOpen || showPreview;
  const maxLength = parentId || quotedPost || mode === "post" ? MAX_POST_LENGTH : mode === "thread" ? MAX_THREAD_LENGTH : MAX_ARTICLE_LENGTH;
  const remaining = maxLength - content.length;
  const threadParts = useMemo(() => mode === "thread" ? splitThreadPreview(content) : [], [content, mode]);
  const canSubmit =
    content.trim().length > 0 &&
    content.length <= maxLength &&
    (mode !== "article" || Boolean(articleTitle.trim())) &&
    (visibility !== "list" || Boolean(friendsListId)) &&
    (mode !== "thread" || threadParts.length <= 20);
  const progress = Math.min(content.length / maxLength, 1);
  // Auto-height (A14): one line when empty, grows with the text up to a
  // cap (taller in fullscreen / article mode), then scrolls internally.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const cap = fullscreen.isFullscreen ? 520 : mode === "article" ? 360 : mode === "thread" ? 280 : 200;
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
  }, [content, mode, fullscreen.isFullscreen, expanded]);
  const circumference = 2 * Math.PI * 9;

  async function handleImageFile(file: File) {
    if (parentId || uploadingImage || publishing) return;
    // A paste/drop must not silently re-enable a disabled set of photos.
    if (!showImage && (imageUrl || gallery.length)) {
      setError("composer.imagesOff");
      return;
    }
    const useGallery = mode === "thread" || gallery.length > 0;
    if (gallery.length >= 8) return;
    setShowImage(true);
    setUploadingImage(true);
    setError(null);
    try {
      const url = await uploadImage(file, "post");
      if (useGallery) {
        setGallery((rows) => [...rows, url].slice(0, 8));
      } else {
        setImageUrl(url);
        if (imageUrl && imageUrl !== url) setImageAlt("");
      }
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
    if (submittingRef.current) return;
    if (!canSubmit || publishing || uploadingImage) return;
    submittingRef.current = true;
    dismissSuggestions();
    setError(null);
    if (!parentId && !quotedPost && mode === "thread") {
      createThread.mutate({ text: content.trim(), ...socialMeta() });
      return;
    }
    if (!parentId && !quotedPost && mode === "article") {
      createArticle.mutate({
        title: articleTitle.trim(),
        content: content.trim(),
        imageUrl: showImage ? (gallery[0] ?? (imageUrl.trim() || null)) : null,
        ...socialMeta(),
      });
      return;
    }
    const options = showPoll ? pollOptions.map((o) => o.trim()).filter(Boolean) : [];
    if (showPoll && options.length < 2) { submittingRef.current = false; setError("composer.pollMinOptions"); return; }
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
    }, {
      onSuccess: async (post: any) => {
        if (!parentId && !metaIsDefault && post?.id) {
          try {
            await setMeta.mutateAsync({ postId: post.id, ...socialMeta() });
            await queryClient.invalidateQueries();
          } catch (metaError) {
            setError(metaError instanceof Error ? metaError.message : "social.metaSaveFailed");
          }
        }
      },
    });
  }

  function dismissSuggestions() {
    suggestionRequest.current += 1;
    setSuggestions([]);
  }

  async function updateSuggestions(value: string, caret: number) {
    const request = ++suggestionRequest.current;
    const before = value.slice(0, caret);
    const match = before.match(/([@#])([\p{L}\p{N}_]{1,30})$/u);
    setSuggestions([]);
    if (!match) return;
    try {
      const result = await queryClient.fetchQuery(trpc.post.autocomplete.queryOptions({ query: match[2]! }));
      if (request !== suggestionRequest.current || textareaRef.current?.value !== value ||
          textareaRef.current.selectionStart !== caret) return;
      const items = match[1] === "@"
        ? result.users.filter((u: any) => u.username).map((u: any) => ({ label: `@${u.username} · ${u.name}`, insert: `@${u.username} ` }))
        : result.hashtags.map((tag: string) => ({ label: `#${tag}`, insert: `#${tag} ` }));
      setSuggestions(items); setSuggestionIndex(0);
    } catch {
      // Autocomplete is optional. A later request may already have succeeded.
    }
  }
  function applySuggestion(item: { insert: string }) {
    const caret = textareaRef.current?.selectionStart ?? content.length;
    const before = content.slice(0, caret).replace(/[@#][\p{L}\p{N}_]{1,30}$/u, item.insert);
    const next = before + content.slice(caret);
    richEditor.onValueChange(next);
    dismissSuggestions();
    textareaRef.current?.focus();
    requestAnimationFrame(() => {
      if (textareaRef.current?.value === next) textareaRef.current.setSelectionRange(before.length, before.length);
    });
  }
  return (
    <form
      ref={fullscreen.ref}
      className={cn(
        "@container min-w-0 rounded-2xl border border-border bg-card p-3 text-card-foreground shadow-(--shadow-card) transition-colors focus-within:border-primary/50 sm:p-4",
        fullscreen.className,
        fullscreen.isFullscreen && "overflow-y-auto overscroll-contain rounded-none border-0 p-4 sm:p-6",
        dragOver && "outline-2 outline-dashed outline-offset-2 outline-ring",
        !fullscreen.isFullscreen && className,
      )}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        // Escape dismisses suggestions before Options and fullscreen.
        if (event.key === "Escape" && !event.defaultPrevented && optionsOpen && suggestions.length === 0) {
          event.preventDefault();
          event.stopPropagation();
          setOptionsOpen(false);
          optionsButtonRef.current?.focus();
        }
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
      <section
        className={cn("min-w-0 space-y-3", fullscreen.isFullscreen && "mx-auto w-full max-w-[720px]")}
      >
        {standalone && (
          <header className="flex items-center gap-2">
            <section
              role="group"
              aria-label={t("social.composerMode")}
              className="flex min-w-0 flex-1 items-stretch gap-0.5 rounded-xl bg-muted/70 p-1"
            >
              {modes.map(({ value, icon: Icon }) => (
                <Button
                  key={value}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={mode === value}
                  disabled={publishing || uploadingImage}
                  onClick={() => setMode(value)}
                  className={cn(
                    "min-w-0 flex-auto rounded-lg px-1 text-xs @xs:px-2 @xs:text-sm",
                    mode === value
                      ? "bg-card font-semibold text-primary-text shadow-(--shadow-card) hover:bg-card"
                      : "font-medium text-muted-foreground hover:bg-card/60 hover:text-foreground",
                  )}
                >
                  <Icon aria-hidden="true" className="hidden size-4 @sm:block" />
                  {t(`social.mode.${value}`)}
                </Button>
              ))}
            </section>
          </header>
        )}

        <header className="flex min-w-0 items-center gap-2.5">
          <UserAvatar name={currentUser.name} image={currentUser.image} className="size-9 shrink-0 text-xs" />
          <section className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground" title={currentUser.name}>{currentUser.name}</p>
            {standalone && (
              <p
                className={cn("mt-0.5 flex items-center gap-1 text-xs", visibility === "public" ? "text-muted-foreground" : "font-medium text-primary-text")}
                title={`${t("social.visibility")}: ${audience}`}
              >
                <AudienceIcon aria-hidden="true" className="size-3.5 shrink-0" />
                <small className="truncate text-xs">{audience}</small>
              </p>
            )}
          </section>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("social.preview")}
            title={t("social.preview")}
            aria-pressed={showPreview}
            onClick={() => setShowPreview((open) => !open)}
            className={toolClass}
          >
            <Eye className="size-4.5" aria-hidden="true" />
            <small className="hidden text-sm @xs:inline">{t("social.preview")}</small>
          </Button>
          {fullscreen.isFullscreen && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("format.exitFullscreen")}
              title={t("format.exitFullscreen")}
              onClick={() => void fullscreen.exit()}
              className="rounded-xl text-muted-foreground"
            >
              <X className="size-5" aria-hidden="true" />
            </Button>
          )}
        </header>

        <fieldset className="min-w-0 space-y-3" disabled={publishing}>
          <section className="min-w-0 rounded-xl border border-border bg-background/60 transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10">
            {mode === "article" && standalone && (
              <input
                aria-label={t("social.articleTitle")}
                value={articleTitle}
                maxLength={140}
                onChange={(event) => setArticleTitle(event.target.value)}
                placeholder={t("social.articleTitlePlaceholder")}
                className="block min-h-12 w-full rounded-t-xl focus-visible:shadow-none border-b border-border bg-transparent px-3 text-lg font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-primary"
              />
            )}
            <label htmlFor={fieldId} className="sr-only">
              {parentId ? t("composer.writeReply") : t("composer.writePost")}
            </label>
            <textarea
              id={fieldId}
              data-post-composer={!parentId ? true : undefined}
              value={content}
              autoFocus={autoFocus}
              maxLength={maxLength}
              rows={1}
              placeholder={placeholder ?? t("composer.placeholder")}
              ref={textareaRef}
              aria-autocomplete="list"
              aria-controls={suggestions.length ? `${fieldId}-suggestions` : undefined}
              aria-activedescendant={suggestions.length ? `${fieldId}-option-${suggestionIndex}` : undefined}
              onChange={(event) => {
                richEditor.onValueChange(event.target.value);
                void updateSuggestions(event.target.value, event.target.selectionStart);
              }}
              // Expanding on a footer pointer-down would move that button
              // before pointer-up, cancelling the first tap.
              onFocus={() => setFocused(true)}
              onBlur={dismissSuggestions}
              onClick={dismissSuggestions}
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
                // Some IMEs clear isComposing before the final Enter (keyCode 229).
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                if (richEditor.handleKeyDown(event)) {
                  dismissSuggestions();
                  return;
                }
                if (suggestions.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                  event.preventDefault();
                  setSuggestionIndex((i) => (i + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length);
                } else if (suggestions.length && (event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
                  event.preventDefault();
                  applySuggestion(suggestions[suggestionIndex]!);
                } else if (event.key === "Escape" && suggestions.length) {
                  event.preventDefault();
                  event.stopPropagation();
                  dismissSuggestions();
                } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  submit();
                } else if (["Escape", "Home", "End", "ArrowLeft", "ArrowRight"].includes(event.key)) {
                  dismissSuggestions();
                }
              }}
              className={cn(
                "block w-full resize-none overflow-y-auto rounded-xl bg-transparent p-3 text-base leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus-visible:shadow-none",
                fullscreen.isFullscreen ? "min-h-52" : mode === "article" ? "min-h-36" : expanded ? "min-h-24" : "min-h-16",
              )}
              aria-describedby={error ? `${fieldId}-error` : `${fieldId}-hint`}
              aria-invalid={Boolean(error)}
            />
            {expanded && (
              <RichTextToolbar
                variant="composer"
                editor={richEditor}
                className="min-w-0 border-t border-border px-1 py-1"
                fullscreen={{ isFullscreen: fullscreen.isFullscreen, onToggle: () => void fullscreen.toggle() }}
              />
            )}
          </section>

          <AnchoredOverlay
            id={`${fieldId}-suggestions`}
            open={suggestions.length > 0}
            onClose={dismissSuggestions}
            anchor={textareaRef}
            side="bottom"
            align="start"
            matchAnchorWidth
            role="listbox"
            aria-label={t("composer.suggestions")}
            restoreFocus={false}
            className="rounded-xl border border-border bg-popover text-popover-foreground shadow-(--shadow-popover)"
          >
            {suggestions.map((item, index) => (
              <button
                key={item.insert}
                id={`${fieldId}-option-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={index === suggestionIndex}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applySuggestion(item)}
                className="block min-h-11 w-full cursor-pointer truncate px-3 text-left text-sm transition-colors hover:bg-muted/60 aria-selected:bg-accent aria-selected:font-medium"
                title={item.label}
              >
                {item.label}
              </button>
            ))}
          </AnchoredOverlay>

          {standalone && mode === "article" && (
            <p className="text-xs leading-relaxed text-muted-foreground">{t("format.hint")}</p>
          )}

          <footer
            id={`${fieldId}-hint`}
            className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground", !expanded && !savedAt && !saveFailed && "sr-only")}
          >
            {saveFailed && <p role="status" className="text-destructive">{t("composer.draftNotSaved")}</p>}
            {savedAt && (
              <p className="flex items-center gap-1" title={formatDateTime(savedAt, language)}>
                <Check className="size-3.5 text-primary-text" aria-hidden="true" />
                {restoredDraft.current ? t("composer.draftRestored") : t("composer.draftSaved")}
              </p>
            )}
            {mode === "thread" && content.trim() && (
              <p className={threadParts.length > 20 ? "font-semibold text-destructive" : undefined}>
                {t("social.threadParts", { count: threadParts.length })} / 20
              </p>
            )}
            {mode === "article" && content.trim() && (
              <p>{t("social.readingTime", { count: readingTimeMinutes(content) })}</p>
            )}
            <p className="ml-auto flex items-center gap-1.5">
              <small className="mr-2 hidden text-xs @xl:inline">{t("composer.ctrlEnter")}</small>
              <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className="-rotate-90">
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
              <small aria-hidden="true" className={cn("text-xs", remaining <= 20 && "font-semibold text-destructive")}>
                {formatNumber(content.length)}/{formatNumber(maxLength)}
              </small>
              <small className="sr-only" aria-live="polite" aria-atomic="true">
                {t("count.charactersLeft", { count: remaining })}
              </small>
            </p>
          </footer>

          {showPreview && (
            <section aria-label={t("social.preview")} className="min-w-0 space-y-2 rounded-xl bg-muted/50 p-3 text-base leading-relaxed wrap-anywhere">
              <h3 className="text-xs font-semibold text-muted-foreground">{t("social.preview")}</h3>
              {mode === "article" && articleTitle.trim() && (
                <h4 className="text-xl leading-tight font-semibold tracking-tight">{articleTitle.trim()}</h4>
              )}
              {!content.trim() ? (
                <p className="text-muted-foreground">{placeholder ?? t("composer.placeholder")}</p>
              ) : mode === "article" ? (
                <MarkdownLite source={content} />
              ) : mode === "thread" ? (
                <ol className="space-y-3">
                  {threadParts.map((part, index) => (
                    <li key={index} className="border-l-2 border-primary/30 pl-3">
                      <p className="mb-1 text-xs font-semibold text-primary-text">
                        {t("social.threadPosition", { position: formatNumber(index + 1), total: formatNumber(threadParts.length) })}
                      </p>
                      <RichText content={part} />
                    </li>
                  ))}
                </ol>
              ) : (
                <RichText content={content} />
              )}
            </section>
          )}

          {quotedPost && <QuotedPost post={quotedPost} />}

          {linkLoading && <p className="text-xs text-muted-foreground" role="status">{t("composer.loadingPreview")}</p>}
          {linkPreview && (
            <aside className="flex min-w-0 items-center gap-2 rounded-xl border border-border bg-background/60 p-2 @sm:gap-3">
              {linkPreview.image && <img src={linkPreview.image} alt="" referrerPolicy="no-referrer" className="size-12 shrink-0 rounded-lg object-cover @sm:size-16" />}
              <hgroup className="min-w-0 flex-1">
                <p className="truncate text-xs text-muted-foreground" title={linkPreview.siteName || linkPreview.url}>
                  {linkPreview.siteName || linkPreview.url}
                </p>
                <h3 className="truncate text-sm font-semibold" title={linkPreview.title || linkPreview.url}>
                  {linkPreview.title || linkPreview.url}
                </h3>
                {linkPreview.description && <p className="line-clamp-2 text-sm wrap-anywhere text-muted-foreground">{linkPreview.description}</p>}
              </hgroup>
              <Button
                variant="ghost"
                size="icon"
                type="button"
                aria-label={t("composer.removePreview")}
                className="rounded-full text-muted-foreground"
                onClick={() => setLinkPreview(null)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </aside>
          )}

          {!parentId && (
            <PostComposerDetails
              {...{
                mode, hasQuote: Boolean(quotedPost), optionsOpen, optionsPanelId,
                visibility, setVisibility, friendsListId, setFriendsListId, friendLists,
                replyPolicy, setReplyPolicy, quotePolicy, setQuotePolicy,
                spoiler, setSpoiler, contentWarning, setContentWarning, schedule, setSchedule,
                showPoll, pollOptions, setPollOptions, showImage, uploadingImage, setUploadingImage,
                handleImageFile, imageUrl, setImageUrl, imageAlt, setImageAlt, gallery, setGallery, setError,
              }}
            />
          )}
          {schedule && mode === "post" && !optionsOpen && (
            <p className="flex items-center gap-2 rounded-xl bg-primary/10 p-3 text-sm font-medium text-primary-text">
              <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
              {t("post.scheduledFor", { date: formatDateTime(schedule, language) })}
            </p>
          )}
          {mode !== "post" && (schedule || showPoll) && (
            <p role="status" className="text-sm font-medium text-destructive">{t("composer.singlePostOnly")}</p>
          )}
          {!showImage && error !== "composer.imagesOff" && (imageUrl || gallery.length > 0) && (
            <p role="status" className="text-sm text-muted-foreground">{t("composer.imagesOff")}</p>
          )}
          {mode === "thread" && showImage && imageUrl && !gallery.includes(imageUrl) && (
            <p role="status" className="text-sm font-medium text-destructive">{t("composer.threadGalleryOnly")}</p>
          )}
          {error && (
            <p id={`${fieldId}-error`} className="flex items-start gap-2 rounded-xl bg-destructive/10 p-3 text-sm wrap-anywhere text-destructive" role="alert">
              <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {tMessage(error)}
            </p>
          )}
          <footer className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-2 border-t border-border pt-3">
            {!parentId && (
              <section className="flex min-w-0 items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-pressed={showImage}
                  aria-label={t("composer.image")}
                  title={t("composer.image")}
                  disabled={uploadingImage}
                  onClick={() => {
                    if (error === "composer.imagesOff") setError(null);
                    setShowImage((open) => !open);
                  }}
                  className={toolClass}
                >
                  <ImagePlus className="size-5" aria-hidden="true" />
                  <small className="hidden text-sm @md:inline">{t("composer.image")}</small>
                  {showImage && gallery.length > 0 && <small className="text-xs font-semibold text-primary-text">{formatNumber(gallery.length)}</small>}
                </Button>
                {mode === "post" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-pressed={showPoll}
                    aria-label={t("composer.poll")}
                    title={t("composer.poll")}
                    onClick={() => setShowPoll((open) => !open)}
                    className={toolClass}
                  >
                    <BarChart3 className="size-5" aria-hidden="true" />
                    <small className="hidden text-sm @md:inline">{t("composer.poll")}</small>
                  </Button>
                )}
                <Button
                  ref={optionsButtonRef}
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("composer.options")}
                  title={t("composer.options")}
                  aria-expanded={optionsOpen}
                  aria-controls={optionsPanelId}
                  onClick={() => setOptionsOpen((open) => !open)}
                  className={cn(toolClass, "relative")}
                >
                  <SlidersHorizontal className="size-4.5" aria-hidden="true" />
                  <small className="hidden text-sm @xs:inline">{t("composer.options")}</small>
                  {optionsActive && <i aria-hidden="true" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-primary" />}
                </Button>
              </section>
            )}
            <Button
              type="submit"
              className="ml-auto min-h-11 min-w-20 rounded-xl px-2 text-sm font-semibold @xs:px-4"
              disabled={!canSubmit || publishing || uploadingImage}
            >
              {publishing ? (
                <>
                  <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                  {t("composer.posting")}
                </>
              ) : (
                <>
                  {schedule && mode === "post" ? t("composer.schedule") : parentId ? t("composer.reply") : mode === "thread" ? t("social.publishThread") : mode === "article" ? t("social.publishArticle") : t("composer.post")}
                  {schedule && mode === "post"
                    ? <CalendarClock className="hidden size-4 @xs:block" aria-hidden="true" />
                    : <ArrowUp className="hidden size-4 @xs:block" aria-hidden="true" />}
                </>
              )}
            </Button>
          </footer>
        </fieldset>
      </section>
    </form>
  );
}
