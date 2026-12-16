import { Check } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { ACCENT_PRESET_HEX, type AccentPreference } from "@/lib/preferences";

const presets = [
  ["blue", "settings.accentGreen"],
  ["clay", "settings.accentClay"],
  ["ink", "settings.accentInk"],
] as const;

/** Keep the same names, swatches and non-color selected state in setup and Settings. */
export function AccentPresets({ value, onChange, disabled, busy, describedBy }: {
  value: AccentPreference | "custom";
  onChange: (value: AccentPreference) => void;
  disabled?: boolean;
  busy?: boolean;
  describedBy?: string;
}) {
  const { t } = useI18n();
  return (
    <fieldset
      aria-label={t("settings.accent")}
      aria-describedby={describedBy}
      aria-busy={busy}
      disabled={disabled}
      className="grid min-w-0 grid-cols-3 gap-2"
    >
      {presets.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className="flex min-h-12 min-w-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-border p-2 text-xs font-medium wrap-anywhere hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:border-ring aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-primary-text @sm:flex-row @sm:gap-2 @sm:text-sm"
        >
          <svg aria-hidden="true" viewBox="0 0 36 24" className="h-6 w-9 shrink-0">
            <rect x="1" y="1" width="34" height="22" rx="8" fill={ACCENT_PRESET_HEX[id]} stroke="currentColor" strokeOpacity=".25" />
            {value === id && <Check x="10" y="4" size={16} className="text-white" strokeWidth={3} />}
          </svg>
          {t(label)}
        </button>
      ))}
    </fieldset>
  );
}
