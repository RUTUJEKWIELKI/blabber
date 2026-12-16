import { Select } from "@blabber/ui/components/select";

import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, useI18n } from "@/lib/i18n";
import { isSupportedLanguage, setLanguage } from "@/lib/preferences";

const languages = SUPPORTED_LANGUAGES.map(value => ({
  value,
  label: <bdi lang={value}>{LANGUAGE_NAMES[value]}</bdi>,
}));

export function PreferenceLanguageSelect({ id }: { id: string }) {
  const { language, t } = useI18n();
  return (
    <Select
      id={id}
      value={language}
      aria-label={t("settings.language")}
      options={languages}
      onValueChange={value => { if (isSupportedLanguage(value)) setLanguage(value); }}
    />
  );
}
