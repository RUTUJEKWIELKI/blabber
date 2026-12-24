import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Rss, Share2, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  UserSearchPicker,
  inputCls,
  labelCls,
  panelCls,
  useCopyLink,
  useInvalidate,
  type PersonUser,
} from "@/components/extras/shared";
import { SimpleDialog } from "@/components/post-extras";
import { PostCard, type FeedPost } from "@/components/post-card";
import { CreateDisclosure } from "@/components/create-disclosure";
import { DiscoveryHeading } from "@/components/discovery/desk";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/feeds")({
  component: FeedsPage,
  validateSearch: z.object({ token: optionalStringParam(200) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.feeds") }] }),
});

type CustomFeed = {
  id: string;
  name: string;
  hashtags: string[];
  words: string[];
  authorIds: string[];
};

function splitList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim().replace(/^#/, ""))
    .filter(Boolean);
}

function FeedPosts({ feedId, currentUserId }: { feedId: string; currentUserId: string }) {
  const { t } = useI18n();
  const query = useInfiniteQuery(
    trpc.extras.customFeedPosts.infiniteQueryOptions(
      { id: feedId, limit: 20 },
      { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined },
    ),
  );
  if (query.isPending) return <LoadingLine />;
  if (query.isError) return <ErrorLine />;
  const posts = query.data.pages.flatMap((page) => page.items) as unknown as FeedPost[];
  if (!posts.length) return <EmptyBox>{t("extras.feedNoPosts")}</EmptyBox>;
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
      <div className="space-y-3">
        {posts.map((post) => (
          <PostCard key={post.id} post={post} currentUserId={currentUserId} />
        ))}
      </div>
      {query.hasNextPage && (
        <div className="border-t border-border px-4 py-4 text-center">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 rounded-full font-semibold"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? t("feed.loadingMore") : t("feed.loadMore")}
          </Button>
        </div>
      )}
    </div>
  );
}

function SharedFeed({ token, currentUserId }: { token: string; currentUserId: string }) {
  const { t } = useI18n();
  const query = useInfiniteQuery(
    trpc.extras.getSharedCustomFeed.infiniteQueryOptions(
      { token, limit: 20 },
      { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined },
    ),
  );
  if (query.isPending) return <LoadingLine />;
  if (query.isError) return <EmptyBox>{t("extras.feedSharedMissing")}</EmptyBox>;
  const feed = query.data.pages[0]!.feed;
  const posts = query.data.pages.flatMap((page) => page.items) as unknown as FeedPost[];
  return (
    <div className="mt-6">
      <Link
        to="/feeds"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("extras.feedBack")}
      </Link>
      <h2 className="mt-2 text-[21px] leading-7 font-[650] tracking-[-0.01em]">{feed.name}</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("extras.feedSharedBy", { name: feed.owner.name })}
      </p>
      <div className="mt-4">
        {!posts.length ? (
          <EmptyBox>{t("extras.feedNoPosts")}</EmptyBox>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
            <div className="space-y-3">
              {posts.map((post) => (
                <PostCard key={post.id} post={post} currentUserId={currentUserId} />
              ))}
            </div>
            {query.hasNextPage && (
              <div className="border-t border-border px-4 py-4 text-center">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 rounded-full font-semibold"
                  disabled={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                >
                  {query.isFetchingNextPage ? t("feed.loadingMore") : t("feed.loadMore")}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function FeedsPage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const { token } = Route.useSearch();
  const user = session.data!.user;
  const invalidate = useInvalidate();
  const copyLink = useCopyLink();
  const [name, setName] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [words, setWords] = useState("");
  const [authors, setAuthors] = useState<PersonUser[]>([]);
  const [openFeedId, setOpenFeedId] = useState<string | null>(null);

  const [deleting, setDeleting] = useState<CustomFeed | null>(null);
  const feeds = useQuery({ ...trpc.extras.listCustomFeeds.queryOptions(), enabled: !token });
  const create = useMutation(
    trpc.extras.createCustomFeed.mutationOptions({
      onSuccess: async (feed) => {
        toast.success(t("extras.feedCreated"));
        setName("");
        setHashtags("");
        setWords("");
        setAuthors([]);
        setOpenFeedId(feed.id);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const remove = useMutation(
    trpc.extras.deleteCustomFeed.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.feedDeleted"));
        setOpenFeedId(null);
        setDeleting(null);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const share = useMutation(
    trpc.extras.shareCustomFeed.mutationOptions({
      onSuccess: async (result) => {
        await copyLink(`${window.location.origin}/feeds?token=${result.token}`);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const canCreate =
    name.trim().length > 0 &&
    (splitList(hashtags).length > 0 || splitList(words).length > 0 || authors.length > 0);

  return (
    <SocialAppShell activePage="explore">
      <section className="discovery-desk">
        <DiscoveryHeading icon={Rss} title={t("extras.feedsTitle")} subtitle={t("extras.feedsSubtitle")} />
        {token ? (
          <SharedFeed token={token} currentUserId={user.id} />
        ) : (
          <>
            <CreateDisclosure label={t("extras.feedCreate")} className="mt-6" panelClassName="mt-4">
            <form
              className={`${panelCls} space-y-4`}
              onSubmit={(event) => {
                event.preventDefault();
                if (!canCreate) return;
                create.mutate({
                  name: name.trim(),
                  hashtags: splitList(hashtags),
                  words: splitList(words),
                  authorIds: authors.map((author) => author.id),
                });
              }}
            >
              <label className={labelCls}>
                {t("extras.feedName")}
                <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} className={inputCls} />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelCls}>
                  {t("extras.feedHashtags")}
                  <input value={hashtags} onChange={(e) => setHashtags(e.target.value)} className={inputCls} />
                  <span className="mt-1 block text-xs font-normal text-muted-foreground">{t("extras.feedHashtagsHint")}</span>
                </label>
                <label className={labelCls}>
                  {t("extras.feedWords")}
                  <input value={words} onChange={(e) => setWords(e.target.value)} className={inputCls} />
                  <span className="mt-1 block text-xs font-normal text-muted-foreground">{t("extras.feedWordsHint")}</span>
                </label>
              </div>
              <div>
                <span className="text-sm font-medium">{t("extras.feedAuthors")}</span>
                {authors.length > 0 && (
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {authors.map((author) => (
                      <li key={author.id}>
                        <span className="inline-flex min-h-11 items-center gap-1 rounded-full border border-primary bg-primary/10 font-semibold text-primary-text px-3 text-sm font-medium">
                          {author.name}
                          <button
                            type="button"
                            aria-label={t("extras.feedRemoveAuthor", { name: author.name })}
                            className="cursor-pointer rounded-full p-1 focus-visible:outline-2 focus-visible:outline-ring"
                            onClick={() => setAuthors(authors.filter((item) => item.id !== author.id))}
                          >
                            <X className="size-3.5" aria-hidden="true" />
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2">
                  <UserSearchPicker
                    label={t("extras.feedAuthors")}
                    placeholder={t("extras.feedAuthorSearch")}
                    excludeIds={authors.map((author) => author.id)}
                    onPick={(person) => setAuthors([...authors, person])}
                  />
                </div>
              </div>
              <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!canCreate || create.isPending}>
                <Rss className="size-4" aria-hidden="true" /> {t("extras.feedCreate")}
              </Button>
            </form>
            </CreateDisclosure>

            <div className="mt-8">
              {feeds.isPending ? (
                <LoadingLine />
              ) : feeds.isError ? (
                <ErrorLine />
              ) : !feeds.data.items.length ? (
                <EmptyBox>{t("extras.feedEmpty")}</EmptyBox>
              ) : (
                <ul className="discovery-feed-index">
                  {(feeds.data.items as CustomFeed[]).map((feed) => (
                    <li key={feed.id} className={panelCls}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[17px] leading-6 font-semibold">{feed.name}</span>
                          <span className="mt-1 flex flex-wrap gap-1">
                            {feed.hashtags.map((tag, index) => <span className="discovery-feed-rule" key={`tag-${index}`}>#{tag}</span>)}
                            {feed.words.map((word, index) => <span className="discovery-feed-rule" key={`word-${index}`}>{word}</span>)}
                            {!!feed.authorIds.length && <span className="discovery-feed-rule">{t("extras.feedAuthors")}: {feed.authorIds.length}</span>}
                          </span>
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant={openFeedId === feed.id ? "default" : "outline"}
                          className="min-h-11 rounded-full font-semibold"
                          aria-expanded={openFeedId === feed.id}
                          onClick={() => setOpenFeedId(openFeedId === feed.id ? null : feed.id)}
                        >
                          {t("extras.open")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 rounded-full font-semibold"
                          disabled={share.isPending}
                          onClick={() => share.mutate({ id: feed.id })}
                        >
                          <Share2 className="size-4" aria-hidden="true" /> {t("extras.feedShare")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive rounded-full font-semibold"
                          aria-label={t("extras.feedDelete")}
                          disabled={remove.isPending}
                          onClick={() => setDeleting(feed)}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                      {openFeedId === feed.id && (
                        <div className="mt-4">
                          <FeedPosts feedId={feed.id} currentUserId={user.id} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
      <SimpleDialog open={Boolean(deleting && !token)} title={t("extras.feedDelete")} onClose={() => setDeleting(null)}>
        <p dir="auto" className="wrap-anywhere font-semibold">{deleting?.name}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={remove.isPending} onClick={() => setDeleting(null)}>{t("common.cancel")}</Button>
          <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => deleting && remove.mutate({ id: deleting.id })}>{t("common.delete")}</Button>
        </div>
      </SimpleDialog>
    </SocialAppShell>
  );
}
