import { useI18n, type MessageKey } from "@/lib/i18n";

import { Reveal } from "./reveal";

const STEPS = [
  {
    number: "01",
    title: "landing.step1Title",
    description: "landing.step1Body",
    className: "",
  },
  {
    number: "02",
    title: "landing.step2Title",
    description: "landing.step2Body",
    className: "",
  },
  {
    number: "03",
    title: "landing.step3Title",
    description: "landing.step3Body",
    className: "md:max-w-xs",
  },
] as const;

export function HowItWorks() {
  const { t } = useI18n();
  return (
    <section id="jak-to-dziala" aria-labelledby="jak-dziala-title" className="py-14 sm:py-20">
      <Reveal>
        <h2 id="jak-dziala-title" className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          {t("landing.howItWorks")}
        </h2>
        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          {STEPS.map((step) => (
            <li key={step.number} className={`rounded-2xl border border-border bg-card shadow-sm p-5 ${step.className}`}>
              <p className="text-2xl font-extrabold text-primary">{step.number}</p>
              <h3 className="mt-3 text-lg font-semibold">{t(step.title as MessageKey)}</h3>
              <p className="mt-2 text-base leading-7 text-muted-foreground">{t(step.description as MessageKey)}</p>
            </li>
          ))}
        </ol>
      </Reveal>
    </section>
  );
}
