import { useI18n } from "@/lib/i18n";

export default function HomeEmptyState({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={`border-y border-border ${compact ? "py-7" : "mt-8 py-8 sm:py-10"}`}>
      <h2 className="text-base font-semibold">{t("feed.emptyTitle")}</h2>
      <p className="mt-2 max-w-prose text-sm leading-6 text-muted-foreground">
        {t("feed.emptyBody")}
      </p>
    </div>
  );
}
