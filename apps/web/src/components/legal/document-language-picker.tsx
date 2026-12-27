import { Select } from "@blabber/ui/components/select";
import { Languages } from "lucide-react";
import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { isSupportedLanguage, LANGUAGE_NAMES, SUPPORTED_LANGUAGES, type LanguagePreference } from "@/lib/preferences";

interface Props {
  language: LanguagePreference;
  requested: LanguagePreference;
  locale: LanguagePreference;
  available?: readonly LanguagePreference[];
  onSelect: (next: LanguagePreference) => void;
}

/** Document-only choice: never changes site preferences, consent, or the effective policy. */
export function DocumentLanguagePicker({ language, requested, locale, available = SUPPORTED_LANGUAGES, onSelect }: Props) {
  const copy = legalUiCopy(language);
  return <div className="min-w-0 rounded-panel border border-border bg-card p-4 text-card-foreground sm:p-5">
    <label htmlFor="policy-language" className="mb-2 flex items-center gap-2 text-sm font-semibold"><Languages size={16} aria-hidden="true" />{copy.documentLanguage}</label>
    <Select id="policy-language" aria-label={copy.documentLanguage} value={locale}
      onValueChange={(value) => { if (isSupportedLanguage(value) && available.includes(value)) onSelect(value); }}
      className="min-h-11 w-full min-w-0" options={available.map(code => ({
        value: code, label: <bdi lang={code}>{LANGUAGE_NAMES[code]}</bdi>,
      }))} />
    {requested !== locale && <p role="status" className="mt-2 text-sm leading-5 text-muted-foreground">{copy.fallback}</p>}
  </div>;
}
