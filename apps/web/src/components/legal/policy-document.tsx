import { ArrowUpRight, ChevronDown, List, NotebookPen } from "lucide-react";
import { useState } from "react";
import { PublicShell } from "@/components/beta7/public-shell";
import { formatDateOnly } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { resolvePolicyLocale, safeLegalHref, type LegalDocument, type PolicyKind } from "@/lib/legal-policy";
import { SUPPORTED_LANGUAGES, type LanguagePreference } from "@/lib/preferences";
import { DocumentLanguagePicker } from "./document-language-picker";
import { LegalNavigation } from "./legal-navigation";
import { useReaderViewport } from "./reader-viewport";

export function LegalDocumentPage({ kind, document }: { kind: PolicyKind; document: LegalDocument }) {
  const { language } = useI18n();
  return <PublicShell readingRoom><PolicyReader key={language} kind={kind} document={document} language={language} /></PublicShell>;
}

// Switching the document never overwrites the visitor's language preference.
export function PolicyReader({ kind, document, language }: { kind: PolicyKind; document: LegalDocument; language: LanguagePreference }) {
  const [requested, setRequested] = useState(language);
  const locale = resolvePolicyLocale(document, requested);
  const content = document[locale] ?? document.en;
  const copy = legalUiCopy(language);
  const digits = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });
  const wide = useReaderViewport("(min-width: 64rem)");
  const available = SUPPORTED_LANGUAGES.filter(code => Boolean(document[code]));

  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <LegalNavigation current={kind} language={language} />
      <header className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
        <div className="min-w-0">
          <h1 lang={locale} dir="auto" className="max-w-prose hyphens-auto text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">{content.title}</h1>
          <p lang={locale} dir="auto" className="mt-4 max-w-prose text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">{content.lead}</p>
        </div>
        <DocumentLanguagePicker language={language} requested={requested} locale={locale} available={available} onSelect={setRequested} />
      </header>

      {/* A review date is not a publication decision. The reviewed source documents are still drafts. */}
      <aside className="my-6 flex items-start gap-3 rounded-panel border border-border bg-muted/50 p-4 sm:my-8 sm:px-5">
        <NotebookPen size={19} aria-hidden="true" className="mt-0.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="text-sm font-semibold">{copy.draftNotice}</p>
            <p className="text-sm text-muted-foreground">{copy.reviewed}: <time dateTime={document.reviewedOn}>{formatDateOnly(document.reviewedOn, language)}</time></p>
          </div>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{copy.translationNotice}</p>
        </div>
      </aside>

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(12rem,16rem)_minmax(0,1fr)] lg:gap-10">
        <details open={wide || undefined} className="group min-w-0 rounded-panel border border-border bg-card px-4 text-card-foreground lg:sticky lg:top-20 lg:max-h-[calc(100svh-6rem)] lg:overflow-auto">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 py-2.5 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <List size={16} aria-hidden="true" />{copy.contents}<ChevronDown size={16} className="ms-auto shrink-0 group-open:rotate-180" aria-hidden="true" />
          </summary>
          <nav aria-label={copy.contents} className="border-t border-border py-2">
            <ol lang={locale} dir="auto">
              {content.sections.map((section, index) => <li key={section.id}>
                <a href={`#${section.id}`} className="flex min-h-11 items-baseline gap-2.5 rounded-control p-2 text-sm leading-5 hover:bg-muted hover:text-primary-text">
                  <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground" aria-hidden="true">{digits.format(index + 1)}</span>{section.title}
                </a>
              </li>)}
            </ol>
          </nav>
        </details>

        <article lang={locale} dir="auto" className="min-w-0 max-w-prose divide-y divide-border">
          {content.sections.map((section, index) => (
            <section aria-labelledby={section.id} key={section.id} className="py-6 first:pt-1 sm:py-8">
              <h2 id={section.id} tabIndex={-1} className="mb-3 flex scroll-mt-24 items-baseline gap-3 text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
                <span aria-hidden="true" className="shrink-0 whitespace-nowrap text-sm font-medium tabular-nums text-muted-foreground">{digits.format(index + 1)}</span>{section.title}
              </h2>
              <div className="space-y-3 leading-7">{section.paragraphs.map((paragraph, i) => <p key={i}>{paragraph}</p>)}</div>
              {!!section.links?.length && <ul className="mt-2 flex flex-wrap gap-x-5">
                {section.links.map(({ href, label }) => {
                  const safe = safeLegalHref(href);
                  return <li key={href}>{safe
                    ? <a className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary-text underline underline-offset-4" href={safe}>{label}<ArrowUpRight size={14} aria-hidden="true" /></a>
                    : <span>{label}</span>}</li>;
                })}
              </ul>}
            </section>
          ))}
        </article>
      </div>
    </div>
  );
}
