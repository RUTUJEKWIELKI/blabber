import { Skeleton } from "@blabber/ui/components/skeleton";

import { useI18n } from "@/lib/i18n";

/**
 * Default route pending component (A08). This is a generic page
 * load, not a session check, so it shows a content skeleton with a
 * plain loading label instead of "Checking your session".
 */
export default function Loader() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("common.loading")} aria-busy="true" className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      <div aria-hidden="true">
        <Skeleton className="h-7 w-48 max-w-full" />
        <Skeleton className="mt-2 h-4 w-72 max-w-full" />
        <div className="mt-6 space-y-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="rounded-2xl border border-border bg-card p-4">
              <Skeleton className="h-4 w-40 max-w-full" />
              <Skeleton className="mt-2 h-4 w-full" />
              <Skeleton className="mt-2 h-4 w-3/4" />
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}
