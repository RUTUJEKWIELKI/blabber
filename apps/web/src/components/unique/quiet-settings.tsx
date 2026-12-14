import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, useInvalidate } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  DEFAULT_QUIET_PREFS,
  isQuietActive,
  setQuietPrefs,
  useQuietUsedMinutes,
  type QuietPrefs,
} from "./quiet";

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className="text-sm font-medium">{label}</span>
      <Button
        type="button"
        size="sm"
        variant={checked ? "default" : "outline"}
        className="min-h-11 rounded-full font-semibold"
        aria-pressed={checked}
        onClick={() => onChange(!checked)}
      >
        {checked ? t("common.on") : t("common.off")}
      </Button>
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className="text-sm font-medium">{label}</span>
      <span className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map((option) => (
          <Button
            key={option.value}
            type="button"
            size="sm"
            variant={value === option.value ? "default" : "outline"}
            className="min-h-11 rounded-full font-semibold"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </span>
    </div>
  );
}

const toTimeValue = (min: number | null) =>
  min === null
    ? ""
    : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

const fromTimeValue = (value: string): number | null => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
};

const LIMIT_OPTIONS = [null, 15, 30, 60, 120] as const;

/**
 * Quiet Mode + Ask Me + interests-visibility settings. Writes go to
 * unique.setPrefs (server) and, for quiet fields, the localStorage
 * mirror read by post-card/post-feed/home/explore.
 */
export function QuietSettingsSection() {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const prefsQuery = useQuery(trpc.unique.prefs.queryOptions());
  const usedMinutes = useQuietUsedMinutes();
  const [draft, setDraft] = useState<QuietPrefs | null>(null);

  useEffect(() => {
    if (prefsQuery.data && draft === null) {
      const prefs: QuietPrefs = {
        quietEnabled: prefsQuery.data.quietEnabled,
        quietHideStats: prefsQuery.data.quietHideStats,
        quietNoRecommendations: prefsQuery.data.quietNoRecommendations,
        quietChronological: prefsQuery.data.quietChronological,
        quietNoInfiniteScroll: prefsQuery.data.quietNoInfiniteScroll,
        quietStartMin: prefsQuery.data.quietStartMin,
        quietEndMin: prefsQuery.data.quietEndMin,
        quietDailyLimitMin: prefsQuery.data.quietDailyLimitMin,
      };
      setDraft(prefs);
      setQuietPrefs(prefs);
    }
  }, [prefsQuery.data, draft]);

  const save = useMutation(
    trpc.unique.setPrefs.mutationOptions({
      onSuccess: async () => {
        toast.success(t("unique.quietSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const quiet = draft ?? DEFAULT_QUIET_PREFS;
  const loaded = draft !== null;
  const updateQuiet = (patch: Partial<QuietPrefs>) => {
    if (!loaded) return;
    const next = { ...quiet, ...patch };
    setDraft(next);
    setQuietPrefs(next);
    save.mutate(patch);
  };
  const prefs = prefsQuery.data;

  return (
    <div className="space-y-8">
      <section aria-label={t("unique.quietTitle")}>
        <h3 className="text-base font-semibold">{t("unique.quietTitle")}</h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.quietBody")}</p>
        {isQuietActive(quiet) && (
          <p className="mt-2 text-sm font-medium text-primary">{t("unique.quietActiveNote")}</p>
        )}
        <div className="mt-2">
          <Toggle label={t("unique.quietEnable")} checked={quiet.quietEnabled} onChange={(v) => updateQuiet({ quietEnabled: v })} />
          <Toggle label={t("unique.quietHideStats")} checked={quiet.quietHideStats} onChange={(v) => updateQuiet({ quietHideStats: v })} />
          <Toggle label={t("unique.quietNoRecommendations")} checked={quiet.quietNoRecommendations} onChange={(v) => updateQuiet({ quietNoRecommendations: v })} />
          <Toggle label={t("unique.quietChronological")} checked={quiet.quietChronological} onChange={(v) => updateQuiet({ quietChronological: v })} />
          <Toggle label={t("unique.quietNoInfinite")} checked={quiet.quietNoInfiniteScroll} onChange={(v) => updateQuiet({ quietNoInfiniteScroll: v })} />
        </div>

        <h4 className="mt-5 text-sm font-semibold">{t("unique.quietSchedule")}</h4>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.quietScheduleBody")}</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className={labelCls}>
            {t("unique.quietFrom")}
            <input
              type="time"
              value={toTimeValue(quiet.quietStartMin)}
              onChange={(e) => updateQuiet({ quietStartMin: fromTimeValue(e.target.value) })}
              className={`${inputCls} w-36`}
            />
          </label>
          <label className={labelCls}>
            {t("unique.quietTo")}
            <input
              type="time"
              value={toTimeValue(quiet.quietEndMin)}
              onChange={(e) => updateQuiet({ quietEndMin: fromTimeValue(e.target.value) })}
              className={`${inputCls} w-36`}
            />
          </label>
          {(quiet.quietStartMin !== null || quiet.quietEndMin !== null) && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              onClick={() => updateQuiet({ quietStartMin: null, quietEndMin: null })}
            >
              {t("unique.quietScheduleOff")}
            </Button>
          )}
        </div>

        <h4 className="mt-5 text-sm font-semibold">{t("unique.quietLimit")}</h4>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.quietLimitBody")}</p>
        <div className="mt-3 flex flex-wrap gap-1" role="group" aria-label={t("unique.quietLimit")}>
          {LIMIT_OPTIONS.map((limit) => (
            <Button
              key={String(limit)}
              type="button"
              size="sm"
              variant={quiet.quietDailyLimitMin === limit ? "default" : "outline"}
              className="min-h-11 rounded-full font-semibold"
              aria-pressed={quiet.quietDailyLimitMin === limit}
              onClick={() => updateQuiet({ quietDailyLimitMin: limit })}
            >
              {limit === null ? t("unique.quietLimitNone") : t("unique.quietLimitMinutes", { count: limit })}
            </Button>
          ))}
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          {t("unique.quietUsedToday", { count: usedMinutes })}
        </p>
        {quiet.quietDailyLimitMin !== null && usedMinutes >= quiet.quietDailyLimitMin && (
          <p className="mt-2 rounded-xl border border-border bg-accent px-3 py-2 text-sm font-medium" role="status">
            {t("unique.quietLimitReached")}
          </p>
        )}
      </section>

      <section aria-label={t("unique.askSettingsTitle")}>
        <h3 className="text-base font-semibold">{t("unique.askSettingsTitle")}</h3>
        <div className="mt-2">
          <Choice
            label={t("unique.askWho")}
            value={(prefs?.askWho ?? "everyone") as "everyone" | "following" | "friends" | "nobody"}
            options={[
              { value: "everyone", label: t("unique.askWhoEveryone") },
              { value: "following", label: t("unique.askWhoFollowing") },
              { value: "friends", label: t("unique.askWhoFriends") },
              { value: "nobody", label: t("unique.askWhoNobody") },
            ]}
            onChange={(askWho) => { if (prefs) save.mutate({ askWho }); }}
          />
          <Toggle
            label={t("unique.askAllowAnonymous")}
            checked={prefs?.askAllowAnonymous ?? true}
            onChange={(askAllowAnonymous) => { if (prefs) save.mutate({ askAllowAnonymous }); }}
          />
        </div>
      </section>

      <section aria-label={t("unique.cg2Visibility")}>
        <h3 className="text-base font-semibold">{t("unique.cg2Visibility")}</h3>
        <div className="mt-2">
          <Choice
            label={t("unique.cg2Visibility")}
            value={(prefs?.interestsVisibility ?? "everyone") as "everyone" | "followers" | "nobody"}
            options={[
              { value: "everyone", label: t("unique.cg2VisibilityEveryone") },
              { value: "followers", label: t("unique.cg2VisibilityFollowers") },
              { value: "nobody", label: t("unique.cg2VisibilityNobody") },
            ]}
            onChange={(interestsVisibility) => { if (prefs) save.mutate({ interestsVisibility }); }}
          />
          <Toggle
            label={t("unique.cg2HideFromMatches")}
            checked={prefs?.hideFromMatches ?? false}
            onChange={(hideFromMatches) => { if (prefs) save.mutate({ hideFromMatches }); }}
          />
        </div>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.cg2HideBody")}</p>
      </section>
    </div>
  );
}
