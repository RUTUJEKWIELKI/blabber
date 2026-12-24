import { useState } from "react";

import { formatDateOnly } from "@/lib/format";
import { compareCopy } from "@/lib/i18n/compare";
import { ALTERNATIVES, COMPARISON_REVIEWED_ON, PLATFORMS, TOPICS, type Alternative } from "@/lib/platform-comparison";
import type { LanguagePreference } from "@/lib/preferences";

export function PlatformComparison({ language }: { language: LanguagePreference }) {
  const [other, setOther] = useState<Alternative>("x");
  const copy = compareCopy(language);
  return (
    <div lang={language} className="min-w-0">
      <header className="border-b border-border pb-6">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{copy.title}</h1>
        <p className="mt-3 max-w-prose leading-7 text-muted-foreground">{copy.scope}</p>
        <p className="mt-4 text-sm text-muted-foreground">{copy.checked}: <time dateTime={COMPARISON_REVIEWED_ON}>{formatDateOnly(COMPARISON_REVIEWED_ON, language)}</time></p>
      </header>
      <fieldset className="my-7 min-w-0">
        <legend className="mb-2 font-semibold">{copy.picker}</legend>
        <div className="flex flex-wrap gap-2">
          {ALTERNATIVES.map((id) => (
            <label key={id} className="relative cursor-pointer">
              <input type="radio" name="comparison-peer" value={id} checked={id === other} onChange={() => setOther(id)} className="peer sr-only" />
              <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 font-medium peer-checked:border-primary peer-checked:bg-accent peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
                <span aria-hidden="true" className={'size-2.5 rounded-full border border-current ' + (id === other ? "bg-current" : "")} />{PLATFORMS[id].name}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="space-y-7">
        {TOPICS.map((topic) => (
          <section aria-labelledby={"compare-" + topic} key={topic}>
            <h2 id={"compare-" + topic} className="mb-3 text-xl font-semibold tracking-tight">{copy[topic]}</h2>
            <dl className="grid min-w-0 gap-3 sm:grid-cols-2">
              {(["incommon", other] as const).map((id) => (
                <div key={id} className="min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground sm:p-5">
                  <dt className="font-semibold">{PLATFORMS[id].name}</dt>
                  <dd className="mt-1 flex min-w-0 flex-col items-start">
                    <p className="leading-6 [overflow-wrap:anywhere]">{copy.details[id][topic]}</p>
                    <a className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary-text underline underline-offset-4" href={PLATFORMS[id][topic]}>
                      {copy.sourceLabel}<span className="sr-only">: {PLATFORMS[id].name}, {copy[topic]}</span>
                    </a>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
