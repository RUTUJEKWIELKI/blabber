import { HStack } from "@astryxdesign/core/Stack";
import { Link } from "@tanstack/react-router";

import { BrandWordmark } from "@/components/brand-wordmark";
import { PublicPreferences } from "@/components/public-preferences";
import { useI18n } from "@/lib/i18n";
import { compareHeading } from "@/lib/i18n/compare-heading";
import { productLandingCopy } from "@/lib/i18n/product-landing";

import { AccessLink, type LandingAccess, SignInLink, textAction } from "./landing-actions";

const ANCHORS = [
  { label: "landing.preview", hash: "podglad" },
  { label: "landing.features", hash: "funkcje" },
  { label: "landing.howItWorks", hash: "jak-to-dziala" },
] as const;

export function LandingHeader({ access, onLanding = false }: { access: LandingAccess; onLanding?: boolean }) {
  const { t, language } = useI18n();
  const guest = access !== "member" && access !== "pending";

  return (
    <header
      lang={language}
      className={onLanding
        ? "product-topbar pt-(--safe-top)"
        : "sticky top-0 z-(--layer-nav) border-b border-border bg-card/90 pt-(--safe-top) backdrop-blur-sm"}
    >
      <HStack
        align="center"
        justify="between"
        wrap="wrap"
        gap={2}
        className={onLanding
          ? "landing-frame min-h-17 sm:min-h-18"
          : "mx-auto min-h-16 w-full max-w-6xl px-3 sm:px-8"}
      >
        <Link to="/" className="inline-flex min-h-11 shrink-0 items-center text-lg text-foreground sm:text-2xl">
          <BrandWordmark className={onLanding ? "font-bold tracking-tighter" : undefined} />
        </Link>

        <nav aria-label={t("landing.navLabel")} className="hidden items-center gap-4 lg:flex xl:gap-7">
          {ANCHORS.map(({ label, hash }) => {
            const title = t(access === "member" && hash === "jak-to-dziala" ? "beta7.landingEyebrow" : label);
            return onLanding ? (
              <a key={hash} href={`#${hash}`} className={textAction}>
                {title}
              </a>
            ) : (
              <Link key={hash} to="/" hash={hash} className={textAction}>
                {title}
              </Link>
            );
          })}
          {onLanding && <a href="/docs" className={textAction}>{productLandingCopy(language).documentation}</a>}
          <Link to="/compare" className={textAction}>{compareHeading(language).navLabel}</Link>
        </nav>

        <HStack align="center" wrap="wrap" gap={1} className="max-w-full">
          <PublicPreferences showThemeLabel={onLanding} />
          {guest && <SignInLink className={`${textAction} shrink-0 text-center max-sm:max-w-24 sm:mr-2 sm:whitespace-nowrap xl:mr-4 xl:ml-2`} />}
          <AccessLink
            access={access}
            className={`inline-flex min-h-11 min-w-0 items-center justify-center bg-foreground px-2 py-2 max-sm:max-w-24 sm:px-3 xl:px-4 text-center text-sm font-semibold text-background hover:bg-primary-text hover:text-card ${onLanding ? "rounded-lg" : "rounded-full"} ${guest ? "max-sm:hidden" : ""}`}
          />
        </HStack>
      </HStack>
    </header>
  );
}
