import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { inputCls, labelCls, useInvalidate } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import {
  isQuietActive,
  quietPrefsFromServer,
  quietSubOptionsDisabled,
  setQuietPrefs,
  useQuietUsedMinutes,
  type QuietPrefs,
} from "./quiet";

function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0">
      <span className={disabled ? "text-sm font-medium text-muted-foreground" : "text-sm font-medium"}>{label}</span>
      <Button
        type="button"
        size="sm"
        variant={checked ? "default" : "outline"}
        className="min-h-11 rounded-full font-semibold"
        aria-pressed={checked}
        disabled={disabled}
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
  disabled = false,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  disabled?: boolean;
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
            disabled={disabled}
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

  // Hydrate once from the server copy. Until then no toggles are
  // rendered at all: showing defaults (master Off, sub-options On)
  // while loading was exactly the contradictory state from the audit.
  useEffect(() => {
    if (prefsQuery.data && draft === null) {
      const prefs = quietPrefsFromServer(prefsQuery.data);
      setDraft(prefs);
      setQuietPrefs(prefs);
    }
  }, [prefsQuery.data, draft]);

  const save = useMutation(trpc.unique.setPrefs.mutationOptions({}));

  const quiet = draft;
  const updateQuiet = (patch: Partial<QuietPrefs>) => {
    if (!quiet || save.isPending) return;
    const previous = quiet;
    const next = { ...quiet, ...patch };
    setDraft(next);
    setQuietPrefs(next);
    save.mutate(patch, {
      onSuccess: async () => {
        toast.success(t("unique.quietSaved"));
        await invalidate();
      },
      onError: (error) => {
        // A failed save must not look saved: roll the draft and the
        // local mirror back to the last server-confirmed values.
        setDraft(previous);
        setQuietPrefs(previous);
        toast.error(tError(error));
      },
    });
  };
  const saveOther = (patch: Parameters<typeof save.mutate>[0]) => {
    if (save.isPending) return;
    save.mutate(patch, {
      onSuccess: async () => {
        toast.success(t("unique.quietSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    });
  };
  const prefs = prefsQuery.data;

  if (!quiet || !prefs) {
    return (
      <section aria-label={t("unique.quietTitle")}>
        <h3 className="text-base font-semibold">{t("unique.quietTitle")}</h3>
        {prefsQuery.isError ? (
          <div role="alert" className="mt-2">
            <p className="text-sm leading-6 text-muted-foreground">
              {t("unique.quietLoadFailed")}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-3 min-h-11 rounded-full font-semibold"
              disabled={prefsQuery.isFetching}
              onClick={() => void prefsQuery.refetch()}
            >
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : (
          <p role="status" className="mt-2 text-sm text-muted-foreground">
            {t("common.loading")}
          </p>
        )}
      </section>
    );
  }
  const subDisabled = quietSubOptionsDisabled(quiet) || save.isPending;

  return (
    <div className="space-y-8">
      <section aria-label={t("unique.quietTitle")}>
        <h3 className="text-base font-semibold">{t("unique.quietTitle")}</h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.quietBody")}</p>
        {isQuietActive(quiet) && (
          <p className="mt-2 text-sm font-medium text-primary-text">{t("unique.quietActiveNote")}</p>
        )}
        <div className="mt-2">
          <Toggle label={t("unique.quietEnable")} checked={quiet.quietEnabled} disabled={save.isPending} onChange={(v) => updateQuiet({ quietEnabled: v })} />
          <Toggle label={t("unique.quietHideStats")} checked={quiet.quietHideStats} disabled={subDisabled} onChange={(v) => updateQuiet({ quietHideStats: v })} />
          <Toggle label={t("unique.quietNoRecommendations")} checked={quiet.quietNoRecommendations} disabled={subDisabled} onChange={(v) => updateQuiet({ quietNoRecommendations: v })} />
          <Toggle label={t("unique.quietChronological")} checked={quiet.quietChronological} disabled={subDisabled} onChange={(v) => updateQuiet({ quietChronological: v })} />
          <Toggle label={t("unique.quietNoInfinite")} checked={quiet.quietNoInfiniteScroll} disabled={subDisabled} onChange={(v) => updateQuiet({ quietNoInfiniteScroll: v })} />
          {quietSubOptionsDisabled(quiet) && (
            <p className="py-3 text-sm leading-6 text-muted-foreground">
              {t("unique.quietInactiveNote")}
            </p>
          )}
        </div>

        <h4 className="mt-5 text-sm font-semibold">{t("unique.quietSchedule")}</h4>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.quietScheduleBody")}</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className={labelCls}>
            {t("unique.quietFrom")}
            <input
              type="time"
              value={toTimeValue(quiet.quietStartMin)}
              disabled={save.isPending}
              onChange={(e) => updateQuiet({ quietStartMin: fromTimeValue(e.target.value) })}
              className={`${inputCls} w-36`}
            />
          </label>
          <label className={labelCls}>
            {t("unique.quietTo")}
            <input
              type="time"
              value={toTimeValue(quiet.quietEndMin)}
              disabled={save.isPending}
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
              disabled={save.isPending}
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
              disabled={save.isPending}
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
            value={prefs.askWho as "everyone" | "following" | "friends" | "nobody"}
            options={[
              { value: "everyone", label: t("unique.askWhoEveryone") },
              { value: "following", label: t("unique.askWhoFollowing") },
              { value: "friends", label: t("unique.askWhoFriends") },
              { value: "nobody", label: t("unique.askWhoNobody") },
            ]}
            disabled={save.isPending}
            onChange={(askWho) => saveOther({ askWho })}
          />
          <Toggle
            label={t("unique.askAllowAnonymous")}
            checked={prefs.askAllowAnonymous}
            disabled={save.isPending}
            onChange={(askAllowAnonymous) => saveOther({ askAllowAnonymous })}
          />
        </div>
      </section>

      <section aria-label={t("unique.cg2Visibility")}>
        <h3 className="text-base font-semibold">{t("unique.cg2Visibility")}</h3>
        <div className="mt-2">
          <Choice
            label={t("unique.cg2Visibility")}
            value={prefs.interestsVisibility as "everyone" | "followers" | "nobody"}
            options={[
              { value: "everyone", label: t("unique.cg2VisibilityEveryone") },
              { value: "followers", label: t("unique.cg2VisibilityFollowers") },
              { value: "nobody", label: t("unique.cg2VisibilityNobody") },
            ]}
            disabled={save.isPending}
            onChange={(interestsVisibility) => saveOther({ interestsVisibility })}
          />
          <Toggle
            label={t("unique.cg2HideFromMatches")}
            checked={prefs.hideFromMatches}
            disabled={save.isPending}
            onChange={(hideFromMatches) => saveOther({ hideFromMatches })}
          />
        </div>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.cg2HideBody")}</p>
      </section>
    </div>
  );
}
