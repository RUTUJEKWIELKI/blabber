import { HStack } from "@astryxdesign/core/Stack";
import { Button } from "@blabber/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@blabber/ui/components/dropdown-menu";
import { ChevronDown, Languages, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { ModeToggle } from "@/components/mode-toggle";
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, useI18n } from "@/lib/i18n";
import { isSupportedLanguage, setLanguage } from "@/lib/preferences";

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
}

function LanguageMenu() {
  const { language, t } = useI18n();
  const label = t("settings.language");
  const current = LANGUAGE_NAMES[language];

  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const names = useMemo(() => new Intl.DisplayNames([language, "en"], { type: "language" }), [language]);
  const term = normalize(query);
  const matches = SUPPORTED_LANGUAGES.filter(code => !term ||
    [code, LANGUAGE_NAMES[code], names.of(code) ?? ""].some(name => normalize(name).includes(term)));

  return (
    <DropdownMenu
      highlightItemOnHover={false}
      onOpenChange={open => { if (!open) setQuery(""); }}
      onOpenChangeComplete={open => {
        if (open && window.matchMedia("(pointer: fine)").matches) input.current?.focus();
      }}
    >
      <DropdownMenuTrigger
        aria-label={`${label}: ${current}`}
        title={`${label}: ${current}`}
        render={<Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11 px-0 md:px-3" />}
      >
        <Languages aria-hidden="true" className="size-5" />
        <bdi className="hidden md:inline" lang={language}>{current}</bdi>
        <ChevronDown aria-hidden="true" className="hidden size-4 md:inline" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="flex w-60 max-h-[min(var(--available-height),40dvh,15rem)] flex-col overflow-hidden">
        <label className="mb-1 flex min-h-10 shrink-0 items-center gap-2 rounded-lg bg-muted px-3 text-muted-foreground focus-within:ring-1 focus-within:ring-inset focus-within:ring-ring">
          <Search aria-hidden="true" className="size-4 shrink-0" />
          <input
            ref={input}
            type="search"
            autoComplete="off"
            aria-label={t("nav.search")}
            placeholder={t("nav.search")}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none md:text-sm"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" || event.key === "Tab") return;
              // Keep the menu's typeahead from consuming text edits.
              event.stopPropagation();
              if (event.nativeEvent.isComposing || !["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
              event.preventDefault();
              const items = event.currentTarget.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('[role="menuitemradio"]');
              if (!items?.length) return;
              if (event.key === "Enter") items[0]?.click();
              else items[event.key === "ArrowUp" ? items.length - 1 : 0]?.focus();
            }}
          />
        </label>
        {!matches.length && <p role="status" className="p-3 text-sm text-muted-foreground">{t("chat.noResults")}</p>}
        <DropdownMenuRadioGroup
          className="min-h-0 overflow-y-auto overscroll-contain"
          aria-label={label}
          value={language}
          onValueChange={(value: string) => {
            if (isSupportedLanguage(value)) setLanguage(value);
          }}
        >
          {matches.map((code) => (
            <DropdownMenuRadioItem
              key={code}
              value={code}
              lang={code}
              dir="auto"
              className="cursor-pointer hover:bg-accent pointer-fine:min-h-9 pointer-fine:py-1 data-checked:bg-primary/10 data-checked:font-semibold data-checked:text-primary-text"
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

export function PublicPreferences({ showThemeLabel = false }: { showThemeLabel?: boolean }) {
  return (
    <HStack align="center" gap={0}>
      <LanguageMenu />
      <ModeToggle showLabel={showThemeLabel} />
    </HStack>
  );
}
