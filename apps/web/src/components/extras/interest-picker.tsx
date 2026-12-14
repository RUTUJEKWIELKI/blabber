import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { chipCls, useInterestName, useInvalidate } from "./shared";

const MAX_INTERESTS = 12;

/** Interest chips backed by interestCatalog/myInterests/setInterests. */
export function InterestPicker() {
  const { t, tError } = useI18n();
  const interestName = useInterestName();
  const invalidate = useInvalidate();
  const catalog = useQuery(trpc.extras.interestCatalog.queryOptions());
  const mine = useQuery(trpc.extras.myInterests.queryOptions());
  const [selected, setSelected] = useState<string[] | null>(null);

  useEffect(() => {
    if (mine.data && selected === null) setSelected(mine.data.slugs);
  }, [mine.data, selected]);

  const save = useMutation(
    trpc.extras.setInterests.mutationOptions({
      onSuccess: async (result) => {
        setSelected(result.slugs);
        toast.success(t("extras.interestsSaved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const slugs = catalog.data?.items ?? [];
  const current = selected ?? [];
  const dirty =
    selected !== null &&
    (current.length !== (mine.data?.slugs.length ?? 0) ||
      current.some((slug) => !(mine.data?.slugs ?? []).includes(slug)));

  function toggle(slug: string) {
    setSelected((previous) => {
      const list = previous ?? [];
      if (list.includes(slug)) return list.filter((item) => item !== slug);
      if (list.length >= MAX_INTERESTS) return list;
      return [...list, slug];
    });
  }

  return (
    <div>
      <p className="text-sm text-muted-foreground">{t("extras.interestsMax", { count: MAX_INTERESTS })}</p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("extras.interestsTitle")}>
        {slugs.map((slug) => {
          const active = current.includes(slug);
          return (
            <button
              key={slug}
              type="button"
              aria-pressed={active}
              disabled={!active && current.length >= MAX_INTERESTS}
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
    </div>
  );
}
