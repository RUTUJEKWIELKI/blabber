import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookmarkPlus, CalendarDays, Hash, Radio, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { EmptyBox, inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import { UserAvatar } from "@/components/user-avatar";
import { highlightSegments } from "@/lib/beta5";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";
import { richTextToPlainText } from "@/lib/rich-text/parser";

function Highlighted({ text, query }: { text: string; query: string }) {
  const { t } = useI18n();
  const safeText = richTextToPlainText(text, { spoilerPlaceholder: t("format.spoilerHidden") });
  return (
    <>
      {highlightSegments(safeText, query).map((segment, i) =>
        segment.hit
          ? <mark key={i} className="rounded-sm bg-accent px-0.5 text-foreground">{segment.text}</mark>
          : <span key={i}>{segment.text}</span>,
      )}
    </>
  );
}

type Kind = "all" | "people" | "posts" | "communities" | "channels" | "events" | "media";

/**
 * Search 2.0 panel under the classic results: server history, saved
 * searches with alerts, suggestions, did-you-mean, date/media filters and
 * communities/channels/events/media results with highlighting.
 */
export function Search2({ query, onRunSearch }: {
  query: string;
  onRunSearch: (value: string) => void;
}) {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const invalidate = () => void queryClient.invalidateQueries();
  const onError = (error: unknown) => toast.error(tError(error as never));
  const [kind, setKind] = useState<Kind>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mediaOnly, setMediaOnly] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveAlert, setSaveAlert] = useState(false);
  const hasQuery = query.trim().length > 0;

  const record = useMutation(trpc.beta5.searchRecord.mutationOptions({ onSuccess: invalidate }));
  const recordedFor = useRef("");
  useEffect(() => {
    if (!hasQuery || recordedFor.current === query) return;
    const timeout = window.setTimeout(() => {
      recordedFor.current = query;
      record.mutate({ query });
    }, 900);
    return () => window.clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, hasQuery]);

  const results = useQuery({
    ...trpc.beta5.searchAll.queryOptions({
      query,
      kind,
      mediaOnly,
      ...(from ? { from: new Date(`${from}T00:00:00`).toISOString() } : {}),
      ...(to ? { to: new Date(`${to}T23:59:59`).toISOString() } : {}),
    }),
    enabled: hasQuery,
  });
  const history = useQuery(trpc.beta5.searchHistoryList.queryOptions());
  const saved = useQuery(trpc.beta5.savedSearchList.queryOptions());
  const clearHistory = useMutation(trpc.beta5.searchHistoryClear.mutationOptions({ onSuccess: invalidate, onError }));
  const createSaved = useMutation(trpc.beta5.savedSearchCreate.mutationOptions({
    onSuccess: () => { toast.success(t("beta5.saved")); setSaveName(""); invalidate(); },
    onError,
  }));
  const updateSaved = useMutation(trpc.beta5.savedSearchUpdate.mutationOptions({ onSuccess: invalidate, onError }));
  const deleteSaved = useMutation(trpc.beta5.savedSearchDelete.mutationOptions({ onSuccess: invalidate, onError }));

  const kinds: [Kind, string][] = [
    ["all", t("common.all")],
    ["people", t("common.people")],
    ["posts", t("profile.tabsPosts")],
    ["communities", t("beta5.searchCommunities")],
    ["channels", t("beta5.searchChannels")],
    ["events", t("beta5.searchEvents")],
    ["media", t("beta5.searchMedia")],
  ];

  return (
    <section aria-label={t("beta5.searchAdvanced")} className={`mt-8 ${panelCls}`}>
      <h2 className="text-[17px] leading-6 font-semibold">{t("beta5.searchAdvanced")}</h2>

      {history.data && history.data.length > 0 && (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">{t("beta5.searchHistory")}</h3>
            <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
              onClick={() => clearHistory.mutate()}>
              {t("common.clear")}
            </Button>
          </div>
          <ul className="flex flex-wrap gap-1">
            {history.data.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => onRunSearch(item.query)}
                  className="min-h-11 cursor-pointer rounded-xl border border-border bg-card px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  {item.query}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4">
        <h3 className="text-sm font-semibold">{t("beta5.searchSaved")}</h3>
        {!saved.data?.length ? (
          <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchSavedEmpty")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
            {saved.data.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <button type="button" onClick={() => onRunSearch(item.query)}
                  className="min-h-11 flex-1 cursor-pointer text-left text-sm focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="font-semibold">{item.name}</span>{" "}
                  <span className="text-muted-foreground">{item.query}</span>
                </button>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={item.alertEnabled} className="size-4 accent-primary"
                    onChange={(e) => updateSaved.mutate({ id: item.id, alertEnabled: e.target.checked })} />
                  {t("beta5.searchAlert")}
                </label>
                <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
                  aria-label={t("common.delete")}
                  onClick={() => deleteSaved.mutate({ id: item.id })}>
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {hasQuery && (
          <form className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              createSaved.mutate({
                name: saveName.trim() || query, query, mediaOnly, alertEnabled: saveAlert,
              });
            }}>
            <label className={`${labelCls} min-w-44 flex-1`}>{t("beta5.searchName")}
              <input value={saveName} onChange={(e) => setSaveName(e.target.value)}
                placeholder={query} className={inputCls} />
            </label>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={saveAlert} onChange={(e) => setSaveAlert(e.target.checked)} className="size-4 accent-primary" />
              {t("beta5.searchAlert")}
            </label>
            <Button type="submit" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={createSaved.isPending}>
              <BookmarkPlus className="size-4" aria-hidden="true" /> {t("beta5.searchSave")}
            </Button>
          </form>
        )}
      </div>

      {hasQuery && (
        <>
          <div className="mt-5 flex flex-wrap gap-1" role="tablist" aria-label={t("search.resultsLabel")}>
            {kinds.map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={kind === id}
                onClick={() => setKind(id)}
                className={`min-h-11 cursor-pointer rounded-full border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring ${kind === id ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground"}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className={labelCls}>{t("beta5.searchFrom")}
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>{t("beta5.searchTo")}
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputCls} />
            </label>
            <label className="flex min-h-11 items-center gap-2 self-end text-sm">
              <input type="checkbox" checked={mediaOnly} onChange={(e) => setMediaOnly(e.target.checked)} className="size-4 accent-primary" />
              {t("beta5.searchMediaOnly")}
            </label>
          </div>

          {results.isPending ? <LoadingLine /> : results.isError || !results.data ? (
            <p className="mt-4 text-sm text-destructive" role="alert">{t("search.couldNotSearchPeople")}</p>
          ) : (
            <div className="mt-4 space-y-6">
              {results.data.didYouMean.length > 0 && (
                <p className="text-sm">
                  {t("beta5.searchDidYouMean")}{" "}
                  {results.data.didYouMean.map((candidate) => (
                    <button key={candidate} type="button" onClick={() => onRunSearch(candidate)}
                      className="mr-2 min-h-11 cursor-pointer font-semibold text-primary-text underline-offset-4 hover:underline">
                      {candidate}
                    </button>
                  ))}
                </p>
              )}
              {results.data.suggestions.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold">{t("beta5.searchSuggestions")}</h3>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {results.data.suggestions.map((suggestion) => (
                      <li key={suggestion}>
                        <button type="button" onClick={() => onRunSearch(suggestion)}
                          className="min-h-11 cursor-pointer rounded-xl border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                          {suggestion}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(kind === "all" || kind === "people") && (
                <section aria-label={t("search.peopleTitle")}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Users className="size-4 text-primary-text" aria-hidden="true" /> {t("search.peopleTitle")}
                  </h3>
                  {results.data.people.length === 0
                    ? <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchNoResults")}</p>
                    : <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
                        {results.data.people.map((person) => (
                          <li key={person.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                            <UserAvatar name={person.name} image={person.image} size="sm" />
                            <span className="min-w-0">
                              <Link to="/users/$userId" params={{ userId: person.id }}
                                className="font-semibold underline-offset-4 hover:underline">
                                <Highlighted text={person.name} query={query} />
                              </Link>
                              {person.username && <span className="block truncate text-muted-foreground">@{person.username}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>}
                </section>
              )}
              {(kind === "all" || kind === "communities") && (
                <section aria-label={t("beta5.searchCommunities")}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Users className="size-4 text-primary-text" aria-hidden="true" /> {t("beta5.searchCommunities")}
                  </h3>
                  {results.data.communities.length === 0
                    ? <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchNoResults")}</p>
                    : <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
                        {results.data.communities.map((space) => (
                          <li key={space.id} className="px-3 py-2 text-sm">
                            <span className="font-semibold"><Highlighted text={space.name} query={query} /></span>
                            {space.description && <span className="block text-muted-foreground"><Highlighted text={space.description} query={query} /></span>}
                          </li>
                        ))}
                      </ul>}
                </section>
              )}
              {(kind === "all" || kind === "channels") && (
                <section aria-label={t("beta5.searchChannels")}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Radio className="size-4 text-primary-text" aria-hidden="true" /> {t("beta5.searchChannels")}
                  </h3>
                  {results.data.channels.length === 0
                    ? <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchNoResults")}</p>
                    : <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
                        {results.data.channels.map((channel) => (
                          <li key={channel.id} className="px-3 py-2 text-sm">
                            <Link to="/messages/$conversationId" params={{ conversationId: channel.id }}
                              className="font-semibold underline-offset-4 hover:underline">
                              <Highlighted text={channel.name ?? channel.id} query={query} />
                            </Link>
                            {channel.description && <span className="block text-muted-foreground"><Highlighted text={channel.description} query={query} /></span>}
                          </li>
                        ))}
                      </ul>}
                </section>
              )}
              {(kind === "all" || kind === "events") && (
                <section aria-label={t("beta5.searchEvents")}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <CalendarDays className="size-4 text-primary-text" aria-hidden="true" /> {t("beta5.searchEvents")}
                  </h3>
                  {results.data.events.length === 0
                    ? <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchNoResults")}</p>
                    : <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
                        {results.data.events.map((event) => (
                          <li key={event.id} className="px-3 py-2 text-sm">
                            <span className="font-semibold"><Highlighted text={event.title} query={query} /></span>
                            <span className="block text-muted-foreground">
                              {formatDateTime(event.startsAt, language)}
                              {event.location ? ` · ${event.location}` : ""}
                            </span>
                            {event.description && <span className="block text-muted-foreground"><Highlighted text={event.description} query={query} /></span>}
                          </li>
                        ))}
                      </ul>}
                </section>
              )}
              {(kind === "all" || kind === "media") && (
                <section aria-label={t("beta5.searchMedia")}>
                  <h3 className="text-sm font-semibold">{t("beta5.searchMedia")}</h3>
                  {results.data.media.length === 0
                    ? <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchNoResults")}</p>
                    : <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {results.data.media.map((item) => (
                          <li key={item.id}>
                            <Link to="/posts/$postId" params={{ postId: item.id }}
                              className="block focus-visible:outline-2 focus-visible:outline-ring">
                              <img src={item.imageUrl} alt={item.imageAlt ?? ""}
                                loading="lazy" className="aspect-square w-full rounded-2xl object-cover" />
                              <span className="mt-1 block truncate text-xs text-muted-foreground">
                                <Highlighted text={item.content} query={query} />
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>}
                </section>
              )}
              {(kind === "all" || kind === "posts") && (
                <section aria-label={t("profile.tabsPosts")}>
                  {results.data.posts.length === 0
                    ? <EmptyBox>{t("beta5.searchNoResults")}</EmptyBox>
                    : <ul className="divide-y divide-border rounded-2xl border border-border">
                        {results.data.posts.map((post) => (
                          <li key={post.id} className="flex gap-3 px-3 py-2">
                            <UserAvatar name={post.author.name} image={post.author.image} size="sm" />
                            <div className="min-w-0 text-sm">
                              <Link to="/posts/$postId" params={{ postId: post.id }}
                                className="font-semibold underline-offset-4 hover:underline">
                                {post.author.name}
                              </Link>{" "}
                              <span className="text-muted-foreground">{formatRelativeTime(post.createdAt, language)}</span>
                              <p className="break-words"><Highlighted text={post.content} query={query} /></p>
                            </div>
                          </li>
                        ))}
                      </ul>}
                </section>
              )}
              {results.data.hashtags.length > 0 && (
                <section aria-label={t("common.hashtags")}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Hash className="size-4 text-primary-text" aria-hidden="true" /> {t("common.hashtags")}
                  </h3>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {results.data.hashtags.map(({ tag, count }) => (
                      <li key={tag}>
                        <button type="button" onClick={() => onRunSearch(`#${tag}`)}
                          className="min-h-11 cursor-pointer rounded-xl border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                          #{tag} <span className="text-muted-foreground">{count}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
