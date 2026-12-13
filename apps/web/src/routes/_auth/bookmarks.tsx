import { createFileRoute } from "@tanstack/react-router";

import { PostFeed } from "@/components/post-feed";
import SocialAppShell from "@/components/social-app-shell";

export const Route = createFileRoute("/_auth/bookmarks")({
  component: BookmarksPage,
  head: () => ({ meta: [{ title: "Bookmarks | Incommon" }] }),
});

function BookmarksPage() {
  const { session } = Route.useRouteContext();
  const user = session.data!.user;

  return (
    <SocialAppShell activePage="bookmarks">
      <section className="py-6 sm:py-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Bookmarks</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Posts you saved for later. Only you can see this list.
        </p>
        <div className="mt-6 overflow-hidden rounded-panel border border-border bg-card">
          <PostFeed
            currentUserId={user.id}
            bookmarkedOnly
            emptyTitle="No bookmarks yet"
            emptyDescription="Use the Save button on any post and it will wait for you here."
          />
        </div>
      </section>
    </SocialAppShell>
  );
}
