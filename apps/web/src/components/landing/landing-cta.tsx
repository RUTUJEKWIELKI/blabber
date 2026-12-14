import { Link } from "@tanstack/react-router";

import { useI18n } from "@/lib/i18n";

import { Reveal } from "./reveal";

export function LandingCta({ isSignedIn }: { isSignedIn: boolean }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cta-title" className="border-y border-border bg-card text-foreground">
      <div className="mx-auto w-full max-w-6xl px-5 py-12 sm:px-8 sm:py-16">
        <Reveal className="flex flex-wrap items-center justify-between gap-6">
          <h2
            id="cta-title"
            className="max-w-[20ch] text-2xl font-semibold leading-[1.15] tracking-[-0.01em] sm:text-[28px]"
          >
            {t("landing.ctaTitle")}<span className="text-primary-text">.</span>
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={isSignedIn ? "/home" : "/register"}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center min-h-12 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--primary)_88%,black)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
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
        </Reveal>
      </div>
    </section>
  );
}
