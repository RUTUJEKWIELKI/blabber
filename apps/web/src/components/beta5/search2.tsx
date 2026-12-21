import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookmarkPlus, CalendarDays, Hash, Radio, Trash2, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, LoadingLine, panelCls } from "@/components/extras/shared";
import { UserAvatar } from "@/components/user-avatar";
import { highlightSegments } from "@/lib/beta5";
import { formatDateTime } from "@/lib/format";
import { privateSearchOptions, type SearchKind } from "@/lib/search-query";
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

/**
 * Extra results under the main results: server history, saved searches
 * with alerts, suggestions, did-you-mean and communities/channels/
 * events/media results with highlighting. The tab + filter system
 * lives on the search page (A21) — this panel is controlled by it and
 * never repeats the people/posts sections the page already renders.
 */
export function Search2({ viewerId, query, onRunSearch, kind, from, to, mediaOnly }: {
  viewerId: string;
  query: string;
  onRunSearch: (value: string, mediaOnly?: boolean) => void;
  kind: SearchKind;
  from?: string;
  to?: string;
  mediaOnly: boolean;
}) {
  const { t, tError, language, formatNumber } = useI18n();
  const queryClient = useQueryClient();
  const scoped = privateSearchOptions(viewerId);
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: trpc.beta5.savedSearchList.queryKey() });
  const refreshHistory = () => void queryClient.invalidateQueries({ queryKey: trpc.beta5.searchHistoryList.queryKey() });
  const onError = (error: unknown) => toast.error(tError(error as never));
  const [saveName, setSaveName] = useState("");
  const [saveAlert, setSaveAlert] = useState(false);
  const hasQuery = query.trim().length > 0;

  const showResults = hasQuery && kind !== "posts" && kind !== "people";
  const record = useMutation(trpc.beta5.searchRecord.mutationOptions({ onSuccess: refreshHistory }));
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
      kind: kind === "hashtags" ? "all" : kind,
      mediaOnly,
      from,
      to,
    }),
    ...scoped,
    enabled: showResults,
  });
  const history = useQuery({ ...trpc.beta5.searchHistoryList.queryOptions(), ...scoped });
  const saved = useQuery({ ...trpc.beta5.savedSearchList.queryOptions(), ...scoped });
  const clearHistory = useMutation(trpc.beta5.searchHistoryClear.mutationOptions({ onSuccess: refreshHistory, onError }));
  const createSaved = useMutation(trpc.beta5.savedSearchCreate.mutationOptions({
    onSuccess: () => { toast.success(t("beta5.saved")); setSaveName(""); invalidate(); },
    onError,
  }));
  const updateSaved = useMutation(trpc.beta5.savedSearchUpdate.mutationOptions({ onSuccess: invalidate, onError }));
  const deleteSaved = useMutation(trpc.beta5.savedSearchDelete.mutationOptions({ onSuccess: invalidate, onError }));

  return (
    <section aria-label={t("beta5.searchAdvanced")} className={`mt-8 ${panelCls}`}>
      <h2 className="scroll-mt-24 text-[17px] leading-6 font-semibold">{t("beta5.searchAdvanced")}</h2>

      {history.isSuccess && history.data.length > 0 && (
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
              <li key={item.id} className="min-w-0 max-w-full">
                <button type="button" onClick={() => onRunSearch(item.query)}
                  title={item.query}
                  className="block min-h-11 max-w-full cursor-pointer truncate rounded-xl border border-border bg-card px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  {item.query}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4">
        <h3 className="text-sm font-semibold">{t("beta5.searchSaved")}</h3>
        {saved.isError ? (
          <p role="alert" className="mt-1 text-sm text-destructive">{t("contentUi.savedSearchError")}</p>
        ) : saved.isPending ? (
          <LoadingLine />
        ) : !saved.data?.length ? (
          <p className="mt-1 text-sm text-muted-foreground">{t("beta5.searchSavedEmpty")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-border rounded-2xl border border-border">
            {saved.data.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                <button type="button" onClick={() => onRunSearch(item.query, item.filters?.mediaOnly)}
                  className="min-h-11 min-w-0 basis-36 grow cursor-pointer text-start text-sm focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="block truncate font-semibold" title={item.name}>{item.name}</span>
                  <span className="block truncate text-muted-foreground" title={item.query}>{item.query}</span>
                </button>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" checked={item.alertEnabled} className="size-4 accent-primary"
                    onChange={(e) => updateSaved.mutate({ id: item.id, alertEnabled: e.target.checked })} />
                  {t("beta5.searchAlert")}
                </label>
                <Button type="button" size="sm" variant="ghost" className="min-h-11 rounded-full font-semibold"
                  aria-label={t("contentUi.deleteSearch", { name: item.name })}
                  onClick={() => deleteSaved.mutate({ id: item.id })}>
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {hasQuery && !from && !to && (
          <form className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              createSaved.mutate({
                name: saveName.trim() || query.slice(0, 80), query, mediaOnly, alertEnabled: saveAlert,
              });
            }}>
            <label className={`${labelCls} min-w-44 flex-1`}>{t("beta5.searchName")}
              <input maxLength={80} value={saveName} onChange={(e) => setSaveName(e.target.value)}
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

      {showResults && (
        <>

          {results.isPending || results.isFetching ? <LoadingLine /> : results.isError || !results.data ? (
            <p className="mt-4 text-sm text-destructive" role="alert">{t("contentUi.searchError")}</p>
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
                      <li key={suggestion} className="min-w-0 max-w-full">
                        <button type="button" onClick={() => onRunSearch(suggestion)}
                          className="min-h-11 cursor-pointer rounded-xl border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                          {suggestion}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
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
                              <Highlighted text={channel.name || t("contentUi.unnamedChannel")} query={query} />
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
                              <img src={item.imageUrl} alt={item.imageAlt || (item.content?.trim() ? "" : t("common.openPost"))}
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
              {(kind === "all" || kind === "hashtags") && results.data.hashtags.length > 0 && (
                <section aria-label={t("common.hashtags")}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Hash className="size-4 text-primary-text" aria-hidden="true" /> {t("common.hashtags")}
                  </h3>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {results.data.hashtags.map(({ tag, count }) => (
                      <li key={tag}>
                        <button type="button" onClick={() => onRunSearch(`#${tag}`)}
                          className="min-h-11 cursor-pointer rounded-xl border border-border px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                          #{tag} <span className="text-muted-foreground">{formatNumber(count)}</span>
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
