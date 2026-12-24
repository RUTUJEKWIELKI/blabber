import { Button } from "@blabber/ui/components/button";
import { useMediaQuery } from "@blabber/ui/components/overlay";
import { Select } from "@blabber/ui/components/select";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { Hash, History, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  parseSearchInput, privateSearchOptions, searchFilters, searchParams, searchRange, searchRequestKey,
  type SearchKind, type SearchParams,
} from "@/lib/search-query";
import { inputCls, labelCls } from "@/components/extras/shared";
import { ContentTabs } from "@/components/content-tabs";
import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { PostFeed } from "@/components/post-feed";
import { Search2 } from "@/components/beta5/search2";
import { trendingTags } from "@/lib/feed-ui";
import { WorkspaceHeading } from "@/components/workspace-heading";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import type { PersonSummary } from "@/lib/person";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/search")({
  component: SearchPage,
  validateSearch: searchParams,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.search") }] }),
});

function readRecentSearches(key: string): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.length <= 100).slice(0, 8) : [];
  } catch {
    return [];
  }
}

function SearchPage() {
  const { session } = Route.useRouteContext();
  const viewerId = session.data!.user.id;
  return <SearchView key={viewerId} viewerId={viewerId} />;
}

function SearchView({ viewerId }: { viewerId: string }) {
  const { t } = useI18n();
  const compact = useMediaQuery("(width < 40rem)");
  const router = useRouter();
  const navigate = Route.useNavigate();
  const params = Route.useSearch();
  const { q = "", author, topic, from, to, sort = "latest", media: mediaOnly = false } = params;
  const [term, setTerm] = useState(q);
  const recentKey = `incommon:recent-searches:${viewerId}`;
  const [recent, setRecent] = useState(() => readRecentSearches(recentKey));
  const [invalidFilters, setInvalidFilters] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  // The keyboard shortcut should lead directly to typing, but opening the page
  // on a touch device must not cover the initial results with a virtual keyboard.
  useEffect(() => {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, []);

  // The URL is the single source of committed search state. Debounce only
  // typing, not opening a link, restoring history or applying filters.
  useEffect(() => {
    setTerm(previous => previous.trim() === q ? previous : q);
    return () => window.clearTimeout(timer.current);
  }, [q]);
  const parsed = parseSearchInput(q);
  const deferredTerm = parsed.term;
  const hasFilters = Boolean(author || topic || from || to || mediaOnly);
  const hasQuery = parsed.hasQuery || hasFilters;
  const badDates = Boolean(from && to && from > to);
  // Author/topic/media filters target posts. Events and media previews
  // accept a date range, but need a text query.
  const datedPreview = parsed.hasQuery && (params.tab === "events" || params.tab === "media");
  const postFilters = author || topic || mediaOnly || ((from || to) && !datedPreview);
  const resultTab: SearchKind = !hasQuery ? "all" : postFilters ? "posts" : params.tab ?? "all";
  const showPosts = resultTab === "all" || resultTab === "posts" || resultTab === "hashtags";
  const showPeople = (resultTab === "people" || (resultTab === "all" && !parsed.hashtag)) && parsed.hasQuery;
  const range = searchRange(params);
  const hashtag = topic ?? parsed.hashtag;
  const filterKey = JSON.stringify([author, topic, from, to, mediaOnly, resultTab]);

  function commit(search: SearchParams, replace = false) {
    window.clearTimeout(timer.current);
    setInvalidFilters(false);
    void navigate({ search: searchParams.parse(search), replace, resetScroll: false });
  }

  const scopes: { id: SearchKind; label: string }[] = [
    { id: "all", label: t("common.all") },
    { id: "people", label: t("common.people") },
    { id: "posts", label: t("profile.tabsPosts") },
    { id: "hashtags", label: t("common.hashtags") },
    { id: "communities", label: t("beta5.searchCommunities") },
    { id: "channels", label: t("beta5.searchChannels") },
    { id: "events", label: t("beta5.searchEvents") },
    { id: "media", label: t("beta5.searchMedia") },
  ];
  const changeScope = (tab: SearchKind) => commit({
    q: term.trim() || undefined, tab, sort: params.sort,
    ...(tab === "posts" ? { author, topic, media: params.media } : {}),
    ...(tab === "posts" || tab === "events" || tab === "media" ? { from, to } : {}),
  });

  function runSearch(value: string, media = false) {
    setTerm(value);
    commit(value ? { q: value, media: media || undefined } : {});
  }

  function updateTerm(value: string) {
    setTerm(value);
    window.clearTimeout(timer.current);
    const change = () => commit({ ...params, q: value.trim() || undefined }, true);
    if (!value.trim()) change();
    else timer.current = window.setTimeout(change, 250);
  }

  async function copySearch() {
    try {
      // Only include the validated search fields, not unknown URL parameters.
      const href = router.buildLocation({ to: "/search", search: searchParams.parse(params) }).href;
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      toast.success(t("share.linkCopied"));
    } catch {
      toast.error(t("chat.copyFailed"));
    }
  }

  useEffect(() => {
    if (!deferredTerm) return;
    const timeout = window.setTimeout(() => {
      setRecent((previous) => {
        const next = [deferredTerm, ...previous.filter((item) => item !== deferredTerm)].slice(0, 8);
        try {
          window.localStorage.setItem(recentKey, JSON.stringify(next));
        } catch {
          // Recent searches are optional.
        }
        return next;
      });
    }, 800);
    return () => window.clearTimeout(timeout);
  }, [deferredTerm, recentKey]);

  const peopleQuery = useQuery({
    ...trpc.user.search.queryOptions({ query: parsed.hashtag ?? parsed.peopleTerm, sort: sort === "top" ? "popular" : "newest" }),
    ...privateSearchOptions(viewerId),
    enabled: showPeople,
  });
  const trendingQuery = useQuery({
    ...trpc.post.trendingHashtags.queryOptions({ limit: 8 }),
    ...privateSearchOptions(viewerId),
    enabled: !hasQuery,
  });

  return (
    <SocialAppShell activePage="search">
      <section className="py-4 sm:py-6">
        <WorkspaceHeading title={t("search.title")} subtitle={t("search.subtitle")} icon={Search}>
          <form
            role="search" aria-label={t("search.title")} className="relative mt-3"
            onSubmit={(event) => {
              event.preventDefault();
              commit({ ...params, q: term.trim() || undefined });
            }}
          >
            <Search
              className="pointer-events-none absolute top-1/2 start-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              value={term}
              maxLength={100}
              onChange={(event) => updateTerm(event.target.value)}
              placeholder={t("search.placeholder")}
              aria-label={t("search.placeholderShort")}
              className="min-h-12 w-full rounded-xl border border-border bg-card py-3 pe-12 ps-11 text-base text-foreground outline-none transition-[border-color,box-shadow,background-color] duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-primary/15"
            />
            {(term || hasFilters) && (
              <button
                type="button"
                aria-label={t("search.clear")}
                onClick={() => runSearch("")}
                className="absolute top-1/2 end-1 flex min-h-11 min-w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </form>
        </WorkspaceHeading>

        {parsed.hasQuery && (compact ? (
          <section aria-label={t("search.resultsLabel")} className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
            <label htmlFor="search-kind" className="text-sm font-semibold text-foreground">{t("search.resultsLabel")}</label>
            <Select id="search-kind" aria-label={t("search.resultsLabel")} value={resultTab}
              className="min-h-11 min-w-0 max-w-full rounded-xl bg-card text-sm"
              options={scopes.map(({ id, label }) => ({ value: id, label }))}
              onValueChange={(value) => { const scope = scopes.find(({ id }) => id === value); if (scope) changeScope(scope.id); }}
            />
          </section>
        ) : (
          <ContentTabs<SearchKind> panelId="search-results" label={t("search.resultsLabel")}
            active={resultTab} onChange={changeScope} tabs={scopes}
            className="mt-3 flex-wrap overflow-visible [&>button]:min-w-0 [&>button]:shrink [&>button]:whitespace-normal [&>button]:wrap-anywhere"
          />
        ))}
        <section className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {hasQuery && (showPosts || showPeople) && (
            <label className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">{t("common.sort")}
              <Select value={sort}
                onChange={(e) => commit({ ...params, q: term.trim() || undefined, sort: e.target.value === "top" ? "top" : undefined })}
                aria-label={t("search.sortLabel")} className="min-h-11 min-w-0 cursor-pointer rounded-xl border border-border bg-card px-3 text-base text-foreground">
                <option value="latest">{t("common.newest")}</option><option value="top">{t("common.mostPopular")}</option>
              </Select>
            </label>
          )}
          {hasQuery && !badDates && (
            <Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={copySearch}
              disabled={term.trim() !== q.trim()}>{t("share.copyLink")}</Button>
          )}
        </section>

        {(showPosts || !hasQuery || resultTab === "media" || resultTab === "events") && (
          <details className="mt-2 rounded-2xl border border-border bg-card px-3" open={hasFilters || undefined}>
            <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-primary-text">
              {resultTab === "events" || resultTab === "media" ? t("search.dates") : t("search.filters")}
            </summary>
            <form key={filterKey} className="grid min-w-0 grid-cols-1 items-end gap-3 pb-3 sm:grid-cols-2"
              onSubmit={event => {
                event.preventDefault();
                const filters = searchFilters(new FormData(event.currentTarget));
                if (!filters.success) { setInvalidFilters(true); return; }
                const tab = resultTab === "events" || resultTab === "media" ? resultTab : "posts";
                commit({
                  q: term.trim() || undefined, tab, sort: params.sort, ...filters.data,
                  media: filters.data.media ? true : undefined,
                });
              }}>
              {(showPosts || !hasQuery) && (
                <>
                  <label className={labelCls}>{t("search.author")}
                    <input type="text" name="author" autoCapitalize="none" maxLength={21} defaultValue={author} className={inputCls} />
                  </label>
                  <label className={labelCls}>{t("search.topic")}
                    <input type="text" name="topic" maxLength={101} defaultValue={topic} className={inputCls} />
                  </label>
                </>
              )}
              <label className={labelCls}>{t("beta5.searchFrom")}
                <input type="date" name="from" defaultValue={from} className={inputCls} />
              </label>
              <label className={labelCls}>{t("beta5.searchTo")}
                <input type="date" name="to" defaultValue={to} className={inputCls} />
              </label>
              {(showPosts || !hasQuery) && (
                <label className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
                  <input type="checkbox" name="media" defaultChecked={mediaOnly} className="size-4 accent-primary" />
                  {t("beta5.searchMediaOnly")}
                </label>
              )}
              <fieldset className="flex flex-wrap items-center justify-end gap-2">
                <Button type="button" variant="ghost" className="min-h-11 rounded-full" onClick={(event) => {
                  event.currentTarget.form?.reset();
                  commit({ q: term.trim() || undefined, sort: params.sort });
                }}>{t("common.clear")}</Button>
                <Button type="submit" className="min-h-11 rounded-full">{t("search.apply")}</Button>
              </fieldset>
              {(invalidFilters || badDates) && (
                <p className="text-sm text-destructive sm:col-span-2" role="alert">{t("search.invalidFilters")}</p>
              )}
            </form>
          </details>
        )}
        {!hasQuery && <p className="mt-2 text-[13px] text-muted-foreground">{t("search.operators")} <button type="button" className="min-h-11 cursor-pointer font-medium text-primary-text underline-offset-4 hover:underline" onClick={() => runSearch(t("search.operatorExample"))}>{t("search.operatorExample")}</button></p>}
        <section
          id="search-results"
          role={parsed.hasQuery && !compact ? "tabpanel" : undefined}
          aria-labelledby={parsed.hasQuery && !compact ? `search-results-${resultTab}` : undefined}
          className="min-w-0 wrap-anywhere"
        >
        {!hasQuery ? (
          <div className="mt-5 grid min-w-0 gap-4 [&>section]:min-w-0 [&>section]:rounded-xl [&>section]:border [&>section]:border-border [&>section]:bg-card [&>section]:p-4">
            {recent.length > 0 && (
              <section aria-labelledby="recent-searches">
                <div className="flex items-center justify-between gap-3">
                  <h2 id="recent-searches" className="flex scroll-mt-24 items-center gap-2 text-[17px] leading-6 font-semibold tracking-[-0.01em]">
                    <History className="size-4 text-primary-text" aria-hidden="true" />
                    {t("search.recent")}
                  </h2>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 rounded-full px-3 font-semibold text-primary-text hover:bg-primary/10 hover:text-primary-text"
                    onClick={() => {
                      setRecent([]);
                      try {
                        window.localStorage.removeItem(recentKey);
                      } catch {
                        // Nothing else to clear.
                      }
                    }}
                  >
                    {t("common.clear")}
                  </Button>
                </div>
                <ul className="mt-2 flex flex-wrap gap-2">
                  {recent.map((item) => (
                    <li key={item} className="min-w-0 max-w-full">
                      <button
                        type="button"
                        onClick={() => runSearch(item)}
                        title={item}
                        className="block min-h-11 max-w-full cursor-pointer truncate rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {item}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-labelledby="search-trending">
              <h2 id="search-trending" className="scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">
                {t("search.trendingHashtags")}
              </h2>
              {trendingQuery.isPending ? (
                <p className="mt-3 text-sm text-muted-foreground" role="status">
                  {t("shell.loadingHashtags")}
                </p>
              ) : trendingQuery.isError ? (
                <div className="mt-3 rounded-2xl border border-border bg-card px-4 py-4">
                  <p className="text-sm text-destructive" role="alert">{t("extras.loadError")}</p>
                  <Button type="button" variant="outline" className="mt-2 min-h-11" disabled={trendingQuery.isFetching} onClick={() => void trendingQuery.refetch()}>{t("common.tryAgain")}</Button>
                </div>
              ) : trendingTags(trendingQuery.data).length === 0 ? (
                <p className="mt-3 rounded-[16px] border border-dashed border-border bg-card shadow-(--shadow-card) px-4 py-8 text-center text-sm text-muted-foreground">
                  {t("search.noHashtags")}
                </p>
              ) : (
                <ul className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-(--shadow-card) text-card-foreground">
                  {trendingTags(trendingQuery.data).map(({ tag, count }) => (
                    <li key={tag} className="border-b border-border last:border-b-0">
                      <button
                        type="button"
                        onClick={() => runSearch(`#${tag}`)}
                        className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-4 py-3 text-left text-[15px] transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      >
                        <Hash className="size-4 text-primary-text" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{tag}</span>
                        <span className="text-[13px] tabular-nums text-muted-foreground">
                          {t("count.posts", { count })}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : (
          <>
            {showPeople && (
              <div className="mt-6">
                <h2 className="scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("search.peopleTitle")}</h2>
                <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-(--shadow-card) text-card-foreground">
                  {peopleQuery.isPending || peopleQuery.isFetching ? (
                    <div className="space-y-3 p-4" role="status" aria-label={t("search.searchingPeople")}>
                      <Skeleton className="h-11 w-56" />
                      <Skeleton className="h-11 w-44" />
                    </div>
                  ) : peopleQuery.isError ? (
                    <p className="px-4 py-6 text-sm text-destructive" role="alert">
                      {t("search.couldNotSearchPeople")}
                    </p>
                  ) : peopleQuery.data.length === 0 ? (
                    <p className="px-4 py-6 text-sm text-muted-foreground">
                      {t("search.noPeopleMatch", { query: deferredTerm })}
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {(peopleQuery.data as unknown as PersonSummary[]).map((person) => (
                        <li key={person.id} className="flex min-w-0 items-center gap-2 px-3 py-3 transition-colors hover:bg-muted/50 sm:gap-3 sm:px-4">
                          <Link
                            to="/users/$userId"
                            params={{ userId: person.id }}
                            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[12px] sm:gap-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            <UserAvatar name={person.name} image={person.image} className="size-10 text-sm" />
                            <span className="min-w-0 flex-1">
                              <span className="line-clamp-2 text-[15px] leading-5 font-semibold wrap-anywhere text-foreground">
                                {person.name}
                              </span>
                              {person.username && (
                                <span className="block truncate text-sm text-muted-foreground">
                                  @{person.username}
                                </span>
                              )}
                              {person.bio && (
                                <span className="mt-0.5 block truncate text-sm text-muted-foreground">
                                  <RichText content={person.bio} mode="snippet" />
                                </span>
                              )}
                            </span>
                            {person.followerCount != null && (
                              <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">
                                {t("count.followers", { count: person.followerCount })}
                              </span>
                            )}
                          </Link>
                          {!person.isSelf && (
                            <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {showPosts && !badDates && <div className="mt-6">
              <h2 className="scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">
                {hashtag ? t("search.postsWithTag", { tag: hashtag }) : t("profile.tabsPosts")}
              </h2>
              <div className="mt-3">
                <PostFeed
                  key={searchRequestKey(deferredTerm, sort) + filterKey}
                  currentUserId={viewerId}
                  query={topic ? deferredTerm || undefined : parsed.postQuery}
                  hashtag={hashtag}
                  searchRange={{ author, ...range }}
                  mediaFilter={mediaOnly ? "image" : "all"}
                  sort={sort}
                  emptyTitle={t("search.noPostsMatch")}
                  emptyDescription={t("search.noPostsMatchBody")}
                />
              </div>
            </div>}
          </>
        )}
        {!badDates && <Search2 viewerId={viewerId} query={author || topic ? "" : deferredTerm}
          onRunSearch={runSearch} kind={resultTab} {...range} mediaOnly={mediaOnly} />}
        </section>
      </section>
    </SocialAppShell>
  );
}
