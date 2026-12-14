import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FolderPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/bookmarks")({
  component: BookmarksPage,
  head: () => ({ meta: [{ title: "Bookmarks | Incommon" }] }),
});
function BookmarksPage() {
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const queryClient = useQueryClient();
  const [collectionId, setCollectionId] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const [notePostId, setNotePostId] = useState("");
  const [note, setNote] = useState("");
  const collections = useQuery(trpc.safety.collections.queryOptions());
  const create = useMutation(trpc.safety.createCollection.mutationOptions({ onSuccess: async () => { setName(""); toast.success("Collection created"); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(e.message) }));
  const remove = useMutation(trpc.safety.deleteCollection.mutationOptions({ onSuccess: async () => { setCollectionId(undefined); toast.success("Collection deleted"); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(e.message) }));
  const setMeta = useMutation(trpc.safety.setBookmarkMeta.mutationOptions({ onSuccess: async () => { toast.success("Bookmark updated"); await queryClient.invalidateQueries(); }, onError: (e) => toast.error(e.message) }));
  return (
    <SocialAppShell activePage="bookmarks">
      <section className="py-6 sm:py-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Bookmarks</h1>
        <p className="mt-1 text-sm text-muted-foreground">Posts you saved for later, in collections with your own notes. Only you can see this.</p>
        <div className="mt-6 flex flex-wrap gap-1" role="group" aria-label="Bookmark collections">
          <button type="button" aria-pressed={!collectionId} onClick={() => setCollectionId(undefined)} className={`min-h-11 cursor-pointer rounded-control border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${!collectionId ? "border-primary bg-accent" : "border-border bg-card text-muted-foreground"}`}>All bookmarks</button>
          {((collections.data ?? []) as any[]).map((collection) => (
            <span key={collection.id} className="inline-flex items-center">
              <button type="button" aria-pressed={collectionId === collection.id} onClick={() => setCollectionId(collection.id)} className={`min-h-11 cursor-pointer rounded-control border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${collectionId === collection.id ? "border-primary bg-accent" : "border-border bg-card text-muted-foreground"}`}>{collection.name} ({collection.count})</button>
              <button type="button" aria-label={`Delete collection ${collection.name}`} className="min-h-11 min-w-11 cursor-pointer text-muted-foreground hover:text-destructive" disabled={remove.isPending} onClick={() => remove.mutate({ id: collection.id })}><Trash2 className="mx-auto size-4" aria-hidden="true" /></button>
            </span>
          ))}
        </div>
        <form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate({ name: name.trim() }); }}>
          <label className="min-w-48 flex-1 text-sm">New collection<input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} placeholder="Reading later" className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-card px-3 text-base" /></label>
          <Button type="submit" className="min-h-11" disabled={!name.trim() || create.isPending}><FolderPlus className="size-4" aria-hidden="true" /> Create</Button>
        </form>
        <form className="mt-4 grid gap-2 rounded-panel border border-border bg-card p-4 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (notePostId.trim()) setMeta.mutate({ postId: notePostId.trim(), collectionId: collectionId ?? null, note: note.trim() || null }); }}>
          <label className="text-sm">Post ID (from its link)<input value={notePostId} onChange={(e) => setNotePostId(e.target.value)} className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <label className="text-sm">Note for this bookmark<input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Why you saved it" className="mt-1 min-h-11 w-full rounded-control border border-control-border bg-background px-3 text-base" /></label>
          <Button type="submit" className="min-h-11 self-end" disabled={!notePostId.trim() || setMeta.isPending}>Save note{collectionId ? " + collection" : ""}</Button>
        </form>
        <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
          <PostFeed key={collectionId ?? "all"} currentUserId={user.id} bookmarkedOnly collectionId={collectionId} emptyTitle="No bookmarks here yet" emptyDescription="Use the Save button on any post and it will wait for you here." />
        </div>
      </section>
    </SocialAppShell>
  );
}
