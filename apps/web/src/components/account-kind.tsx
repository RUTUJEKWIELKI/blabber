import { Building2, UserRound } from "lucide-react";
import { useI18n } from "@/lib/i18n";

export function AccountKind({ business, onChange, disabled }: {
  business: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">{t("kind.title")}</legend>
      <section className="grid grid-cols-2 gap-2">
        {[false, true].map(value => {
          const Icon = value ? Building2 : UserRound;
          return (
            <label key={String(value)} className="flex min-h-12 cursor-pointer flex-wrap items-center justify-center gap-2 rounded-control border border-border px-2 text-sm font-medium has-checked:border-primary has-checked:bg-accent has-checked:text-primary-text has-focus-visible:ring-2 has-focus-visible:ring-ring">
              <input type="radio" name="accountKind" className="sr-only" checked={business === value} onChange={() => onChange(value)} />
              <Icon className="size-4" aria-hidden="true" />
              {t(value ? "kind.business" : "kind.personal")}
            </label>
          );
        })}
      </section>
      {business && <p className="mt-2 text-sm text-muted-foreground">{t("kind.hint")}</p>}
    </fieldset>
  );
}
