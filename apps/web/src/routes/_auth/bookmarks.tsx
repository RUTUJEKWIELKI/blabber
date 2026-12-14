import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FolderPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/bookmarks")({
  component: BookmarksPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.bookmarks") }] }),
});
function BookmarksPage() {
  const { t, tError, formatNumber } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const [collectionId, setCollectionId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [notePostId, setNotePostId] = useState("");
  const [note, setNote] = useState("");
  const collections = useQuery(trpc.safety.collections.queryOptions());
  const create = useMutation(trpc.safety.createCollection.mutationOptions({ onSuccess: async () => { setName(""); toast.success(t("bookmarks.collectionCreated")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const remove = useMutation(trpc.safety.deleteCollection.mutationOptions({ onSuccess: async () => { setCollectionId(undefined); toast.success(t("bookmarks.collectionDeleted")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  const setMeta = useMutation(trpc.safety.setBookmarkMeta.mutationOptions({ onSuccess: async () => { toast.success(t("bookmarks.updated")); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(tError(e)) }));
  return (
    <SocialAppShell activePage="bookmarks">
      <section className="py-6 sm:py-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">{t("bookmarks.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("bookmarks.subtitle")}</p>
        <div className="mt-6 flex flex-wrap gap-1" role="group" aria-label={t("bookmarks.collectionsLabel")}>
          <button type="button" aria-pressed={!collectionId} onClick={() => setCollectionId(undefined)} className={`min-h-11 cursor-pointer rounded-control border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${!collectionId ? "border-primary bg-accent" : "border-border bg-card text-muted-foreground"}`}>{t("bookmarks.all")}</button>
          {((collections.data ?? []) as any[]).map((collection) => (
            <span key={collection.id} className="inline-flex items-center">
              <button type="button" aria-pressed={collectionId === collection.id} onClick={() => setCollectionId(collection.id)} className={`min-h-11 cursor-pointer rounded-control border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${collectionId === collection.id ? "border-primary bg-accent" : "border-border bg-card text-muted-foreground"}`}>{collection.name} ({formatNumber(collection.count)})</button>
              <button type="button" aria-label={t("bookmarks.deleteCollection", { name: collection.name })} className="min-h-11 min-w-11 cursor-pointer text-muted-foreground hover:text-destructive" disabled={remove.isPending} onClick={() => remove.mutate({ id: collection.id })}><Trash2 className="mx-auto size-4" aria-hidden="true" /></button>
            </span>
          ))}
        </div>
        <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate({ name: name.trim() }); }}>
          <label className="min-w-48 flex-1 text-sm">{t("bookmarks.newCollection")}<input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} placeholder={t("bookmarks.newCollectionPlaceholder")} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-card px-3 text-base" /></label>
          <Button type="submit" className="min-h-11" disabled={!name.trim() || create.isPending}><FolderPlus className="size-4" aria-hidden="true" /> {t("bookmarks.create")}</Button>
        </form>
        <form className="mt-4 grid gap-2 rounded-panel border border-border bg-card p-4 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (notePostId.trim()) setMeta.mutate({ postId: notePostId.trim(), collectionId: collectionId ?? null, note: note.trim() || null }); }}>
          <label className="text-sm">{t("bookmarks.postId")}<input value={notePostId} onChange={(e) => setNotePostId(e.target.value)} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <label className="text-sm">{t("bookmarks.note")}<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t("bookmarks.notePlaceholder")} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <Button type="submit" className="min-h-11 self-end" disabled={!notePostId.trim() || setMeta.isPending}>{collectionId ? t("bookmarks.saveNoteCollection") : t("bookmarks.saveNote")}</Button>
        </form>
        <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
          <PostFeed key={collectionId ?? "all"} currentUserId={user.id} bookmarkedOnly collectionId={collectionId} emptyTitle={t("bookmarks.emptyTitle")} emptyDescription={t("bookmarks.emptyBody")} />
        </div>
      </section>
    </SocialAppShell>
  );
}
