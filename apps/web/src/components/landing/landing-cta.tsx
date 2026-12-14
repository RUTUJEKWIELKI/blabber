import { Link } from "@tanstack/react-router";

import { useI18n } from "@/lib/i18n";

import { Reveal } from "./reveal";

export function LandingCta({ isSignedIn }: { isSignedIn: boolean }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cta-title" className="bg-foreground text-card">
      <div className="mx-auto w-full max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
        <Reveal className="flex flex-wrap items-center justify-between gap-6">
          <h2
            id="cta-title"
            className="max-w-[16ch] font-display text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl"
          >
            {t("landing.ctaTitle")}<span className="text-primary-foreground">.</span>
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={isSignedIn ? "/home" : "/register"}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-control bg-primary-foreground px-5 text-sm font-semibold text-primary transition-colors hover:bg-primary-foreground/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-foreground active:translate-y-px"
            >
              {isSignedIn ? t("landing.openHome") : t("landing.createAccount")}
            </Link>
            {!isSignedIn && (
              <Link
                to="/login"
                search={{ returnTo: undefined }}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-control px-3 text-sm font-medium text-card underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-foreground"
              >
                {t("landing.signIn")}
              </Link>
            )}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
