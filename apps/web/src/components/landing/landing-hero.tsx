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
        <h1 className="font-display text-[clamp(2.65rem,11vw,4.75rem)] font-semibold leading-[0.99] tracking-[-0.055em] lg:text-[clamp(4rem,6.3vw,4.8rem)]">
          {t("landing.heroTitle1")} <br />{t("landing.heroTitle2")} <br />{t("landing.heroTitle3")}<span className="text-primary">.</span>
        </h1>
        <p className="mt-6 max-w-sm text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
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
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-control bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
              >
                {isSignedIn ? t("landing.openHome") : t("landing.createAccount")}
              </Link>
              {!isSignedIn && (
                <Link
                  to="/login"
                  search={{ returnTo: undefined }}
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-control px-3 text-sm font-medium text-foreground underline-offset-4 transition-colors hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {t("landing.signIn")}
                </Link>
              )}
            </div>
            {!isSignedIn && (
              <p className="mt-3">
                <a
                  href="#jak-to-dziala"
                  className="inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-muted-foreground underline-offset-4 transition-colors hover:bg-muted hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
