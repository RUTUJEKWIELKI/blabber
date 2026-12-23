import { Select } from "@blabber/ui/components/select";
import { useState } from "react";
import { PublicShell } from "@/components/beta7/public-shell";
import { formatDateOnly } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { safeLegalHref, type LegalDocument, type PolicyKind, type PolicyLanguage } from "@/lib/legal-policy";
import { LANGUAGE_NAMES, type LanguagePreference } from "@/lib/preferences";
import { LegalNavigation } from "./legal-navigation";

export function LegalDocumentPage({ kind, document }: { kind: PolicyKind; document: LegalDocument }) {
  const { language } = useI18n();
  return <PublicShell><PolicyReader key={language} kind={kind} document={document} language={language} /></PublicShell>;
}

// Switching the document never overwrites the visitor's language preference.
export function PolicyReader({ kind, document, language }: { kind: PolicyKind; document: LegalDocument; language: LanguagePreference }) {
  const [locale, setLocale] = useState<PolicyLanguage>(language === "pl" ? "pl" : "en");
  const content = document[locale];
  const copy = legalUiCopy(language);
  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <LegalNavigation current={kind} language={language} />
      <header className="space-y-4">
        <h1 lang={locale} className="text-balance text-3xl font-semibold tracking-tight sm:text-5xl">{content.title}</h1>
        <p lang={locale} className="max-w-prose text-lg leading-7 text-muted-foreground">{content.lead}</p>
        <div className="space-y-2 border-s-2 border-primary ps-4">
          {!document.effectiveOn && <p className="font-semibold">{copy.draftNotice}</p>}
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
            <div className="flex flex-wrap gap-x-1.5"><dt>{copy.reviewed}:</dt><dd><time dateTime={document.reviewedOn}>{formatDateOnly(document.reviewedOn, language)}</time></dd></div>
            {document.effectiveOn && <div className="flex flex-wrap gap-x-1.5"><dt>{copy.effective}:</dt><dd><time dateTime={document.effectiveOn}>{formatDateOnly(document.effectiveOn, language)}</time></dd></div>}
          </dl>
        </div>
      </header>
      <div className="my-7 flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor="policy-language" className="text-sm font-medium">{copy.documentLanguage}</label>
        <Select id="policy-language" aria-label={copy.documentLanguage} value={locale}
          onValueChange={(value) => setLocale(value === "pl" ? "pl" : "en")}
          className="min-h-11 w-auto" options={[
            { value: "en", label: <bdi lang="en">{LANGUAGE_NAMES.en}</bdi> },
            { value: "pl", label: <bdi lang="pl">{LANGUAGE_NAMES.pl}</bdi> },
          ]} />
        {language !== "en" && language !== "pl" && <p className="basis-full text-sm text-muted-foreground">{copy.fallback}</p>}
      </div>
      <details className="group rounded-xl border border-border bg-card px-4 sm:px-5">
        <summary className="cursor-pointer py-3 font-semibold">{copy.contents}</summary>
        <nav aria-label={copy.contents} className="border-t border-border py-2">
          <ol lang={locale} className="grid gap-x-6 sm:grid-cols-2">
            {content.sections.map(section => <li key={section.id}><a href={`#${section.id}`} className="inline-flex min-h-11 items-center text-sm text-primary-text underline underline-offset-4">{section.title}</a></li>)}
          </ol>
        </nav>
      </details>
      <div lang={locale} className="divide-y divide-border">
        {content.sections.map((section) => (
          <section aria-labelledby={section.id} key={section.id} className="py-7 sm:py-9">
            <h2 id={section.id} tabIndex={-1} className="mb-3 scroll-mt-24 text-xl font-semibold tracking-tight sm:text-2xl">{section.title}</h2>
            <div className="max-w-prose space-y-3 leading-7 text-foreground">
              {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            </div>
            {!!section.links?.length && <ul className="mt-2 flex flex-wrap gap-x-5">
              {section.links.map(({ href, label }) => {
                const safe = safeLegalHref(href);
                return safe && <li key={href}><a className="inline-flex min-h-11 items-center text-primary-text underline underline-offset-4" href={safe}>{label}</a></li>;
              })}
            </ul>}
          </section>
        ))}
      </div>
    </div>
  );
}
