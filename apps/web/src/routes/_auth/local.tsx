import { Button } from "@blabber/ui/components/button";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  PageHeader,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
} from "@/components/extras/shared";
import { PostCard, type FeedPost } from "@/components/post-card";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/local")({
  component: LocalPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.local") }] }),
});

function LocalPage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const invalidate = useInvalidate();
  const [region, setRegion] = useState("");
  const feed = useInfiniteQuery(
    trpc.extras.localFeed.infiniteQueryOptions(
      { limit: 20 },
      { getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined },
    ),
  );
  const currentRegion = feed.data?.pages[0]?.region ?? null;
  useEffect(() => {
    if (currentRegion) setRegion(currentRegion);
  }, [currentRegion]);

  const save = useMutation(
    trpc.extras.setRegion.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.localRegionSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const posts = (feed.data?.pages.flatMap((page) => page.items) ?? []) as unknown as FeedPost[];
  const needsRegion = feed.data?.pages[0]?.needsRegion ?? false;

  return (
    <SocialAppShell activePage="explore">
      <section className="py-6 sm:py-8">
        <PageHeader title={t("extras.localTitle")} subtitle={t("extras.localSubtitle")} />
        {currentRegion && (
          <p className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-accent px-2.5 py-1 text-sm font-medium text-primary-text [overflow-wrap:anywhere]">
            <MapPin className="size-4 shrink-0" aria-hidden="true" />
            {t("extras.localRegionIs", { region: currentRegion })}
          </p>
        )}

        <form
          className={`${panelCls} mt-5 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]`}
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate({ region: region.trim() || undefined });
          }}
        >
          <label className={`${labelCls} min-w-0`}>
            {t("extras.localRegionLabel")}
            <input
              value={region}
              maxLength={80}
              onChange={(e) => setRegion(e.target.value)}
              placeholder={t("extras.localRegionPlaceholder")}
              className={inputCls}
            />
          </label>
          <Button type="submit" className="min-h-11 rounded-xl font-semibold" disabled={save.isPending}>
            {t("extras.localRegionSave")}
          </Button>
        </form>

        <div className="mt-6">
          {feed.isPending ? (
            <LoadingLine />
          ) : feed.isError ? (
            <ErrorLine />
          ) : needsRegion ? (
            <EmptyBox>{t("extras.localNeedsRegion")}</EmptyBox>
          ) : !posts.length ? (
            <EmptyBox>{t("extras.localFeedEmpty")}</EmptyBox>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
              <div className="space-y-3">
                {posts.map((post) => (
                  <PostCard key={post.id} post={post} currentUserId={user.id} />
                ))}
              </div>
              {feed.hasNextPage && (
                <div className="border-t border-border px-4 py-4 text-center">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 rounded-full font-semibold"
                    disabled={feed.isFetchingNextPage}
                    onClick={() => void feed.fetchNextPage()}
                  >
                    {feed.isFetchingNextPage ? t("feed.loadingMore") : t("feed.loadMore")}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </SocialAppShell>
  );
}
