import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Bookmark, Folder, FolderPlus, Share2, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";
import { ArchiveSearch } from "@/components/archive-search";
import { BookmarkPostPicker, type PickablePost } from "@/components/bookmark-post-picker";
import { CreateDisclosure } from "@/components/create-disclosure";
import { EmptyBox, LoadingLine, useCopyLink } from "@/components/extras/shared";
import { PostCard, type FeedPost } from "@/components/post-card";
import { PostFeed } from "@/components/post-feed";
import { WorkspaceHeading } from "@/components/workspace-heading";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { archiveLabels } from "@/lib/i18n/archive";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/bookmarks")({
  component: BookmarksPage,
  validateSearch: z.object({ collection: optionalStringParam(200) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.bookmarks") }] }),
});

function SharedCollection({ token, currentUserId }: { token: string; currentUserId: string }) {
  const { t } = useI18n();
  const query = useQuery(trpc.extras.getSharedCollection.queryOptions({ token }));
  return (
    <div className="mt-6">
      <Link to="/bookmarks" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("extras.bookmarkSharedBack")}
      </Link>
      {query.isPending ? <LoadingLine />
      : query.isError ? <div className="mt-3"><EmptyBox>{t("extras.bookmarkSharedMissing")}</EmptyBox></div>
      : (
        <>
          <h2 className="mt-2 wrap-anywhere text-[21px] leading-7 font-[650] tracking-[-0.01em]">{t("extras.bookmarkSharedTitle", { name: query.data.name })}</h2>
          <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">{t("extras.bookmarkSharedBy", { name: query.data.owner.name })}</p>
          <div className="mt-4">
            {!query.data.posts.length ? <EmptyBox>{t("extras.bookmarkSharedEmpty")}</EmptyBox>
            : <div className="space-y-3">
              {(query.data.posts as unknown as FeedPost[]).map((post) => <PostCard key={post.id} post={post} currentUserId={currentUserId} />)}
            </div>}
          </div>
        </>
      )}
    </div>
  );
}
function BookmarksPage() {
  const { t, tError, formatNumber, language } = useI18n();
  const labels = archiveLabels(language);
  const { session } = Route.useRouteContext();
  const { collection: sharedToken } = Route.useSearch();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const copyLink = useCopyLink();
  const [collectionId, setCollectionId] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState("");
  const [committedSearch, setCommittedSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const searchTerm = search.trim();
  const postQuery = searchTerm ? committedSearch || undefined : undefined;
  useEffect(() => {
    if (!searchTerm) return;
    const timeout = window.setTimeout(() => setCommittedSearch(searchTerm), 280);
    return () => window.clearTimeout(timeout);
  }, [searchTerm]);
  function updateSearch(value: string) {
    setSearch(value);
    if (!value.trim()) setCommittedSearch("");
  }
  function clearSearch() {
    updateSearch("");
    searchInput.current?.focus();
  }
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [organizeOpen, setOrganizeOpen] = useState(false);
  // A11: the post is picked from the saved list, never typed as an ID.
  const [selectedPost, setSelectedPost] = useState<PickablePost | null>(null);
  const [note, setNote] = useState("");
  const [tags, setTags] = useState("");
  const collections = useQuery(trpc.safety.collections.queryOptions());
  const create = useMutation(trpc.safety.createCollection.mutationOptions({ onSuccess: async () => { setName(""); setCreateOpen(false); toast.success(t("bookmarks.collectionCreated")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const remove = useMutation(trpc.safety.deleteCollection.mutationOptions({ onSuccess: async () => { setCollectionId(undefined); toast.success(t("bookmarks.collectionDeleted")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const setMeta = useMutation(trpc.safety.setBookmarkMeta.mutationOptions({ onSuccess: async () => { toast.success(t("bookmarks.updated")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const tagBookmark = useMutation(trpc.extras.tagBookmark.mutationOptions({ onSuccess: async () => { toast.success(t("extras.bookmarkTagsSaved")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const shareCollection = useMutation(trpc.extras.shareCollection.mutationOptions({ onSuccess: async (r) => { await copyLink(`${window.location.origin}/bookmarks?collection=${r.token}`); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  if (sharedToken) {
    return (
      <SocialAppShell activePage="bookmarks">
        <section className="min-w-0 py-4 sm:py-6">
          <WorkspaceHeading title={t("bookmarks.title")} icon={Bookmark} />
          <SharedCollection token={sharedToken} currentUserId={user.id} />
        </section>
      </SocialAppShell>
    );
  }
  return (
    <SocialAppShell activePage="bookmarks">
      <section className="min-w-0 py-4 sm:py-6">
        <WorkspaceHeading title={t("bookmarks.title")} subtitle={t("bookmarks.subtitle")} icon={Bookmark}>
          <ArchiveSearch label={labels.bookmarkSearch} clearLabel={labels.clear} value={search} onChange={updateSearch} onClear={clearSearch} inputRef={searchInput} />
        </WorkspaceHeading>
        <section aria-labelledby="bookmark-shelf-heading" className="mt-4 min-w-0 rounded-2xl border border-border bg-card p-3 sm:p-4">
          <h2 id="bookmark-shelf-heading" className="flex items-center gap-2 text-base font-semibold tracking-tight"><Folder aria-hidden="true" className="size-4 text-primary-text" />{t("bookmarks.collectionsLabel")}</h2>
          {collections.isError && <p role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{t("extras.loadError")}
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void collections.refetch()}>{t("common.tryAgain")}</Button></p>}
          <div className="mt-2 grid min-w-0 grid-cols-1 items-start gap-2 sm:grid-cols-2" role="group" aria-label={t("bookmarks.collectionsLabel")}>
          <button type="button" aria-pressed={!collectionId} onClick={() => setCollectionId(undefined)} className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background/50 px-3 text-start text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary-text"><Bookmark aria-hidden="true" className="size-4 shrink-0" />{t("bookmarks.all")}</button>
          {(collections.data ?? []).map((collection) => (
            <div key={collection.id} role="group" aria-label={collection.name} className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center rounded-xl border border-border bg-card"
              onKeyDown={(event) => {
                if (event.key === "Escape" && confirmDeleteId === collection.id) {
                  event.stopPropagation();
                  event.currentTarget.querySelector<HTMLButtonElement>("[data-delete]")?.focus();
                  setConfirmDeleteId(null);
                }
              }}>
              <button type="button" title={collection.name} aria-pressed={collectionId === collection.id} onClick={() => setCollectionId(collection.id)} className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg px-3 text-start text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-primary-text">
                <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /><span className="truncate">{collection.name}</span>
                <span className="shrink-0 text-xs tabular-nums">({formatNumber(collection.count)})</span>
              </button>
              <button type="button" aria-label={t("extras.bookmarkShareCollection") + ": " + collection.name} className="min-h-11 min-w-11 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" disabled={shareCollection.isPending} onClick={() => shareCollection.mutate({ collectionId: collection.id })}><Share2 className="mx-auto size-4" aria-hidden="true" /></button>
              <button type="button" data-delete="" aria-label={t("bookmarks.deleteCollection", { name: collection.name })} aria-expanded={confirmDeleteId === collection.id} className="min-h-11 min-w-11 rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring" disabled={remove.isPending} onClick={() => setConfirmDeleteId(confirmDeleteId === collection.id ? null : collection.id)}><Trash2 className="mx-auto size-4" aria-hidden="true" /></button>
              {confirmDeleteId === collection.id && (
                <div className="col-span-full flex flex-wrap items-center justify-end gap-1 border-t border-border p-1">
                  <button type="button" className="min-h-11 rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring" onClick={(event) => {
                    event.currentTarget.closest('[role="group"]')?.querySelector<HTMLButtonElement>("[data-delete]")?.focus();
                    setConfirmDeleteId(null);
                  }}>{t("common.cancel")}</button>
                  <button type="button" className="min-h-11 rounded-lg bg-destructive px-3 text-sm font-semibold text-destructive-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60" disabled={remove.isPending} onClick={() => { setConfirmDeleteId(null); remove.mutate({ id: collection.id }); }}>{t("admin.confirmAction")}</button>
                </div>
              )}
            </div>
          ))}
        </div>
        <CreateDisclosure
          label={t("bookmarks.newCollection")}
          open={createOpen}
          onOpenChange={setCreateOpen}
          className="mt-4"
          panelClassName="mt-3"
        >
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate({ name: name.trim() }); }}>
            <label className="min-w-0 basis-48 grow text-sm">{t("bookmarks.newCollection")}<input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} placeholder={t("bookmarks.newCollectionPlaceholder")} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
            <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!name.trim() || create.isPending}><FolderPlus className="size-4" aria-hidden="true" /> {t("bookmarks.create")}</Button>
          </form>
        </CreateDisclosure>
        </section>
        <div className="mt-4" aria-busy={searchTerm !== (postQuery ?? "")}>
          <PostFeed
            key={collectionId ?? "all"}
            currentUserId={user.id}
            bookmarkedOnly
            collectionId={collectionId}
            query={postQuery}
            emptyTitle={postQuery ? labels.noBookmarks : t("bookmarks.emptyTitle")}
            emptyDescription={postQuery ? "" : t("bookmarks.emptyBody")}
            emptyAction={postQuery ? (
              <Button type="button" className="min-h-11 rounded-full font-semibold" onClick={clearSearch}>{labels.clear}</Button>
            ) : (
              <Button type="button" className="min-h-11 rounded-full font-semibold" onClick={() => setCreateOpen(true)}>
                <FolderPlus className="size-4" aria-hidden="true" /> {t("bookmarks.newCollection")}
              </Button>
            )}
          />
        </div>
        <CreateDisclosure label={t("bookmarks.organize")} open={organizeOpen} onOpenChange={setOrganizeOpen} className="mt-6" panelClassName="mt-3">
          <div className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-(--shadow-card)">
            <BookmarkPostPicker selected={selectedPost} onSelect={setSelectedPost} enabled={organizeOpen} />
            <form className="grid gap-2 sm:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (selectedPost) setMeta.mutate({ postId: selectedPost.id, collectionId: collectionId ?? null, note: note.trim() || null }); }}>
              <label className="text-sm">{t("bookmarks.note")}<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t("bookmarks.notePlaceholder")} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
              <Button type="submit" className="min-h-11 self-end rounded-full font-semibold" disabled={!selectedPost || setMeta.isPending}>{collectionId ? t("bookmarks.saveNoteCollection") : t("bookmarks.saveNote")}</Button>
            </form>
            <form className="grid gap-2 sm:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (selectedPost) tagBookmark.mutate({ postId: selectedPost.id, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean) }); }}>
              <label className="text-sm">{t("extras.bookmarkTagsLabel")}<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder={t("extras.bookmarkTagsHint")} className="mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base" /></label>
              <Button type="submit" className="min-h-11 self-end rounded-full font-semibold" disabled={!selectedPost || tagBookmark.isPending}>{t("extras.bookmarkTagsSave")}</Button>
            </form>
          </div>
        </CreateDisclosure>
      </section>
    </SocialAppShell>
  );
}
