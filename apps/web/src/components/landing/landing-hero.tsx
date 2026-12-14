import { Link } from "@tanstack/react-router";

import { useI18n } from "@/lib/i18n";

import { ProductPreview } from "./product-preview";

type LandingHeroProps = {
  isSignedIn: boolean;
  isPending: boolean;
};

export function LandingHero({ isSignedIn, isPending }: LandingHeroProps) {
  const { t } = useI18n();
  return (
    <div className="mx-auto grid max-w-xl grid-cols-1 gap-10 py-12 sm:py-16 lg:max-w-none lg:grid-cols-2 lg:items-center lg:gap-16 lg:py-24">
      <section>
        <h1 className="text-[clamp(2.25rem,7vw,3.25rem)] font-semibold leading-[1.08] tracking-[-0.02em]">
          {t("landing.heroTitle1")} <br />{t("landing.heroTitle2")} <br />{t("landing.heroTitle3")}<span className="text-primary-text">.</span>
        </h1>
        <p className="mt-5 max-w-md text-[15px] leading-6 text-muted-foreground sm:text-base sm:leading-7">
          {t("landing.heroBody")}
        </p>
        {isPending ? (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            {t("landing.checkingAccount")}
          </p>
        ) : (
          <>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to={isSignedIn ? "/home" : "/register"}
                className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--primary)_88%,black)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
              >
                {isSignedIn ? t("landing.openHome") : t("landing.createAccount")}
              </Link>
              {!isSignedIn && (
                <Link
                  to="/login"
                  search={{ returnTo: undefined }}
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border bg-card px-5 text-sm font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t("landing.signIn")}
                </Link>
              )}
            </div>
            {!isSignedIn && (
              <p className="mt-3">
                <a
                  href="#jak-to-dziala"
                  className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t("landing.seeHow")}
                </a>
              </p>
            )}
          </>
        )}
      </section>

      <ProductPreview />
    </div>
  );
}
