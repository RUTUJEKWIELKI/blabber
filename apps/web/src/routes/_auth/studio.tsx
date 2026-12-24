import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Activity, Hash } from "lucide-react";

import { creatorDeskCopy } from "@/lib/i18n/creator-desk";
import { CreatorDeskHeader } from "@/components/creator-desk";
import { CoAuthorRespondSection } from "@/components/extras/co-authors";
import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  panelCls,
} from "@/components/extras/shared";
import { PostCard, type FeedPost } from "@/components/post-card";
import SocialAppShell from "@/components/social-app-shell";
import { formatDate, formatDateOnly, formatNumberValue } from "@/lib/format";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { RichText } from "@/components/rich-text";

export const Route = createFileRoute("/_auth/studio")({
  component: StudioPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.studio") }] }),
});

function Stat({ label, value }: { label: string; value: number }) {
  const { formatNumber } = useI18n();
  return (
    <div><dt>{label}</dt><dd>{formatNumber(value)}</dd></div>
  );
}

function StudioPage() {
  const { t, language } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const stats = useQuery(trpc.extras.creatorStats.queryOptions());
  const wrapped = useQuery(trpc.extras.wrapped.queryOptions(undefined));

  const days = stats.data?.last14Days ?? [];
  const max = Math.max(1, ...days.flatMap((day) => [day.posts, day.likes]));
  const totalPosts = days.reduce((sum, day) => sum + day.posts, 0);
  const totalLikes = days.reduce((sum, day) => sum + day.likes, 0);

  const statCards: Array<{ label: MessageKey; value: number }> = stats.data
    ? [
        { label: "extras.studioPosts", value: stats.data.posts },
        { label: "extras.studioFollowers", value: stats.data.followers },
        { label: "extras.studioFollowing", value: stats.data.following },
        { label: "extras.studioLikes", value: stats.data.likesReceived },
        { label: "extras.studioViews", value: stats.data.views },
        { label: "extras.studioBookmarks", value: stats.data.bookmarksReceived },
        { label: "extras.studioReposts", value: stats.data.repostsReceived },
      ]
    : [];

  const wrappedCards: Array<{ label: MessageKey; value: number }> = wrapped.data
    ? [
        { label: "extras.wrappedPosts", value: wrapped.data.posts },
        { label: "extras.wrappedLikesGiven", value: wrapped.data.likesGiven },
        { label: "extras.wrappedLikesReceived", value: wrapped.data.likesReceived },
        { label: "extras.wrappedFollowersGained", value: wrapped.data.followers },
        { label: "extras.wrappedFollowingGained", value: wrapped.data.following },
        { label: "extras.wrappedActiveDays", value: wrapped.data.activeDays },
        { label: "extras.wrappedBookmarks", value: wrapped.data.bookmarks },
        { label: "extras.wrappedReposts", value: wrapped.data.reposts },
      ]
    : [];
  const wrappedEmpty =
    wrapped.data && wrappedCards.every(card => card.value === 0) && !wrapped.data.topHashtags.length && !wrapped.data.mostLikedPost;

  return (
    <SocialAppShell activePage="profile">
      <section className="creator-desk">
        <CreatorDeskHeader icon={Activity} title={t("extras.studioTitle")} description={t("extras.studioSubtitle")} />

        {stats.isPending ? (
          <LoadingLine />
        ) : stats.isError ? (
          <div className="mt-6">
            <ErrorLine />
          </div>
        ) : (
          stats.data && (
            <>
              <dl className="creator-ledger mt-4">
                {statCards.map((card) => (
                  <Stat key={card.label} label={t(card.label)} value={card.value} />
                ))}
              </dl>

              <div className={`${panelCls} mt-6`}>
                <h2 className="text-[17px] leading-6 font-semibold">{t("extras.studioLast14")}</h2>
                {days.length > 0 && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {formatDateOnly(days[0]!.date, language)} –{" "}
                    {formatDateOnly(days[days.length - 1]!.date, language)}
                  </p>
                )}
                {totalPosts + totalLikes === 0 ? (
                  <div className="mt-4">
                    <EmptyBox>{t("extras.studioNoActivity")}</EmptyBox>
                  </div>
                ) : (
                  <>
                    <div className="mt-4 flex gap-2">
                      {/* Y axis: unit count per day, 0 at the baseline. */}
                      <div
                        aria-hidden="true"
                        className="flex h-36 w-8 shrink-0 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground"
                      >
                        <span>{formatNumberValue(max, language)}</span>
                        <span>{formatNumberValue(Math.round(max / 2), language)}</span>
                        <span>0</span>
                      </div>
                      <div
                        className="flex h-36 min-w-0 flex-1 items-end gap-1 border-b border-border"
                        role="img"
                        aria-label={t("extras.studioChartLabel", {
                          posts: t("count.posts", { count: totalPosts }),
                          likes: t("count.likes", { count: totalLikes }),
                        })}
                      >
                        {days.map((day) => (
                          <div
                            key={day.date}
                            className="flex h-full min-w-0 flex-1 items-end justify-center gap-px"
                            title={t("extras.studioDayLabel", {
                              date: formatDateOnly(day.date, language),
                              posts: t("count.posts", { count: day.posts }),
                              likes: t("count.likes", { count: day.likes }),
                            })}
                          >
                            <span
                              className="w-1/3 bg-primary"
                              style={{ height: day.posts ? `${Math.max(3, (day.posts / max) * 100)}%` : "0%" }}
                            />
                            <span
                              className="w-1/3 bg-primary/40"
                              style={{ height: day.likes ? `${Math.max(3, (day.likes / max) * 100)}%` : "0%" }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                    {/* X axis: first and last day of the range (today). */}
                    <div aria-hidden="true" className="mt-1 ml-10 flex justify-between text-xs text-muted-foreground">
                      <span>{days[0] ? formatDateOnly(days[0].date, language, { day: "numeric", month: "short" }) : ""}</span>
                      <span>{days.length ? formatDateOnly(days[days.length - 1]!.date, language, { day: "numeric", month: "short" }) : ""}</span>
                    </div>
                    <p className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
                      <span>
                        <span className="mr-1 inline-block size-2.5 bg-primary" aria-hidden="true" />
                        {t("extras.studioPosts")}
                      </span>
                      <span>
                        <span className="mr-1 inline-block size-2.5 bg-primary/40" aria-hidden="true" />
                        {t("extras.studioLikes")}
                      </span>
                      <span>{t("extras.studioChartUnit")}</span>
                    </p>
                    <details className="creator-days mt-3">
                      <summary>{creatorDeskCopy(language).dailyFigures}</summary>
                      <table><thead><tr><th scope="col">{t("beta5.journalDate")}</th><th scope="col">{t("extras.studioPosts")}</th><th scope="col">{t("extras.studioLikes")}</th></tr></thead>
                        <tbody>{days.map(day => <tr key={day.date}><th scope="row">{formatDateOnly(day.date, language)}</th><td>{formatNumberValue(day.posts, language)}</td><td>{formatNumberValue(day.likes, language)}</td></tr>)}</tbody>
                      </table>
                    </details>
                  </>
                )}
              </div>

              <h2 className="mt-8 text-[17px] leading-6 font-semibold">{t("extras.studioTopPosts")}</h2>
              {stats.data.topPosts.length ? (
                <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                  <div className="space-y-3">
                    {(stats.data.topPosts as unknown as FeedPost[]).map((post) => (
                      <PostCard key={post.id} post={post} currentUserId={user.id} />
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mt-3">
                  <EmptyBox>{t("extras.studioNoTopPosts")}</EmptyBox>
                </div>
              )}
            </>
          )
        )}

        {wrapped.isPending ? (
          <LoadingLine />
        ) : wrapped.isError ? (
          <div className="mt-8">
            <ErrorLine />
          </div>
        ) : (
          wrapped.data && (
            <section className="mt-10" aria-label={t("extras.wrappedTitle", { year: wrapped.data.year })}>
              <h2 className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">
                {t("extras.wrappedTitle", { year: wrapped.data.year })}
              </h2>
              {wrappedEmpty ? (
                <div className="mt-3">
                  <EmptyBox>{t("extras.wrappedEmpty")}</EmptyBox>
                </div>
              ) : (
                <>
                  <dl className="creator-ledger mt-4">
                    {wrappedCards.map((card) => (
                      <Stat key={card.label} label={t(card.label)} value={card.value} />
                    ))}
                  </dl>
                  <div className={`${panelCls} mt-4`}>
                    <h3 className="text-[17px] leading-6 font-semibold">{t("extras.wrappedTopHashtags")}</h3>
                    {wrapped.data.topHashtags.length ? (
                      <ul className="mt-3 flex flex-wrap gap-2">
                        {wrapped.data.topHashtags.map((entry: any) => (
                          <li key={entry.tag}>
                            <Link
                              to="/tags/$tag"
                              params={{ tag: entry.tag }}
                              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              <Hash className="size-4 text-primary-text" aria-hidden="true" />
                              {entry.tag}
                              <span className="tabular-nums text-muted-foreground">
                                {t("count.posts", { count: entry.count })}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">{t("extras.wrappedNoHashtags")}</p>
                    )}
                    {wrapped.data.mostLikedPost && (
                      <div className="mt-5 border-t border-border pt-4">
                        <h3 className="text-[17px] leading-6 font-semibold">{t("extras.wrappedMostLiked")}</h3>
                        <Link
                          to="/posts/$postId"
                          params={{ postId: wrapped.data.mostLikedPost.id }}
                          className="mt-2 block rounded-2xl border border-border bg-background p-4 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {wrapped.data.mostLikedPost.imageUrl && (
                            <img
                              src={wrapped.data.mostLikedPost.imageUrl}
                              alt=""
                              className="mb-3 aspect-[16/10] max-h-56 w-full rounded-xl object-cover"
                              loading="lazy"
                            />
                          )}
                          <p className="text-sm leading-6 break-words whitespace-pre-wrap">
                            <RichText content={wrapped.data.mostLikedPost.content} mode="snippet" />
                          </p>
                          <p className="mt-2 text-xs text-muted-foreground">
                            {t("count.likes", { count: wrapped.data.mostLikedPost.likeCount })} ·{" "}
                            {formatDate(wrapped.data.mostLikedPost.createdAt, language)}
                          </p>
                        </Link>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          )
        )}

        <CoAuthorRespondSection />
      </section>
    </SocialAppShell>
  );
}
