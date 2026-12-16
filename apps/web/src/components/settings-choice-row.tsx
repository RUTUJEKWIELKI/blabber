import { Button } from "@blabber/ui/components/button";
import { useId } from "react";

/** Long privacy labels must not squeeze the last choice off the row. */
export function SettingsChoiceRow<T extends string>({
  label, value, options, onChange, disabled,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  const title = useId();
  const columns = options.length === 2 ? "grid-cols-2" :
    options.length === 4 ? "grid-cols-2 @lg:grid-cols-4" : "grid-cols-1 @xs:grid-cols-3";

  return (
    <section className="@container min-w-0 border-b border-border py-3 last:border-b-0">
      <fieldset
        aria-labelledby={title}
        disabled={disabled}
        className="grid min-w-0 items-center gap-2 @2xl:grid-cols-3"
      >
        <p id={title} className="text-sm font-medium wrap-anywhere">{label}</p>
        <section className={`grid min-w-0 gap-1 rounded-xl bg-muted p-1 @2xl:col-span-2 ${columns}`}>
          {options.map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant="ghost"
              className="min-w-0 rounded-lg px-2 py-2 font-medium text-muted-foreground hover:bg-card/70 aria-pressed:border-border aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-primary-text aria-pressed:shadow-sm"
              aria-pressed={value === option.value}
              disabled={disabled}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </section>
      </fieldset>
    </section>
  );
}
