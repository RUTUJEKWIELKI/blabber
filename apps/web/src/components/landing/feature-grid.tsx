import { useI18n } from "@/lib/i18n";

export function FeatureGrid() {
  const { t } = useI18n();
  return (
    <section id="funkcje" aria-labelledby="funkcje-title" className="grid items-start gap-8 border-y border-border py-12 md:grid-cols-2 md:gap-16 md:py-20">
      <div>
        <h2 id="funkcje-title" className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">{t("landing.feature1Title")}</h2>
        <h3 className="mt-6 text-lg font-semibold">{t("landing.feature1Heading")}</h3>
        <p className="mt-2 max-w-md leading-7 text-muted-foreground">
          {t("landing.feature1Body")}
        </p>
        <a href="#podglad" className="mt-3 inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">{t("landing.feature1Link")}</a>
      </div>
      <div className="divide-y divide-border [&_p]:mt-2 [&_p]:leading-6 [&_p]:text-muted-foreground [&_h3]:text-lg [&_h3]:font-semibold">
        <div className="pb-5">
          <h3>{t("landing.feature2Title")}</h3>
          <p>{t("landing.feature2Before")} <strong className="text-foreground">{t("landing.demoYourUsername")}</strong> {t("landing.feature2After")}</p>
        </div>
        <div className="py-5">
          <h3>{t("landing.feature3Title")}</h3>
          <p>{t("landing.feature3Body")}</p>
        </div>
        <div className="py-5">
          <h3>{t("landing.feature4Title")}</h3>
          <p>
{t("landing.feature4Body")}
          </p>
        </div>
        <div className="pt-5">
          <h3>{t("landing.feature5Title")}</h3>
          <p>{t("landing.feature5Body")}</p>
        </div>
      </div>
    </section>
  );
}
