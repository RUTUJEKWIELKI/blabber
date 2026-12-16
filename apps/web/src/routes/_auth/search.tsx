import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Hash, History, Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { z } from "zod";
import { optionalStringParam } from "@/lib/search-params";
import { parseSearchInput, searchRequestKey } from "@/lib/search-query";

import { ContentTabs } from "@/components/content-tabs";
import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { PostFeed } from "@/components/post-feed";
import { Search2, type SearchKind } from "@/components/beta5/search2";
import { trendingTags } from "@/lib/feed-ui";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import type { PersonSummary } from "@/lib/person";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/search")({
  component: SearchPage,
  validateSearch: z.object({ q: optionalStringParam(100) }),
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.search") }] }),
});

const RECENT_KEY = "incommon:recent-searches";

function readRecentSearches(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function SearchPage() {
  const { t } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [term, setTerm] = useState(q ?? "");
  const [recent, setRecent] = useState<string[]>(() => readRecentSearches());
  // One tab + filter system for the whole page (A21): the extra
  // results panel below is controlled by these, not its own tabs.
  const [resultTab, setResultTab] = useState<SearchKind>("all");
  const [sort, setSort] = useState<"latest" | "top">("latest");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mediaOnly, setMediaOnly] = useState(false);
  // Debounced term drives every query. Each term is its own react-query
  // key, so a slow response for an older term can never overwrite the
  // results of a newer one; clearing settles immediately.
  const [deferredTerm, setDeferredTerm] = useState(() => (q ?? "").trim());
  useEffect(() => {
    const trimmed = term.trim();
    if (!trimmed) { setDeferredTerm(""); return; }
    const timeout = window.setTimeout(() => setDeferredTerm(trimmed), 250);
    return () => window.clearTimeout(timeout);
  }, [term]);
  const parsed = parseSearchInput(deferredTerm);
  const hasQuery = parsed.hasQuery;
  const hashtag = parsed.hashtag;
  const peopleTerm = parsed.peopleTerm;

  useEffect(() => {
    setTerm(q ?? "");
  }, [q]);

  useEffect(() => {
    if (!hasQuery) return;
    const timeout = window.setTimeout(() => {
      setRecent((previous) => {
        const next = [deferredTerm, ...previous.filter((item) => item !== deferredTerm)].slice(0, 8);
        try {
          window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
        } catch {
          // Recent searches are optional.
        }
        return next;
      });
    }, 800);
    return () => window.clearTimeout(timeout);
  }, [deferredTerm, hasQuery]);

  const peopleQuery = useQuery({
    ...trpc.user.search.queryOptions({ query: peopleTerm, sort: sort === "top" ? "popular" : "newest" }),
    enabled: hasQuery && !hashtag,
  });
  const trendingQuery = useQuery({
    ...trpc.post.trendingHashtags.queryOptions({ limit: 8 }),
    enabled: !hasQuery,
  });

  function runSearch(value: string) {
    setTerm(value);
    void navigate({ search: value ? { q: value } : {}, replace: true });
  }

  return (
    <SocialAppShell activePage="search">
      <section className="py-4 sm:py-6">
        <h1 className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">{t("search.title")}</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {t("search.subtitle")}
        </p>

        <form
          className="relative mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            runSearch(term.trim());
          }}
        >
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={term}
            autoFocus
            onChange={(event) => setTerm(event.target.value)}
            placeholder={t("search.placeholder")}
            aria-label={t("search.placeholderShort")}
            className="min-h-12 w-full rounded-full border border-border bg-secondary py-3 pr-12 pl-11 text-base text-foreground outline-none transition-[border-color,box-shadow,background-color] duration-150 motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-primary focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          {term && (
            <button
              type="button"
              aria-label={t("search.clear")}
              onClick={() => runSearch("")}
              className="absolute top-1/2 right-1 flex min-h-11 min-w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </form>

        {hasQuery && (
          <>
            <ContentTabs
              panelId="search-results"
              label={t("search.resultsLabel")}
              active={resultTab}
              onChange={setResultTab}
              className="sticky top-12 z-(--layer-sticky) mt-4 lg:top-0"
              tabs={[
                { id: "all", label: t("common.all") },
                { id: "people", label: t("common.people") },
                { id: "posts", label: t("profile.tabsPosts") },
                { id: "hashtags", label: t("common.hashtags") },
                { id: "communities", label: t("beta5.searchCommunities") },
                { id: "channels", label: t("beta5.searchChannels") },
                { id: "events", label: t("beta5.searchEvents") },
                { id: "media", label: t("beta5.searchMedia") },
              ]}
            />
            <div className="mt-2 grid min-w-0 grid-cols-1 items-end gap-3 rounded-2xl border border-border bg-card p-3 sm:grid-cols-3">
              <label className="grid min-w-0 gap-1 text-sm font-medium text-muted-foreground">{t("common.sort")}
                <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t("search.sortLabel")} className="min-h-11 w-full min-w-0 cursor-pointer rounded-xl border border-border bg-card px-3 text-base font-medium text-foreground outline-none transition-[border-color,box-shadow,background-color] duration-150 motion-reduce:transition-none hover:bg-accent focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15">
                  <option value="latest">{t("common.newest")}</option><option value="top">{t("common.mostPopular")}</option>
                </Select></label>
              <label className="grid min-w-0 gap-1 text-sm font-medium text-muted-foreground">{t("beta5.searchFrom")}
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 text-base text-foreground outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15" />
              </label>
              <label className="grid min-w-0 gap-1 text-sm font-medium text-muted-foreground">{t("beta5.searchTo")}
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 text-base text-foreground outline-none focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15" />
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground sm:col-span-3">
                <input type="checkbox" checked={mediaOnly} onChange={(e) => setMediaOnly(e.target.checked)} className="size-4 accent-primary" />
                {t("beta5.searchMediaOnly")}
              </label>
            </div>
          </>
        )}
        <p className="mt-2 text-[13px] text-muted-foreground">{t("search.operators")} <button type="button" className="min-h-11 cursor-pointer font-medium text-primary-text underline-offset-4 hover:underline" onClick={() => runSearch(t("search.operatorExample"))}>{t("search.operatorExample")}</button></p>
        <section
          id="search-results"
          role={hasQuery ? "tabpanel" : undefined}
          aria-labelledby={hasQuery ? `search-results-${resultTab}` : undefined}
          className="min-w-0 wrap-anywhere"
        >
        {!hasQuery ? (
          <div className="mt-6 space-y-6">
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
                        window.localStorage.removeItem(RECENT_KEY);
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
                        className="min-h-11 max-w-full cursor-pointer rounded-full border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
              ) : trendingQuery.isError || trendingTags(trendingQuery.data).length === 0 ? (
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
            {(resultTab === "all" || resultTab === "people") && !hashtag && (
              <div className="mt-6">
                <h2 className="scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("search.peopleTitle")}</h2>
                <div className="mt-3 overflow-hidden rounded-[16px] border border-border bg-card shadow-(--shadow-card) text-card-foreground">
                  {peopleQuery.isPending ? (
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
                        <li key={person.id} className="flex min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50">
                          <Link
                            to="/users/$userId"
                            params={{ userId: person.id }}
                            className="flex min-w-0 flex-1 items-center gap-3 rounded-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          >
                            <UserAvatar name={person.name} image={person.image} className="size-10 text-sm" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[15px] leading-5 font-semibold text-foreground">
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

            {(resultTab === "all" || resultTab === "posts" || resultTab === "hashtags") && <div className="mt-6">
              <h2 className="scroll-mt-24 text-[17px] leading-6 font-semibold tracking-[-0.01em]">
                {hashtag ? t("search.postsWithTag", { tag: hashtag }) : t("profile.tabsPosts")}
              </h2>
              <div className="mt-3">
                <PostFeed
                  key={searchRequestKey(deferredTerm, sort)}
                  currentUserId={user.id}
                  query={parsed.postQuery}
                  hashtag={hashtag}
                  sort={sort}
                  emptyTitle={t("search.noPostsMatch")}
                  emptyDescription={t("search.noPostsMatchBody")}
                />
              </div>
            </div>}
          </>
        )}
        <Search2 query={deferredTerm} onRunSearch={runSearch} kind={resultTab} from={from} to={to} mediaOnly={mediaOnly} />
        </section>
      </section>
    </SocialAppShell>
  );
}
