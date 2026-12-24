import { Link } from "@tanstack/react-router";

import { PublicPolicyLinks } from "@/components/public-policy-links";
import { BrandWordmark } from "@/components/brand-wordmark";
import { useI18n } from "@/lib/i18n";
import { productLandingCopy } from "@/lib/i18n/product-landing";

import { AccessLink, type LandingAccess, SignInLink, textAction } from "./landing-actions";

export function LandingFooter({ access, onLanding = false }: { access: LandingAccess; onLanding?: boolean }) {
  const { t, language } = useI18n();

  return (
    <footer
      lang={language}
      className={`grid items-center gap-5 py-10 lg:grid-cols-2 ${onLanding
        ? "landing-frame"
        : "mx-auto w-full max-w-6xl border-t border-border px-5 sm:px-8"}`}
    >
      <p className="text-sm text-muted-foreground">
        <Link to="/" className="flex min-h-11 w-fit items-center text-xl text-foreground">
          <BrandWordmark />
        </Link>
        {t("landing.footerTagline")}
      </p>
      <nav
        aria-label={t("landing.footerLabel")}
        className="flex flex-wrap items-center gap-x-5 gap-y-1 lg:justify-end"
      >
        {access !== "pending" && access !== "member" && (
          <>
            <Link to="/home" className={textAction}>
              {t("nav.homeShort")}
            </Link>
            <SignInLink />
          </>
        )}
        {access === "invite" ? (
          <Link to="/register" search={{ returnTo: undefined }} className={textAction}>
            {t("beta7.haveInvite")}
          </Link>
        ) : (
          <AccessLink access={access} className={textAction} />
        )}
        {onLanding && <a href="/docs" className={textAction}>{productLandingCopy(language).documentation}</a>}
        <Link to="/changelog" className={textAction}>
          {t("beta7.navChangelog")}
        </Link>
        <Link to="/help" className={textAction}>
          {t("beta7.navHelp")}
        </Link>
      </nav>
      <PublicPolicyLinks includeCompare className="lg:col-span-2 border-t border-border/70 pt-3 lg:justify-end" />
    </footer>
  );
}
