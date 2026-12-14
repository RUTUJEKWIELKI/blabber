import { Link } from "@tanstack/react-router";

import { useI18n } from "@/lib/i18n";

import { Reveal } from "./reveal";

export function LandingCta({ isSignedIn }: { isSignedIn: boolean }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cta-title" className="border-y border-border bg-card text-foreground">
      <div className="mx-auto w-full max-w-6xl px-5 py-14 sm:px-8 sm:py-20">
        <Reveal className="flex flex-wrap items-center justify-between gap-6">
          <h2
            id="cta-title"
            className="max-w-[16ch] text-3xl font-extrabold leading-[1.1] tracking-tight sm:text-4xl"
          >
            {t("landing.ctaTitle")}<span className="text-primary">.</span>
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={isSignedIn ? "/home" : "/register"}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center min-h-12 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
            >
              {isSignedIn ? t("landing.openHome") : t("landing.createAccount")}
            </Link>
            {!isSignedIn && (
              <Link
                to="/login"
                search={{ returnTo: undefined }}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border px-5 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
