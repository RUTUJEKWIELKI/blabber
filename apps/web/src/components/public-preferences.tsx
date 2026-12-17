import { HStack } from "@astryxdesign/core/Stack";
import { Button } from "@blabber/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@blabber/ui/components/dropdown-menu";
import { ChevronDown, Languages } from "lucide-react";

import { ModeToggle } from "@/components/mode-toggle";
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, useI18n } from "@/lib/i18n";
import { isSupportedLanguage, setLanguage } from "@/lib/preferences";

function LanguageMenu() {
  const { language, t } = useI18n();
  const label = t("settings.language");
  const current = LANGUAGE_NAMES[language];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label}: ${current}`}
        title={`${label}: ${current}`}
        render={<Button type="button" variant="ghost" size="sm" className="min-w-11 px-0 md:px-3" />}
      >
        <Languages aria-hidden="true" className="size-5" />
        <bdi className="hidden md:inline" lang={language}>{current}</bdi>
        <ChevronDown aria-hidden="true" className="hidden size-4 md:inline" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52 max-h-[min(var(--available-height),40dvh,16rem)] overscroll-contain">
        <DropdownMenuRadioGroup
          aria-label={label}
          value={language}
          onValueChange={(value: string) => {
            if (isSupportedLanguage(value)) setLanguage(value);
          }}
        >
          {SUPPORTED_LANGUAGES.map((code) => (
            <DropdownMenuRadioItem
              key={code}
              value={code}
              lang={code}
              dir="auto"
              className="cursor-pointer pointer-fine:min-h-9 pointer-fine:py-1 data-checked:bg-primary/10 data-checked:font-semibold data-checked:text-primary-text"
              closeOnClick
            >
              {LANGUAGE_NAMES[code]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PublicPreferences() {
  return (
    <HStack align="center" gap={0}>
      <LanguageMenu />
      <ModeToggle />
    </HStack>
  );
}
