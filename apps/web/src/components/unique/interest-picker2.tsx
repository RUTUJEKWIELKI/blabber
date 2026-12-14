import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { chipCls, inputCls, labelCls, useInterestName, useInvalidate } from "@/components/extras/shared";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

/**
 * Common Ground 2.0 interest picker: base + extended catalog
 * (unique.setMyInterests2) plus user-created custom interests.
 */
export function InterestPicker2() {
  const { t, tError } = useI18n();
  const interestName = useInterestName();
  const invalidate = useInvalidate();
  const catalog = useQuery(trpc.unique.interestCatalog2.queryOptions());
  const mine = useQuery(trpc.unique.myInterests2.queryOptions());
  const [selected, setSelected] = useState<string[] | null>(null);
  const [customLabel, setCustomLabel] = useState("");

  useEffect(() => {
    if (mine.data && selected === null) setSelected(mine.data.slugs);
  }, [mine.data, selected]);

  const save = useMutation(
    trpc.unique.setMyInterests2.mutationOptions({
      onSuccess: async (result) => {
        setSelected(result.slugs);
        toast.success(t("extras.interestsSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const addCustom = useMutation(
    trpc.unique.addCustomInterest.mutationOptions({
      onSuccess: async () => {
        setCustomLabel("");
        toast.success(t("unique.cg2CustomAdded"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const removeCustom = useMutation(
    trpc.unique.removeCustomInterest.mutationOptions({
      onSuccess: () => void invalidate(),
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const max = catalog.data?.max ?? 16;
  const slugs = catalog.data?.all ?? [];
  const current = selected ?? [];
  const dirty =
    selected !== null &&
    (current.length !== (mine.data?.slugs.length ?? 0) ||
      current.some((slug) => !(mine.data?.slugs ?? []).includes(slug)));

  function toggle(slug: string) {
    setSelected((previous) => {
      const list = previous ?? [];
      if (list.includes(slug)) return list.filter((item) => item !== slug);
      if (list.length >= max) return list;
      return [...list, slug];
    });
  }

  return (
    <div>
      <p className="text-sm text-muted-foreground">{t("extras.interestsMax", { count: max })}</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("extras.interestsTitle")}>
        {slugs.map((slug) => {
          const active = current.includes(slug);
          return (
            <button
              key={slug}
              type="button"
              aria-pressed={active}
              disabled={!active && current.length >= max}
              onClick={() => toggle(slug)}
              className={`${chipCls} ${active ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground hover:text-foreground"} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {interestName(slug)}
            </button>
          );
        })}
      </div>
      <Button
        type="button"
        className="mt-4 min-h-11 rounded-full font-semibold"
        disabled={!dirty || save.isPending}
        onClick={() => save.mutate({ slugs: current })}
      >
        {save.isPending ? t("common.saving") : t("extras.interestsSave")}
      </Button>

      <div className="mt-6 border-t border-border pt-4">
        <h3 className="text-sm font-semibold">{t("unique.cg2CustomTitle")}</h3>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("unique.cg2CustomBody")}</p>
        {(mine.data?.custom.length ?? 0) > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {mine.data!.custom.map((custom) => (
              <li key={custom.id}>
                <button
                  type="button"
                  aria-pressed="true"
                  onClick={() => removeCustom.mutate({ id: custom.id })}
                  className={`${chipCls} border-primary bg-primary/10 font-semibold text-primary-text`}
                >
                  {custom.label} <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (customLabel.trim()) addCustom.mutate({ label: customLabel.trim() });
          }}
        >
          <label className={`${labelCls} min-w-48 flex-1`}>
            {t("unique.cg2CustomTitle")}
            <input
              value={customLabel}
              maxLength={48}
              onChange={(e) => setCustomLabel(e.target.value)}
              placeholder={t("unique.cg2CustomPlaceholder")}
              className={inputCls}
            />
          </label>
          <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={addCustom.isPending || !customLabel.trim()}>
            {t("unique.cg2CustomAdd")}
          </Button>
        </form>
      </div>
    </div>
  );
}
