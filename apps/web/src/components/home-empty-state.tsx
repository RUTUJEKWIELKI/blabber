import { useI18n } from "@/lib/i18n";

export default function HomeEmptyState({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={`border-b border-border px-4 ${compact ? "py-7" : "py-8"}`}>
      <h2 className="font-display text-xl font-extrabold">{t("feed.emptyTitle")}</h2>
      <p className="mt-2 max-w-prose text-[15px] leading-5 text-muted-foreground">
        {t("feed.emptyBody")}
      </p>
    </div>
  );
}
