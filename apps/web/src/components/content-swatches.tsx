import { cn } from "@blabber/ui/lib/utils";
import { Check, Minus } from "lucide-react";

import { useI18n, type MessageKey } from "@/lib/i18n";

// "green" is a legacy API id. The swatch follows the current theme's primary,
// which may not be green. The story pen, in contrast, uses fixed pigments.
const swatchKeys = {
  "": "wallpaper.default",
  green: "contentUi.themeColor",
  paper: "contentUi.paper",
  dots: "contentUi.dots",
  clay: "settings.accentClay",
  ink: "settings.accentInk",
  plum: "contentUi.plum",
  ochre: "contentUi.ochre",
  slate: "contentUi.slate",
} as const satisfies Record<string, MessageKey>;

type SwatchId = keyof typeof swatchKeys;

/** Keep stable API ids separate from visible, keyboard and screen-reader labels. */
export function ContentSwatches<T extends SwatchId>({
  label, options, value, onChange, swatches, noneLabel = "wallpaper.default",
}: {
  label: string;
  options: readonly T[];
  value: string;
  onChange: (choice: T) => void;
  swatches: Record<string, string>;
  noneLabel?: MessageKey;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="min-w-0">
      <legend className="text-sm font-medium">{label}</legend>
      <section className="@container mt-2">
        <ul className="grid grid-cols-2 gap-2 @xs:grid-cols-3 @xl:grid-cols-6">
          {options.map((id) => {
            const selected = id === value;
            const name = t(id === "" ? noneLabel : swatchKeys[id]);
            return (
              <li key={id} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  title={name}
                  onClick={() => onChange(id)}
                  className={cn(
                    "flex h-full w-full cursor-pointer flex-col items-center gap-1.5 rounded-xl border p-1.5 text-xs leading-tight wrap-anywhere transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                    selected
                      ? "border-primary bg-primary/10 font-semibold text-primary-text"
                      : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <i aria-hidden="true" className={cn("grid h-8 w-full place-items-center rounded-lg border border-border", swatches[id])}>
                    {selected ? <Check className="size-5 rounded-full bg-card p-0.5 text-foreground" /> : !id && <Minus className="size-4" />}
                  </i>
                  {name}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </fieldset>
  );
}
