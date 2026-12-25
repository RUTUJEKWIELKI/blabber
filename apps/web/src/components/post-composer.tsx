import "./drafting-desk.css";
import { DraftOutline } from "./draft-outline";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@blabber/ui/components/button";
import { AnchoredOverlay } from "@blabber/ui/components/overlay";
import { cn } from "@blabber/ui/lib/utils";
import { matchQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle, ArrowUp, BarChart3, CalendarClock, Check, ChevronDown, Eye, FileText, MessageCircleQuestion,
  Globe2, ImagePlus, ListOrdered, Loader2, LockKeyhole, PenLine, SlidersHorizontal, Users, X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useFullscreen } from "@/components/fullscreen-overlay";
import { RichText } from "@/components/rich-text";
import { RichTextToolbar, useRichTextEditor } from "@/components/rich-text-toolbar";
import { FEED_LANGUAGES, type FeedLanguage } from "@blabber/api/lib/feed-languages";
import { previewFeedPreferences } from "@/lib/feed-preview";
import { PostComposerDetails } from "./post-composer-details";
import { useI18n } from "@/lib/i18n";
import { beginPublication, deleteLocalDraft, isEmptyDraft, matchesDraft, type PublishAttempt, readDraft, resolveDraftKey, saveDraft, type DraftOptions } from "@/lib/drafts";
import { formatDateTime } from "@/lib/format";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc, trpcClient } from "@/utils/trpc";
import { ReplyImagePicker, type PendingImage } from "./reply-image";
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

const toolClass = "composer-tool min-h-11 min-w-11 gap-1.5 rounded-xl px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary-text aria-expanded:bg-primary/10 aria-expanded:text-primary-text";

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
  compactEntry = false,
  onPosted,
  className,
  quotedPost,
  initialContent,
  initialOptions,
  draftKey: draftKeyProp,
}: {
  currentUser: { id: string; name: string; image?: string | null; isPrivate?: boolean };
  parentId?: string;
  quotedPost?: FeedPost;
  initialContent?: string;
  initialOptions?: DraftOptions;
  /** Stable draft identity when editing an existing draft (A04). */
  draftKey?: string;
  placeholder?: string;
  autoFocus?: boolean;
  /** Home offers the real editor, without its secondary controls until writing starts. */
  compactEntry?: boolean;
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
  const [showImage, setShowImage] = useState(!parentId && (storedOptions.showImage ?? Boolean(storedOptions.imageUrl || storedOptions.gallery?.length)));
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [sendingImage, setSendingImage] = useState(false);
  const [postedReceipt, setPostedReceipt] = useState<{ authorId: string; id: string } | null>(null);
  const replyImage = pendingImage?.authorId === currentUser.id && pendingImage.parentId === parentId ? pendingImage : null;
  const [imageUrl, setImageUrl] = useState(storedOptions.imageUrl ?? "");
  const [imageAlt, setImageAlt] = useState(storedOptions.imageAlt ?? "");
  const [uploadingImage, setUploadingImage] = useState(false);
  useEffect(() => {
    setPendingImage(null);
    setUploadingImage(false);
  }, [currentUser.id, parentId]);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  const [schedule, setSchedule] = useState(storedOptions.schedule ?? "");
  const [suggestions, setSuggestions] = useState<Array<{ label: string; insert: string }>>([]);
  // Publishing editor state.
  const [mode, setMode] = useState<ComposerMode>(storedOptions.mode ?? "post");
  const [articleTitle, setArticleTitle] = useState(storedOptions.articleTitle ?? "");
  const [visibility, setVisibility] = useState<"public" | "friends" | "closeFriends" | "list" | "onlyMe">((storedOptions.visibility as "public" | "friends" | "closeFriends" | "list" | "onlyMe") ?? "public");
  const [friendsListId, setFriendsListId] = useState(storedOptions.friendsListId ?? "");
  const [spoiler, setSpoiler] = useState(Boolean(storedOptions.spoiler));
  const [contentWarning, setContentWarning] = useState(storedOptions.contentWarning ?? "");
  const [replyPolicy, setReplyPolicy] = useState<"everyone" | "following" | "friends" | "nobody">((storedOptions.replyPolicy as "everyone" | "following" | "friends" | "nobody") ?? "everyone");
  const [quotePolicy, setQuotePolicy] = useState<"everyone" | "nobody">((storedOptions.quotePolicy as "everyone" | "nobody") ?? "everyone");
  const [postLanguage, setPostLanguage] = useState<FeedLanguage | undefined>(() =>
    previewFeedPreferences() ? FEED_LANGUAGES.find(item => item === storedOptions.language) : undefined);
  const [gallery, setGallery] = useState<string[]>(storedOptions.gallery ?? []);
  const [showPreview, setShowPreview] = useState(false);
  const [editingStarted, setEditingStarted] = useState(false);
  const [focused, setFocused] = useState(false);
  const [formattingMenuOpen, setFormattingMenuOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(draftIdentity.stored?.updatedAt || null);
  const friendsOverview = useQuery({ ...trpc.social.friendsOverview.queryOptions(), enabled: !parentId && !quotedPost });
  const friendLists = friendsOverview.data?.lists ?? [];
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const suggestionRequest = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const audienceButtonRef = useRef<HTMLButtonElement>(null);
  const optionsOpener = useRef<"audience" | "options">("options");
  const optionsButtonRef = useRef<HTMLButtonElement>(null);
  const optionsPanelId = useId();
  const visibilityControlId = `${optionsPanelId}-visibility`;
  useEffect(() => {
    if (optionsOpen && optionsOpener.current === "audience") document.getElementById(visibilityControlId)?.focus();
  }, [optionsOpen, visibilityControlId]);
  // Synchronous guard: isPending flips after a render, so a fast
  // double Enter/click could otherwise submit twice (A23).
  const submittingRef = useRef(false);
  const richEditor = useRichTextEditor({ value: content, onChange: setContent, textareaRef });
  const attemptRef = useRef<{ payload: string; attempt: PublishAttempt } | null>(null);
  const preserveNewerDraft = useRef(false);
  const draftSnapshot = useMemo(() => ({
    content,
    options: {
      mode, articleTitle, imageUrl, imageAlt, gallery,
      showPoll, pollOptions, showImage, schedule,
      visibility, friendsListId, spoiler, contentWarning,
      replyPolicy, quotePolicy, language: postLanguage,
    },
  }), [content, mode, articleTitle, imageUrl, imageAlt, gallery, showPoll, pollOptions, showImage, schedule, visibility, friendsListId, spoiler, contentWarning, replyPolicy, quotePolicy, postLanguage]);
  // Autosave content + attachments/options as one record. saveDraft
  // no-ops when the snapshot is unchanged, so opening the composer (or
  // /drafts) never moves updatedAt; only a real edit does (A04).
  useEffect(() => {
    if (!draftIdentity.key) {
      setSaveFailed(!isEmptyDraft(draftSnapshot));
      return;
    }
    try {
      if (preserveNewerDraft.current && isEmptyDraft(draftSnapshot)) {
        setSavedAt(null);
        return;
      }
      preserveNewerDraft.current = false;
      const result = saveDraft(window.localStorage, draftIdentity.key, draftSnapshot);
      if (result.changed || result.failed || result.removed) restoredDraft.current = false;
      setSaveFailed(Boolean(result.failed));
      setSavedAt(result.updatedAt || null);
    } catch {
      setSaveFailed(true);
      setSavedAt(null);
    }
  }, [draftSnapshot, draftIdentity.key]);

  const resetEditor = () => {
    attemptRef.current = null;
    setEditingStarted(false);
    richEditor.resetHistory();
    setContent("");
    setArticleTitle("");
    setGallery([]);
    setSpoiler(false);
    setContentWarning("");
    setShowPreview(false);
    setOptionsOpen(false);
    dismissSuggestions();
    setPendingImage(null);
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
    setPostLanguage(undefined);
    restoredDraft.current = false;
    setError(null);
  };

  // Navigating back during a write restores the same draft. Observe just
  // that pending mutation, never its body. The author can start a new draft
  // immediately, but the unchanged copy must not offer a duplicate submit.
  const publicationMeta = { draftKey: draftIdentity.key, authorId: currentUser.id, savedAt };
  const [restoredWrite, setRestoredWrite] = useState(() => draftIdentity.stored?.updatedAt
    ? queryClient.getMutationCache().find({
      status: "pending",
      predicate: ({ meta }) => meta?.draftKey === draftIdentity.key && meta.authorId === currentUser.id &&
        meta.savedAt === draftIdentity.stored?.updatedAt,
    }) : undefined);
  const awaitingWrite = Boolean(restoredWrite && draftIdentity.stored && matchesDraft(draftSnapshot, draftIdentity.stored));
  useEffect(() => {
    if (!restoredWrite) return;
    const settle = () => {
      if (restoredWrite.state.status === "pending") return;
      if (restoredDraft.current && !submittingRef.current) {
        if (restoredWrite.state.status === "success") {
          // Only the original mutation cleans up storage and refreshes the feed.
          preserveNewerDraft.current = true;
          resetEditor();
        } else if (restoredWrite.state.error) {
          setError(restoredWrite.state.error.message);
        }
      }
      setRestoredWrite(undefined);
    };
    const unsubscribe = queryClient.getMutationCache().subscribe(event => {
      if (event.type === "updated" && event.mutation === restoredWrite) settle();
    });
    settle();
    return unsubscribe;
  }, [queryClient, restoredWrite]);

  const finishPublication = (post: unknown, message: string, attempt?: PublishAttempt) => {
    // Cleanup belongs to the submitted draft. A new tab or a return to the
    // editor may have replaced it, even for formats without an attempt ID.
    try {
      if (draftIdentity.key) {
        const current = readDraft(window.localStorage, draftIdentity.key);
        preserveNewerDraft.current = Boolean(current && (
          current.attempt ? current.attempt.key !== attempt?.key : !matchesDraft(draftSnapshot, current)
        ));
        if (!preserveNewerDraft.current) deleteLocalDraft(window.localStorage, draftIdentity.key);
      }
    } catch {
      // Storage can become inaccessible while a post is being submitted.
    }

    // A write can finish after sign-out. Do not refresh another viewer's
    // queries or notify them about the previous account's submission.
    const viewer = cachedViewer(queryClient);
    if (viewer !== undefined && viewer !== currentUser.id) return;
    toast.success(message);
    if (compactEntry && !parentId && !quotedPost && !schedule && mode === "post" &&
        post && typeof post === "object" && "id" in post && typeof post.id === "string" && post.id) {
      setPostedReceipt({ authorId: currentUser.id, id: post.id });
    }
    resetEditor();

    // A confirmed write is complete even if refreshing a long feed is slow
    // or fails. Keep ranking, visibility and scheduling on the server; never
    // insert the draft into arbitrary cached feeds or re-fetch the whole shell.
    const affected = [
      trpc.post.list.pathFilter(), trpc.post.newSince.pathFilter(),
      trpc.post.topWeek.pathFilter(), trpc.post.trendingHashtags.pathFilter(), trpc.post.autocomplete.pathFilter(),
      trpc.extras.localFeed.pathFilter(), trpc.extras.customFeedPosts.pathFilter(), trpc.extras.getSharedCustomFeed.pathFilter(),
      trpc.extras.commonGround.pathFilter(), trpc.social.askFeedback.pathFilter(),
      trpc.beta5.searchAll.pathFilter(), trpc.beta5.mediaLibrary.pathFilter(), trpc.beta5.rewind.pathFilter(),
      trpc.user.profile.pathFilter(), trpc.safety.authorStats.pathFilter(),
      trpc.extras.creatorStats.pathFilter(), trpc.extras.wrapped.pathFilter(),
      trpc.admin.dashboard.pathFilter(), trpc.admin.listPosts.pathFilter(),
      trpc.admin.listUsers.pathFilter(), trpc.admin.userDetail.pathFilter(),
    ];
    // Only replies and quotes change counters on existing posts. Fetching
    // unrelated detail pages would also increment their view counts.
    if (parentId || quotedPost) {
      affected.push(trpc.post.byId.pathFilter(), trpc.extras.getBoard.pathFilter(), trpc.extras.getSharedCollection.pathFilter());
    }
    void queryClient.invalidateQueries({
      predicate: (query) => affected.some(filter => matchQuery(filter, query)),
    });
    onPosted?.(post);
  };
  const createPost = useMutation(
    trpc.post.create.mutationOptions({
      // Never resume an offline write after an account switch. A failed
      // attempt keeps its local draft and may be explicitly retried.
      networkMode: "always", retry: false,
      meta: publicationMeta,
      onSuccess: (post, variables) => {
        finishPublication(post, schedule ? t("composer.scheduled") : parentId ? t("composer.replyPosted") : t("composer.published"), variables.attempt);
      },
      onError: (mutationError) => setError(mutationError.message),
      onSettled: () => { submittingRef.current = false; },
    }),
  );
  const createThread = useMutation(
    trpc.social.createThread.mutationOptions({
      networkMode: "always", retry: false,
      meta: publicationMeta,
      onSuccess: (result) => {
        finishPublication(result, t("social.threadPublished", { count: result.posts.length }));
      },
      onError: (mutationError) => setError(mutationError.message),
      onSettled: () => { submittingRef.current = false; },
    }),
  );
  const createArticle = useMutation(
    trpc.social.createArticle.mutationOptions({
      networkMode: "always", retry: false,
      meta: publicationMeta,
      onSuccess: (result) => {
        finishPublication(result, t("social.articlePublished"));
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
    language: postLanguage,
    gallery: showImage && gallery.length ? gallery : undefined,
  });
  const publishing = sendingImage || createPost.isPending || createThread.isPending || createArticle.isPending;
  const standalone = !parentId && !quotedPost;
  const optionsActive = visibility !== "public" || spoiler || Boolean(contentWarning.trim()) ||
    replyPolicy !== "everyone" || quotePolicy !== "everyone" || Boolean(postLanguage) || Boolean(schedule && mode === "post");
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
    fullscreen.isFullscreen || focused || formattingMenuOpen || autoFocus || Boolean(quotedPost) || content.length > 0 || mode !== "post" ||
    showPoll || showImage || optionsOpen || showPreview;
  // Once opened, keep the full desk while focus is in a portalled menu or a
  // file chooser. A restored audience/attachment must never look like a new draft.
  const compactIdle = compactEntry && standalone && !editingStarted && !expanded &&
    !optionsActive && !error && !uploadingImage && !dragOver && !savedAt && !saveFailed;
  const maxLength = parentId || quotedPost || mode === "post" ? MAX_POST_LENGTH : mode === "thread" ? MAX_THREAD_LENGTH : MAX_ARTICLE_LENGTH;
  const remaining = maxLength - content.length;
  const progress = Math.min(content.length / maxLength, 1);
  const circumference = 2 * Math.PI * 9;
  const threadParts = useMemo(() => mode === "thread" ? splitThreadPreview(content) : [], [content, mode]);
  const mediaRestricted = visibility !== "public" || currentUser.isPrivate === true;
  // This is a regular post, not a message to another person's Ask inbox.
  // Keep the actual tag in the draft and the writing prompts out of it.
  const offerAsk = standalone && mode === "post";
  const askActive = offerAsk && /^#ask(?:\s|$)/i.test(content);
  const canAddAsk = !/#ask(?![\p{L}\p{N}_])/iu.test(content) && remaining >= 5;
  const canSubmit =
    !awaitingWrite &&
    (!replyImage || Boolean(replyImage.alt.trim())) &&
    !(mediaRestricted && showImage && (imageUrl.trim() || gallery.length)) &&
    content.trim().length > 0 &&
    !(askActive && /^#ask$/i.test(content.trim())) &&
    content.length <= maxLength &&
    (mode !== "article" || Boolean(articleTitle.trim())) &&
    (visibility !== "list" || Boolean(friendsListId)) &&
    (mode !== "thread" || threadParts.length <= 20);
  // Auto-height (A14): one line when empty, grows with the text up to a
  // cap (taller in fullscreen / article mode), then scrolls internally.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const cap = fullscreen.isFullscreen ? 520 : mode === "article" ? 360 : mode === "thread" ? 280 : 200;
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
  }, [content, mode, fullscreen.isFullscreen, expanded]);

  async function handleImageFile(file: File) {
    if (parentId || uploadingImage || publishing) return;
    if (mediaRestricted) {
      if (!showImage) setError("composer.publicImagesOnly");
      return;
    }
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
      const url = await uploadImage(file, "publicPost");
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
    setPostedReceipt(null);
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
    const payload = {
      content: content.trim(), parentId: parentId ?? null,
      quotedPostId: quotedPost?.id ?? null,
      imageUrl: showImage && imageUrl.trim() ? imageUrl.trim() : null,
      imageAlt: showImage && imageAlt.trim() ? imageAlt.trim() : null,
      scheduledAt: schedule ? new Date(schedule).toISOString() : null,
      pollOptions: options.length >= 2 ? options : undefined,
      meta: parentId ? { visibility: "inherit" as const } : socialMeta(),
    };
    if (replyImage) {
      // Bypass the shared mutation cache: image bytes must never outlive
      // this composer via an offline retry or a persisted mutation.
      setSendingImage(true);
      void trpcClient.post.create.mutate({ ...payload, replyImage }).then(post => {
        finishPublication(post, t("composer.replyPosted"));
      }).catch(err => setError(err instanceof Error ? err.message : "upload.failed"))
        .finally(() => { submittingRef.current = false; setSendingImage(false); });
      return;
    }
    if (!standalone || schedule) {
      createPost.mutate(payload);
      return;
    }
    const fingerprint = JSON.stringify(payload);
    const previous = attemptRef.current;
    const attempt = previous?.payload === fingerprint && previous.attempt.authorId === currentUser.id
      ? previous.attempt
      : beginPublication(draftIdentity.key, currentUser.id, draftSnapshot);
    attemptRef.current = { payload: fingerprint, attempt };
    createPost.mutate({ ...payload, attempt });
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
      data-entry-idle={compactIdle || undefined}
      data-home-entry={compactEntry || undefined}
      aria-labelledby={standalone ? `${fieldId}-heading` : undefined}
      className={cn(
        "drafting-desk @container min-w-0 rounded-2xl border border-border bg-card p-3 text-card-foreground sm:p-4",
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
          (optionsOpener.current === "audience" ? audienceButtonRef : optionsButtonRef).current?.focus();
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
          <header className="drafting-desk-mast">
            <h2 id={`${fieldId}-heading`} className="drafting-desk-title">{t("design.newPost")}</h2>
            {!compactIdle && <section
              role="group"
              aria-label={t("social.composerMode")}
              className="drafting-desk-modes"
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
                  className="drafting-desk-mode"
                >
                  <Icon aria-hidden="true" className="hidden size-4 @sm:block" />
                  <span>{t(`social.mode.${value}`)}</span>
                </Button>
              ))}
            </section>}
          </header>
        )}

        {!compactIdle && <header className="flex min-w-0 items-center gap-2.5">
          <UserAvatar name={currentUser.name} image={currentUser.image} className="size-9 shrink-0 text-xs" />
          <section className="drafting-desk-byline min-w-0 flex-1">
            <p className="min-w-0 truncate text-sm font-semibold text-foreground" title={currentUser.name}>{currentUser.name}</p>
            {standalone && (
              <button
                ref={audienceButtonRef}
                type="button"
                className="drafting-desk-audience"
                data-restricted={visibility !== "public" || currentUser.isPrivate || undefined}
                aria-label={`${t("social.visibility")}: ${visibility === "public" && currentUser.isPrivate ? t("common.privateAccount") : audience}`}
                aria-expanded={optionsOpen}
                aria-controls={optionsOpen ? optionsPanelId : undefined}
                disabled={publishing || uploadingImage}
                onClick={() => {
                  optionsOpener.current = "audience";
                  setOptionsOpen(open => !open);
                }}
              >
                {visibility === "public" && currentUser.isPrivate
                  ? <LockKeyhole aria-hidden="true" className="size-3.5 shrink-0" />
                  : <AudienceIcon aria-hidden="true" className="size-3.5 shrink-0" />}
                <span>{visibility === "public" && currentUser.isPrivate ? t("common.privateAccount") : audience}</span>
                <ChevronDown aria-hidden="true" className="size-3 shrink-0" />
              </button>
            )}
          </section>
          {offerAsk && (canAddAsk || askActive) && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={askActive}
              aria-label={t("composer.askTemplate")}
              title={t("composer.askTemplate")}
              disabled={publishing}
              onClick={() => {
                const next = askActive ? content.replace(/^#ask ?/i, "") : `#Ask ${content}`;
                dismissSuggestions();
                richEditor.onValueChange(next);
                textareaRef.current?.focus();
              }}
              className={toolClass}
            >
              <MessageCircleQuestion aria-hidden="true" className="size-4.5" />
              <small className="hidden text-sm @sm:inline">{t("composer.askTemplate")}</small>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("social.preview")}
            title={t("social.preview")}
            aria-pressed={showPreview}
            aria-controls={showPreview ? `${fieldId}-preview` : undefined}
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
        </header>}

        {/* The draft is local until the server confirms the audience and write.
            Make this status perceptible without injecting it into any feed. */}
        <span role="status" aria-atomic="true" className="sr-only">
          {publishing || awaitingWrite ? t("composer.posting") : ""}
        </span>
        {postedReceipt?.authorId === currentUser.id && !content && (
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 rounded-lg bg-muted px-3 text-sm text-muted-foreground">
            <Check aria-hidden="true" className="size-4" />{t("composer.published")}
            <a className="inline-flex min-h-11 items-center font-semibold text-primary-text underline underline-offset-2"
              href={`/posts/${encodeURIComponent(postedReceipt.id)}`}>{t("common.openPost")}</a>
          </p>
        )}
        <fieldset className="desk-fields min-w-0 space-y-3" disabled={publishing}>
          <section className="drafting-desk-sheet min-w-0">
            {compactIdle && <UserAvatar name={currentUser.name} image={currentUser.image} className="desk-entry-avatar size-8 shrink-0 text-xs" />}
            {mode === "article" && standalone && (
              <input
                aria-label={t("social.articleTitle")}
                value={articleTitle}
                maxLength={140}
                onChange={(event) => setArticleTitle(event.target.value)}
                placeholder={t("social.articleTitlePlaceholder")}
                className="drafting-desk-article-title block min-h-12 w-full focus-visible:shadow-none border-b border-border bg-transparent px-3 text-lg font-semibold tracking-tight text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-primary"
              />
            )}
            {askActive && (
              <ol id={`${fieldId}-ask`} className="list-inside list-decimal bg-muted/60 p-3 text-sm leading-relaxed text-muted-foreground">
                <li>{t("composer.askQuestion")}</li>
                <li>{t("composer.askContext")}</li>
                <li>{t("composer.askFeedback")}</li>
              </ol>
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
              onFocus={() => { setFocused(true); if (compactEntry) setEditingStarted(true); }}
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
                "block w-full resize-none overflow-y-auto bg-transparent p-3 text-base leading-relaxed text-foreground outline-none placeholder:text-muted-foreground focus-visible:shadow-none",
                fullscreen.isFullscreen ? "min-h-52" : mode === "article" ? "min-h-36" : expanded ? "min-h-24" : "min-h-16",
              )}
              aria-describedby={[`${fieldId}-${error ? "error" : "hint"}`, askActive && `${fieldId}-ask`].filter(Boolean).join(" ")}
              aria-invalid={Boolean(error)}
            />
            {expanded && (
              <RichTextToolbar
                variant="composer"
                editor={richEditor}
                disabled={publishing}
                className="min-w-0 border-t border-border px-1"
                onMenuOpenChange={(open, reason) => {
                  setFormattingMenuOpen(open);
                  // Esc/selection/trigger dismissal returns focus inside the
                  // desk. Keep an empty desk mounted until focus has landed.
                  if (!open && ["escape-key", "item-press", "trigger-press"].includes(reason)) setFocused(true);
                }}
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

          {standalone && (mode === "article" || mode === "thread") && <DraftOutline mode={mode} source={content} parts={threadParts} field={textareaRef} />}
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
                <Check className={cn("size-3.5 text-primary-text", !restoredDraft.current && "composer-saved-mark")} aria-hidden="true" />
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
                  className="composer-progress"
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
            <section id={`${fieldId}-preview`} aria-label={t("social.preview")} className="drafting-desk-proof min-w-0 space-y-2 p-3 text-base leading-relaxed wrap-anywhere">
              <h3 className="drafting-desk-proof-heading">{t("social.preview")}</h3>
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

          {parentId && !quotedPost && (
            <ReplyImagePicker key={JSON.stringify([currentUser.id, parentId])} authorId={currentUser.id} parentId={parentId}
              image={replyImage} setImage={setPendingImage} busy={uploadingImage} setBusy={setUploadingImage} setError={setError} />
          )}
          {!parentId && (
            <PostComposerDetails
              {...{
                mode, hasQuote: Boolean(quotedPost), optionsOpen, optionsPanelId,
                visibility, setVisibility: (value) => {
                  if (error === "composer.publicImagesOnly") setError(null);
                  setVisibility(value);
                }, friendsListId, setFriendsListId, friendLists,
                replyPolicy, setReplyPolicy, quotePolicy, setQuotePolicy, language: postLanguage, setLanguage: setPostLanguage,
                spoiler, setSpoiler, contentWarning, setContentWarning, schedule, setSchedule,
                showPoll, pollOptions, setPollOptions, showImage, mediaRestricted, uploadingImage, setUploadingImage,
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
          <footer className="desk-actions flex min-w-0 flex-wrap items-center gap-x-1 gap-y-2 border-t border-border pt-3">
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
                    if (error === "composer.imagesOff" || error === "composer.publicImagesOnly") setError(null);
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
                  aria-controls={optionsOpen ? optionsPanelId : undefined}
                  onClick={() => {
                    optionsOpener.current = "options";
                    setOptionsOpen(open => !open);
                  }}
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
              className="ms-auto min-h-11 min-w-20 max-w-full whitespace-normal rounded-md px-3 text-sm font-semibold @xs:px-5"
              disabled={!canSubmit || publishing || uploadingImage}
            >
              {publishing || awaitingWrite ? (
                <>
                  <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden="true" />
                  {t("composer.posting")}
                </>
              ) : (
                <>
                  {schedule && mode === "post" ? t("composer.schedule") : parentId ? t("composer.reply") : mode === "thread" ? t("social.publishThread") : mode === "article" ? t("social.publishArticle") : t("composer.post")}
                  {schedule && mode === "post"
                    ? <CalendarClock className="hidden size-4 @xs:block" aria-hidden="true" />
                    : <ArrowUp className="composer-publish-arrow hidden size-4 @xs:block" aria-hidden="true" />}
                </>
              )}
            </Button>
          </footer>
        </fieldset>
      </section>
    </form>
  );
}
