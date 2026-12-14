import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import {
  TOUR_STEPS,
  readLocalTourState,
  writeLocalTourState,
  type LocalTourState,
} from "@/lib/beta7";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

const primaryCls =
  "inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const ghostCls =
  "inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * Guided tour after sign-in (Etap Beta 7). Skippable, resumable: progress
 * is stored per account (beta.setTourState) with a localStorage fallback
 * so dismissal sticks even before the migration/API is reachable.
 */
export function BetaTour() {
  const { t, formatNumber } = useI18n();
  const remote = useQuery(trpc.beta.tourState.queryOptions());
  const save = useMutation(trpc.beta.setTourState.mutationOptions());
  const [local, setLocal] = useState<LocalTourState | null | undefined>(undefined);
  const [step, setStep] = useState<number | null>(null);

  useEffect(() => {
    setLocal(readLocalTourState(window.localStorage));
  }, []);

  const dismissed = local?.dismissed || remote.data?.dismissed;
  const completed = local?.completed || remote.data?.completed;
  const startStep = Math.min(
    Math.max(local?.step ?? 0, remote.data?.step ?? 0),
    TOUR_STEPS.length - 1,
  );
  const current = step ?? startStep;

  if (remote.isPending || local === undefined || dismissed || completed) return null;

  const persist = (next: LocalTourState) => {
    writeLocalTourState(window.localStorage, next);
    setLocal(next);
    save.mutate({
      step: next.step,
      dismissed: next.dismissed,
      completed: next.completed,
    });
  };

  const entry = TOUR_STEPS[current]!;
  const isLast = current === TOUR_STEPS.length - 1;

  return (
    <aside
      aria-labelledby="beta7-tour-title"
      className="fixed right-4 bottom-[calc(9rem+env(safe-area-inset-bottom))] z-40 max-h-[calc(100dvh-11rem)] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-panel border border-border bg-card p-5 shadow-lg shadow-black/10 sm:bottom-24"
    >
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t("beta7.tourTitle")} ·{" "}
        {t("beta7.tourProgress", {
          current: formatNumber(current + 1),
          total: formatNumber(TOUR_STEPS.length),
        })}
      </p>
      <h2 id="beta7-tour-title" className="font-display mt-2 text-xl font-semibold tracking-tight">
        {t(entry.titleKey)}
      </h2>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{t(entry.bodyKey)}</p>
      <div className="mt-4 flex flex-wrap items-center gap-1">
        {current > 0 ? (
          <button type="button" className={ghostCls} onClick={() => setStep(current - 1)}>
            {t("beta7.tourBack")}
          </button>
        ) : null}
        <button
          type="button"
          className={primaryCls}
          onClick={() => {
            if (isLast) {
              persist({ step: current, dismissed: false, completed: true });
            } else {
              setStep(current + 1);
              persist({ step: current + 1, dismissed: false, completed: false });
            }
          }}
        >
          {t(isLast ? "beta7.tourDone" : "beta7.tourNext")}
        </button>
        <button
          type="button"
          className={ghostCls}
          onClick={() => persist({ step: current, dismissed: true, completed: false })}
        >
          {t("beta7.tourSkip")}
        </button>
      </div>
    </aside>
  );
}
