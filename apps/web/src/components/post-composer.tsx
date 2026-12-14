import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, CalendarClock, ImagePlus, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ImageUploadButton } from "@/components/image-upload-button";
import { useI18n } from "@/lib/i18n";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { trpc } from "@/utils/trpc";
import { ENV } from "@/env";
import { QuotedPost } from "./post-extras";
import { MarkdownLite, readingTimeMinutes } from "./social/markdown";
import type { FeedPost } from "./post-card";

export const MAX_POST_LENGTH = 280;
export const MAX_THREAD_LENGTH = 5600;
export const MAX_ARTICLE_LENGTH = 20000;

export type ComposerMode = "post" | "thread" | "article";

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
  // Etap 3 publishing editor state.
  const [mode, setMode] = useState<ComposerMode>("post");
  const [articleTitle, setArticleTitle] = useState("");
  const [visibility, setVisibility] = useState<"public" | "friends" | "closeFriends" | "list" | "onlyMe">("public");
  const [friendsListId, setFriendsListId] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [contentWarning, setContentWarning] = useState("");
  const [replyPolicy, setReplyPolicy] = useState<"everyone" | "following" | "friends" | "nobody">("everyone");
  const [quotePolicy, setQuotePolicy] = useState<"everyone" | "nobody">("everyone");
  const [gallery, setGallery] = useState<string[]>([]);
  const [showPreview, setShowPreview] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const friendsOverview = useQuery({ ...trpc.social.friendsOverview.queryOptions(), enabled: !parentId && !quotedPost });
  const friendLists = friendsOverview.data?.lists ?? [];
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
      if (content) {
        const now = new Date().toISOString();
        window.localStorage.setItem(draftKey(parentId), content);
        window.localStorage.setItem(`${draftKey(parentId)}:updated`, now);
        setSavedAt(now);
      } else { window.localStorage.removeItem(draftKey(parentId)); window.localStorage.removeItem(`${draftKey(parentId)}:updated`); setSavedAt(null); }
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

  const resetEditor = async () => {
    setContent("");
    setArticleTitle("");
    setGallery([]);
    setSpoiler(false);
    setContentWarning("");
    setShowPreview(false);
    restoredDraft.current = false;
    setError(null);
    await queryClient.invalidateQueries();
  };
  const setMeta = useMutation(trpc.social.setPostMeta.mutationOptions({}));
  const createThread = useMutation(
    trpc.social.createThread.mutationOptions({
      onSuccess: async (result) => {
        toast.success(t("social.threadPublished", { count: result.posts.length }));
        await resetEditor();
        onPosted?.(result);
      },
      onError: (mutationError) => setError(mutationError.message),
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
    }),
  );
  const socialMeta = () => ({
    visibility,
    friendsListId: visibility === "list" && friendsListId ? friendsListId : null,
    spoiler,
    contentWarning: contentWarning.trim() || null,
    replyPolicy,
    quotePolicy,
    gallery: gallery.length ? gallery : undefined,
  });
  const metaIsDefault =
    visibility === "public" && !spoiler && !contentWarning.trim() && replyPolicy === "everyone" && quotePolicy === "everyone" && gallery.length === 0;

  const maxLength = parentId || quotedPost || mode === "post" ? MAX_POST_LENGTH : mode === "thread" ? MAX_THREAD_LENGTH : MAX_ARTICLE_LENGTH;
  const remaining = maxLength - content.length;
  const threadParts = mode === "thread" ? splitThreadPreview(content) : [];
  const canSubmit =
    content.trim().length > 0 &&
    content.length <= maxLength &&
    (mode !== "article" || Boolean(articleTitle.trim())) &&
    (visibility !== "list" || Boolean(friendsListId)) &&
    (mode !== "thread" || threadParts.length <= 20);
  const progress = Math.min(content.length / maxLength, 1);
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
    if (!canSubmit || createPost.isPending || createThread.isPending || createArticle.isPending || uploadingImage) return;
    setError(null);
    if (!parentId && !quotedPost && mode === "thread") {
      createThread.mutate({ text: content.trim(), ...socialMeta() });
      return;
    }
    if (!parentId && !quotedPost && mode === "article") {
      createArticle.mutate({
        title: articleTitle.trim(),
        content: content.trim(),
        imageUrl: gallery[0] ?? (showImage && imageUrl.trim() ? imageUrl.trim() : null),
        ...socialMeta(),
      });
      return;
    }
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
        "rounded-[16px] border border-border bg-card p-4 text-card-foreground",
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
        <UserAvatar name={currentUser.name} image={currentUser.image} className="size-10 text-sm" />
        <div className="min-w-0 flex-1">
          <label htmlFor={fieldId} className="sr-only">
            {parentId ? t("composer.writeReply") : t("composer.writePost")}
          </label>
          <textarea
            id={fieldId}
            data-post-composer={!parentId ? true : undefined}
            value={content}
            autoFocus={autoFocus}
            maxLength={maxLength}
            rows={mode === "article" ? 10 : mode === "thread" ? 6 : 3}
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
            className="min-h-20 w-full resize-none bg-transparent py-2 text-[15px] leading-[1.4] text-foreground outline-none placeholder:text-muted-foreground"
            aria-describedby={error ? `${fieldId}-error` : `${fieldId}-hint`}
            aria-invalid={Boolean(error)}
          />

          {quotedPost && <QuotedPost post={quotedPost} />}
          {suggestions.length > 0 && (
            <ul role="listbox" aria-label={t("composer.suggestions")} className="mt-2 max-h-[40dvh] overflow-y-auto overscroll-contain rounded-[14px] border border-border bg-popover shadow-lg">
              {suggestions.map((item, index) => (
                <li key={item.insert}><button type="button" role="option" aria-selected={index === suggestionIndex} onMouseDown={(e) => { e.preventDefault(); applySuggestion(item); }} className={`min-h-11 w-full cursor-pointer truncate px-3 text-left text-[15px] transition-colors hover:bg-muted/60 ${index === suggestionIndex ? "bg-accent font-semibold" : ""}`} title={item.label}>{item.label}</button></li>
              ))}
            </ul>
          )}
          {linkLoading && <p className="mt-2 text-xs text-muted-foreground" role="status">{t("composer.loadingPreview")}</p>}
          {linkPreview && (
            <div className="mt-3 flex gap-3 rounded-[14px] border border-border bg-card p-3">
              {linkPreview.image && <img src={linkPreview.image} alt="" className="size-16 shrink-0 rounded-[12px] border border-border object-cover" />}
              <div className="min-w-0 flex-1"><p className="truncate text-[15px] font-semibold" title={linkPreview.title || linkPreview.url}>{linkPreview.title || linkPreview.url}</p>{linkPreview.description && <p className="line-clamp-2 text-sm break-words text-muted-foreground">{linkPreview.description}</p>}<p className="truncate text-xs text-muted-foreground" title={linkPreview.siteName || linkPreview.url}>{linkPreview.siteName || linkPreview.url}</p></div>
              <button type="button" aria-label={t("composer.removePreview")} className="min-h-11 min-w-11 shrink-0 cursor-pointer rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={() => setLinkPreview(null)}><X className="size-4" aria-hidden="true" /></button>
            </div>
          )}
          {!parentId && !quotedPost && (
            <div className="mt-3 space-y-3 rounded-[14px] border border-border bg-muted/40 p-3">
              <div className="flex flex-wrap gap-1" role="group" aria-label={t("social.composerMode")}>
                {(["post", "thread", "article"] as const).map((value) => (
                  <Button key={value} type="button" size="sm" variant={mode === value ? "default" : "outline"} className={mode === value ? "min-h-11 rounded-full bg-primary px-4 font-bold text-primary-foreground hover:bg-primary/90" : "min-h-11 rounded-full border-border bg-card px-4 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"} aria-pressed={mode === value} onClick={() => setMode(value)}>
                    {t(`social.mode.${value}` as never)}
                  </Button>
                ))}
                <Button type="button" size="sm" variant={showPreview ? "default" : "ghost"} className={showPreview ? "min-h-11 rounded-full bg-primary px-4 font-bold text-primary-foreground hover:bg-primary/90" : "min-h-11 rounded-full px-4 font-semibold text-primary hover:bg-primary/10 hover:text-primary"} aria-pressed={showPreview} onClick={() => setShowPreview((v) => !v)}>
                  {t("social.preview")}
                </Button>
                {mode === "thread" && content.trim() && (
                  <span className="inline-flex min-h-11 items-center text-xs text-muted-foreground">
                    {t("social.threadParts", { count: threadParts.length })}
                  </span>
                )}
                {mode === "article" && content.trim() && (
                  <span className="inline-flex min-h-11 items-center text-xs text-muted-foreground">
                    {t("social.readingTime", { count: readingTimeMinutes(content) })}
                  </span>
                )}
              </div>
              {mode === "article" && (
                <label className="block text-sm font-medium">
                  {t("social.articleTitle")}
                  <input value={articleTitle} maxLength={140} onChange={(e) => setArticleTitle(e.target.value)} placeholder={t("social.articleTitlePlaceholder")} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                </label>
              )}
              {mode === "article" && <p className="text-xs text-muted-foreground">{t("social.markdownHint")}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-medium">
                  {t("social.visibility")}
                  <select value={visibility} onChange={(e) => setVisibility(e.target.value as typeof visibility)} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                    <option value="public">{t("social.visibilityPublic")}</option>
                    <option value="friends">{t("social.visibilityFriends")}</option>
                    <option value="closeFriends">{t("social.visibilityCloseFriends")}</option>
                    <option value="list">{t("social.visibilityList")}</option>
                    <option value="onlyMe">{t("social.visibilityOnlyMe")}</option>
                  </select>
                </label>
                {visibility === "list" && (
                  <label className="block text-sm font-medium">
                    {t("social.visibilityPickList")}
                    <select value={friendsListId} onChange={(e) => setFriendsListId(e.target.value)} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                      <option value="">{t("social.visibilityPickList")}</option>
                      {friendLists.map((list: any) => (
                        <option key={list.id} value={list.id}>{list.name}</option>
                      ))}
                    </select>
                  </label>
                )}
                <label className="block text-sm font-medium">
                  {t("social.replyPolicy")}
                  <select value={replyPolicy} onChange={(e) => setReplyPolicy(e.target.value as typeof replyPolicy)} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                    <option value="everyone">{t("social.policyEveryone")}</option>
                    <option value="following">{t("social.policyFollowing")}</option>
                    <option value="friends">{t("social.policyFriends")}</option>
                    <option value="nobody">{t("social.policyNobody")}</option>
                  </select>
                </label>
                <label className="block text-sm font-medium">
                  {t("social.quotePolicy")}
                  <select value={quotePolicy} onChange={(e) => setQuotePolicy(e.target.value as typeof quotePolicy)} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                    <option value="everyone">{t("social.policyEveryone")}</option>
                    <option value="nobody">{t("social.policyNobody")}</option>
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={spoiler} onChange={(e) => setSpoiler(e.target.checked)} className="size-5" />
                  {t("social.spoiler")}
                </label>
                <label className="min-w-[min(14rem,100%)] flex-1 text-sm font-medium">
                  {t("social.contentWarning")}
                  <input value={contentWarning} maxLength={120} onChange={(e) => setContentWarning(e.target.value)} placeholder={t("social.contentWarningPlaceholder")} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                </label>
              </div>
              {showPreview && content.trim() && (
                <div className="rounded-[14px] border border-border bg-card p-3" aria-label={t("social.preview")}>
                  {mode === "article" ? (
                    <>
                      {articleTitle.trim() && <h3 className="mb-2 text-xl leading-tight font-bold tracking-tight break-words">{articleTitle.trim()}</h3>}
                      <MarkdownLite source={content} />
                    </>
                  ) : mode === "thread" ? (
                    <ol className="space-y-2">
                      {threadParts.map((part, index) => (
                        <li key={index} className="rounded-[12px] border border-border bg-card p-3 text-[15px] leading-[1.4] whitespace-pre-wrap break-words">
                          <span className="mb-1 block text-xs font-semibold text-muted-foreground">{index + 1}/{threadParts.length}</span>
                          {part}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-[15px] leading-[1.4] whitespace-pre-wrap break-words">{content}</p>
                  )}
                </div>
              )}
            </div>
          )}
          {!parentId && (
            <div className="mt-3 space-y-3">
              <div className="flex flex-wrap gap-1">
                {mode === "post" && <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full px-3 font-semibold text-primary hover:bg-primary/10 hover:text-primary" aria-pressed={showPoll} onClick={() => setShowPoll((v) => !v)}><BarChart3 className="size-[18px]" aria-hidden="true" /> {t("composer.poll")}</Button>}
                <Button type="button" variant="ghost" size="sm" className="min-h-11 rounded-full px-3 font-semibold text-primary hover:bg-primary/10 hover:text-primary" aria-pressed={showImage} onClick={() => setShowImage((v) => !v)}><ImagePlus className="size-[18px]" aria-hidden="true" /> {t("composer.image")}</Button>
                {mode === "post" && <label className="inline-flex min-h-11 max-w-full flex-wrap items-center gap-2 rounded-full px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/10"><CalendarClock className="size-[18px]" aria-hidden="true" /> {t("composer.schedule")}
                  <input type="datetime-local" value={schedule} onChange={(e) => setSchedule(e.target.value)} aria-label={t("composer.scheduleTime")} className="min-h-11 min-w-0 rounded-full border border-border bg-card px-3 text-base font-normal text-foreground outline-none focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                </label>}
              </div>
              {showPoll && <div className="space-y-2 rounded-[14px] border border-border bg-muted/40 p-3">
                <p className="text-xs text-muted-foreground">{t("composer.pollEnds24")}</p>
                {pollOptions.map((option, index) => (
                  <label key={index} className="block text-sm">{t("composer.optionN", { count: index + 1 })}
                    <input value={option} maxLength={80} onChange={(e) => setPollOptions(pollOptions.map((o, i) => i === index ? e.target.value : o))} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" /></label>
                ))}
                {pollOptions.length < 4 && <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full border-primary/30 bg-transparent px-4 font-semibold text-primary hover:bg-primary/10 hover:text-primary" onClick={() => setPollOptions([...pollOptions, ""])}>{t("composer.addOption")}</Button>}
              </div>}
              {showImage && <div className="space-y-2 rounded-[14px] border border-border bg-muted/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <ImageUploadButton label={t("upload.chooseImage")} uploading={uploadingImage} onFile={(file) => void handleImageFile(file)} />
                  <span className="text-xs text-muted-foreground">{t("upload.formatsHint")}</span>
                </div>
                <p className="text-xs text-muted-foreground">{t("upload.dropHint")}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-primary/30 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
                    {t("social.galleryAdd")}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                      multiple
                      className="sr-only"
                      disabled={uploadingImage || gallery.length >= 8}
                      onChange={async (event) => {
                        const files = [...(event.target.files ?? [])].slice(0, 8 - gallery.length);
                        event.target.value = "";
                        if (!files.length) return;
                        setUploadingImage(true);
                        try {
                          const urls: string[] = [];
                          for (const file of files) urls.push(await uploadImage(file, "post"));
                          setGallery((rows) => [...rows, ...urls].slice(0, 8));
                          if (!imageUrl && urls[0]) setImageUrl(urls[0]);
                        } catch (uploadError) {
                          setError(uploadErrorKey(uploadError) ?? (uploadError instanceof Error ? uploadError.message : "upload.failed"));
                        } finally {
                          setUploadingImage(false);
                        }
                      }}
                    />
                  </label>
                  <span className="text-xs text-muted-foreground">{t("social.galleryHint", { count: gallery.length })}</span>
                </div>
                {gallery.length > 0 && (
                  <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {gallery.map((url) => (
                      <li key={url} className="relative">
                        <img src={url} alt="" className="aspect-square w-full rounded-[14px] border border-border object-cover" />
                        <button
                          type="button"
                          aria-label={t("upload.removeImage")}
                          onClick={() => setGallery((rows) => rows.filter((row) => row !== url))}
                          className="absolute top-1 right-1 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full bg-foreground/80 text-background backdrop-blur-sm transition-colors hover:bg-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                        >
                          <X className="size-4" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <span role="status" className="sr-only">{uploadingImage ? t("upload.uploading") : ""}</span>
                <label className="block text-sm">{t("composer.imageUrl")}<input type="url" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://example.com/photo.jpg" className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" /></label>
                <label className="block text-sm">{t("composer.altText")}<input value={imageAlt} maxLength={300} onChange={(e) => setImageAlt(e.target.value)} placeholder={t("composer.altPlaceholder")} className="mt-1 min-h-11 w-full rounded-[12px] border border-border bg-card px-3 text-base outline-none transition-colors focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" /></label>
                {imageUrl && <div className="relative">
                  <img src={imageUrl} alt={imageAlt} className="max-h-64 w-full rounded-[14px] border border-border object-cover" />
                  <button type="button" aria-label={t("upload.removeImage")} onClick={() => { setImageUrl(""); setImageAlt(""); }} className="absolute top-2 right-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full bg-foreground/80 text-background backdrop-blur-sm transition-colors hover:bg-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"><X className="size-4" aria-hidden="true" /></button>
                </div>}
              </div>}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <p id={`${fieldId}-hint`} className="flex items-center gap-2 text-[13px] tabular-nums text-muted-foreground">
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
                  {savedAt ? ` ${new Date(savedAt).toLocaleTimeString()}` : ""}
                </span>
              )}
              <span className="hidden lg:inline">&middot; {t("composer.ctrlEnter")}</span>
            </p>
            <Button type="submit" className="min-h-11 rounded-full bg-primary px-5 text-[15px] font-bold text-primary-foreground hover:bg-primary/90 disabled:border-transparent disabled:bg-primary/50 disabled:text-primary-foreground" disabled={!canSubmit || createPost.isPending || createThread.isPending || createArticle.isPending || uploadingImage}>
              {createPost.isPending || createThread.isPending || createArticle.isPending ? (
                t("composer.posting")
              ) : (
                <>
                  {schedule && mode === "post" ? t("composer.schedule") : parentId ? t("composer.reply") : mode === "thread" ? t("social.publishThread") : mode === "article" ? t("social.publishArticle") : t("composer.post")}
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
