import { HStack } from "@astryxdesign/core/Stack";
import { ArrowDown } from "lucide-react";

import { LandingDemo } from "@/components/landing-demo";
import { useI18n } from "@/lib/i18n";

import { AccessLink, type LandingAccess, SignInLink, textAction } from "./landing-actions";

export function LandingHero({ access }: { access: LandingAccess }) {
  const { t } = useI18n();
  return (
    <section
      aria-labelledby="landing-title"
      className="mx-auto grid max-w-xl grid-cols-1 items-center gap-7 py-10 sm:gap-10 sm:py-16 lg:max-w-none lg:grid-cols-2 lg:gap-16 lg:py-20 xl:py-24"
    >
      <header className="@container min-w-0">
        <h1 id="landing-title" className="landing-headline font-display font-bold tracking-tighter hyphens-none">
          {t("landing.heroTitle1")} <br />
          {t("landing.heroTitle2")} <br />
          <em className="relative inline-block max-w-full text-primary-text not-italic">
            {t("landing.heroTitle3")}
            <svg
              aria-hidden="true"
              viewBox="0 0 360 25"
              preserveAspectRatio="none"
              className="landing-ink absolute inset-x-0 top-full mt-1.5 w-full text-primary"
            >
              <path
                fill="currentColor"
                d="M3 16C89 0 264-7 356 11q6 2 0 5C250 4 113 8 45 16c24 0 59 0 84 2-52 0-84 3-115 6-8 1-17-5-11-8Z"
              />
            </svg>
          </em>
        </h1>
        <p className="mt-9 max-w-md text-base leading-relaxed text-pretty text-foreground/80 sm:mt-14 sm:text-lg">
          {t("landing.heroBody")}
        </p>

        {access === "pending" ? (
          <p role="status" className="mt-7 min-h-12 text-muted-foreground">
            {t("landing.checkingAccount")}
          </p>
        ) : (
          <HStack className="mt-7 gap-y-1" wrap="wrap" align="center" gap={5}>
            <AccessLink access={access} showArrow />
            {access !== "member" && <SignInLink />}
          </HStack>
        )}
        {(access === "open" || access === "unknown") && (
          <a href="#jak-to-dziala" className={`${textAction} mt-1 text-muted-foreground sm:mt-5`}>
            <ArrowDown className="landing-down size-4" aria-hidden="true" />
            {t("landing.seeHow")}
          </a>
        )}
      </header>

      <LandingDemo />
    </section>
  );
}
