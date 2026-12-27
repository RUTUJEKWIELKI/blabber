import { BookOpen, Check, ChevronDown, Cookie, FileText, ShieldCheck, UsersRound } from "lucide-react";
import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { legalPaths, type LegalKind } from "@/lib/legal-policy";
import type { LanguagePreference } from "@/lib/preferences";
import { useReaderViewport } from "./reader-viewport";

const icons = { terms: FileText, privacy: ShieldCheck, guidelines: UsersRound, cookies: Cookie };

export function LegalNavigation({ current, language }: { current: LegalKind; language: LanguagePreference }) {
  const copy = legalUiCopy(language);
  const wide = useReaderViewport("(min-width: 40rem)");
  return (
    <nav aria-label={copy.library} className="mb-5 min-w-0 border-b border-border pb-2 sm:mb-10 sm:pb-5">
      <details open={wide || undefined} className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-sm font-semibold text-muted-foreground [&::-webkit-details-marker]:hidden"><BookOpen size={16} aria-hidden="true" />{copy.library}<ChevronDown size={15} aria-hidden="true" className="ms-auto shrink-0 group-open:rotate-180 sm:ms-0" /></summary>
        <ul className="grid min-w-0 grid-cols-1 gap-1 sm:flex sm:flex-wrap">
          {(Object.keys(legalPaths) as LegalKind[]).map((kind) => {
            const Icon = icons[kind];
            const active = current === kind;
            return <li key={kind} className="min-w-0">
              <a href={legalPaths[kind]} aria-current={active ? "page" : undefined}
                className={`flex min-h-11 items-center gap-2 rounded-control border px-3 py-2 text-sm leading-5 [overflow-wrap:anywhere] ${active ? "border-foreground/30 bg-secondary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                <Icon size={16} className="shrink-0" aria-hidden="true" />
                <span>{copy[kind]}</span>{active && <Check size={14} className="ms-auto shrink-0" aria-hidden="true" />}
              </a>
            </li>;
          })}
        </ul>
      </details>
    </nav>
  );
}
