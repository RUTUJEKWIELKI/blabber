import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { legalPaths, type LegalKind } from "@/lib/legal-policy";
import type { LanguagePreference } from "@/lib/preferences";

export function LegalNavigation({ current, language }: { current: LegalKind; language: LanguagePreference }) {
  const copy = legalUiCopy(language);
  return (
    <nav aria-label={copy.library} className="mb-9 border-b border-border pb-3">
      <ul className="flex flex-wrap gap-1">
        {(Object.keys(legalPaths) as LegalKind[]).map((kind) => (
          <li key={kind}>
            <a href={legalPaths[kind]} aria-current={current === kind ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-md px-2.5 text-sm sm:px-3 ${current === kind ? "bg-secondary font-semibold text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
              {copy[kind]}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
