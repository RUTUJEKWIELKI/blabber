import { FEED_LANGUAGES } from "@blabber/api/lib/feed-languages";
import type { FeedPreferences } from "@blabber/api/lib/feed-preferences";
import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { LANGUAGE_NAMES, useI18n } from "@/lib/i18n";
import { liveFeedPreferences } from "@/lib/feed-preview";
import { discoveryCopy } from "@/lib/i18n/feed-discovery";
import { cachedViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";
import { labelCls, useInterestName } from "./extras/shared";

type Choice = "more" | "less";

// Key by viewer at the call site. No browser storage, anonymous profile
// defaults, exposure logging or public interest mutations.
export function FeedPreferencePanel({ viewerId }: { viewerId: string }) {
  const { t, language } = useI18n();
  const live = liveFeedPreferences();
  const topicName = useInterestName();
  const client = useQueryClient();
  const [draft, setDraft] = useState<FeedPreferences | null>(null);
  const [topic, setTopic] = useState("");
  const query = trpc.feedPreferences.read.queryOptions({ viewerId });
  const result = useQuery({ ...query, gcTime: 0, staleTime: 0, refetchOnWindowFocus: false });
  const save = useMutation(trpc.feedPreferences.save.mutationOptions({
    retry: false,
    gcTime: 0,
    onSuccess: (preferences) => {
      const current = cachedViewer(client);
      if (current !== undefined && current !== viewerId) return;
      client.setQueryData(query.queryKey, (old) => old && { ...old, preferences });
      if (live) void client.invalidateQueries({ queryKey: trpc.post.list.pathKey() });
      setDraft(null);
    },
  }));
  if (!result.data) return result.isPending
    ? <p role="status">{t("common.loading")}</p>
    : <Button type="button" onClick={() => void result.refetch()}>{t("common.tryAgain")}</Button>;

  const current = draft ?? result.data.preferences;
  const conflict = save.error?.data?.code === "CONFLICT" || current.revision !== result.data.preferences.revision;
  const update = (patch: Partial<FeedPreferences>) => {
    save.reset();
    setDraft({ ...current, ...patch });
  };
  const change = (slug: string, choice?: Choice) => {
    const more = current.more.filter(item => item !== slug);
    const less = current.less.filter(item => item !== slug);
    if (choice === "more") more.push(slug);
    if (choice === "less") less.push(slug);
    update({ more, less });
  };
  const reload = async () => {
    const fresh = await result.refetch();
    if (fresh.isSuccess) {
      save.reset();
      setDraft(null);
    }
  };

  return (
    <form id="feed-preferences" className="scroll-mt-20 space-y-4" onSubmit={(event) => {
      event.preventDefault();
      if (draft && !save.isPending && !conflict) save.mutate({ viewerId, preferences: draft });
    }}>
      <h3 className="text-sm font-semibold">{live ? t("home.forYou") : t("feedPrefs.title")}</h3>
      <p className="text-sm leading-6 text-muted-foreground">{live ? discoveryCopy[language][2] : t("feedPrefs.body")}</p>
      <fieldset className="space-y-3" disabled={save.isPending || conflict || result.isFetching}>
        <legend className={labelCls}>{t("feedPrefs.languages")}</legend>
        <div className="grid gap-x-3 sm:grid-cols-2 lg:grid-cols-3">
          {FEED_LANGUAGES.map(language => (
            <label key={language} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" className="size-5 shrink-0 accent-primary"
                checked={current.languages.includes(language)}
                onChange={event => update({
                  languages: event.target.checked
                    ? [...current.languages, language]
                    : current.languages.filter(item => item !== language),
                })} />
              <span lang={language}>{LANGUAGE_NAMES[language]}</span>
            </label>
          ))}
        </div>
        <label className={labelCls}>{t("feedPrefs.topic")}
          <Select aria-label={t("feedPrefs.topic")} value={topic} onValueChange={setTopic}
            disabled={save.isPending || conflict || result.isFetching}
            options={[{ value: "", label: t("feedPrefs.pick") }, ...result.data.topics.map(slug => ({ value: slug, label: topicName(slug) }))]} />
        </label>
        <div className="flex flex-wrap gap-2">
          {(["more", "less"] as const).map(choice => (
            <Button key={choice} type="button" variant="outline" className="min-h-11"
              disabled={!topic} aria-pressed={current[choice].includes(topic)}
              onClick={() => change(topic, current[choice].includes(topic) ? undefined : choice)}>
              {choice === "more" ? t("feedPrefs.more") : t("feedPrefs.less")}
            </Button>
          ))}
        </div>
        <ul className="text-sm" aria-live="polite">
          {(["more", "less"] as const).flatMap(choice => current[choice].map(slug => (
            <li key={slug} className="flex flex-wrap items-center justify-between gap-2">
              <span>{topicName(slug)} · {choice === "more" ? t("feedPrefs.more") : t("feedPrefs.less")}</span>
              <Button type="button" className="min-h-11" variant="ghost" onClick={() => change(slug)}
                aria-label={t("feedPrefs.undo", { topic: topicName(slug) })}>{t("common.clear")}</Button>
            </li>
          )))}
        </ul>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" className="min-h-11" disabled={!draft}>{save.isPending ? t("common.saving") : t("common.save")}</Button>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => {
            update({ languages: [], more: [], less: [] });
            setTopic("");
          }}>{t("feedPrefs.reset")}</Button>
          {draft && <Button type="button" variant="ghost" className="min-h-11" onClick={() => { save.reset(); setDraft(null); }}>{t("common.cancel")}</Button>}
        </div>
      </fieldset>
      {conflict ? <div role="alert">
        <p>{t("feedPrefs.conflict")}</p>
        <Button type="button" variant="outline" disabled={result.isFetching} onClick={() => void reload()}>{t("feedPrefs.reload")}</Button>
      </div> : save.isError ? <p role="alert">{t("feedPrefs.failed")}</p>
        : save.isSuccess && !draft && <p role="status">{t("chat.settingsSaved")}</p>}
    </form>
  );
}
