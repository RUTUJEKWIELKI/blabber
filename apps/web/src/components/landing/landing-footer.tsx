import { Link } from "@tanstack/react-router";

import { BrandWordmark } from "@/components/brand-wordmark";
import { useI18n } from "@/lib/i18n";

const linkClass =
  "inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-foreground underline-offset-4 transition-colors hover:bg-muted hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function LandingFooter() {
  const { t } = useI18n();
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-5 py-10 sm:px-8 md:flex-row md:items-center md:justify-between">
        <div>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center text-xl font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <BrandWordmark />
          </Link>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("landing.footerTagline")}
          </p>
        </div>
        <nav aria-label={t("landing.footerLabel")} className="flex flex-wrap items-center gap-1">
          <Link to="/home" className={linkClass}>
            {t("nav.homeShort")}
          </Link>
          <Link to="/login" search={{ returnTo: undefined }} className={linkClass}>
            {t("landing.signIn")}
          </Link>
          <Link to="/register" search={{ returnTo: undefined }} className={linkClass}>
            {t("landing.createAccount")}
          </Link>
          <Link to="/changelog" className={linkClass}>
            {t("beta7.navChangelog")}
          </Link>
          <Link to="/help" className={linkClass}>
            {t("beta7.navHelp")}
          </Link>
        </nav>
      </div>
    </footer>
  );
}
