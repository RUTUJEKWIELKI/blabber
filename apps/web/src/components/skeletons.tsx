import { Skeleton } from "@blabber/ui/components/skeleton";

import { useI18n } from "@/lib/i18n";

/**
 * Design v3 loading skeletons for the main lists. Each is a single
 * role="status" region with a localized label; the bars themselves are
 * decorative. Pulse animation is disabled by the global reduced-motion
 * rules in globals.css / index.css.
 */

function Rows({ count, avatar = true }: { count: number; avatar?: boolean }) {
  return (
    <div className="divide-y divide-border" aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="flex gap-3 px-4 py-4 sm:px-5">
          {avatar && <Skeleton className="size-11 shrink-0 rounded-avatar" />}
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-40 max-w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function FeedSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("design.loadingFeed")}>
      <Rows count={3} />
      <span className="sr-only">{t("design.loadingFeed")}</span>
    </div>
  );
}

export function MessagesSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("design.loadingMessages")}>
      <Rows count={4} />
      <span className="sr-only">{t("design.loadingMessages")}</span>
    </div>
  );
}

export function PeopleSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("shell.loadingPeople")} className="space-y-4" aria-hidden={undefined}>
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex items-center gap-3" aria-hidden="true">
          <Skeleton className="size-9 shrink-0 rounded-avatar" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-32 max-w-full" />
            <Skeleton className="h-3 w-20 max-w-full" />
          </div>
        </div>
      ))}
      <span className="sr-only">{t("shell.loadingPeople")}</span>
    </div>
  );
}

export function ProfileSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("design.loadingProfile")} className="py-6 sm:py-8">
      <div aria-hidden="true">
        <Skeleton className="h-28 w-full rounded-panel" />
        <div className="mt-4 flex items-start gap-4 px-1">
          <Skeleton className="size-16 shrink-0 rounded-avatar" />
          <div className="min-w-0 flex-1 space-y-2 pt-1">
            <Skeleton className="h-6 w-48 max-w-full" />
            <Skeleton className="h-4 w-32 max-w-full" />
            <Skeleton className="h-4 w-2/3 max-w-full" />
          </div>
        </div>
        <div className="mt-8">
          <Rows count={2} />
        </div>
      </div>
      <span className="sr-only">{t("design.loadingProfile")}</span>
    </div>
  );
}
