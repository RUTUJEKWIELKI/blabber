import { Link } from "@tanstack/react-router";

import { BrandWordmark } from "@/components/brand-wordmark";
import { ModeToggle } from "@/components/mode-toggle";
import { useI18n, type MessageKey } from "@/lib/i18n";

const ANCHORS = [
  { label: "landing.features", href: "#funkcje" },
  { label: "landing.howItWorks", href: "#jak-to-dziala" },
  { label: "landing.preview", href: "#podglad" },
] as const;

const linkClass =
  "inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function LandingHeader({
  isSignedIn,
  isPending = false,
}: {
  isSignedIn: boolean;
  isPending?: boolean;
}) {
  const { t } = useI18n();
  return (
    <header className="sticky top-0 z-(--layer-nav) border-b border-border bg-card/90 backdrop-blur-sm pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-16 w-full max-w-6xl items-center justify-between gap-1 px-3 sm:px-8">
        <Link
          to="/"
          className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-xl sm:text-2xl font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <BrandWordmark />
        </Link>

        <nav aria-label={t("landing.navLabel")} className="hidden items-center gap-1 md:flex">
          {ANCHORS.map((anchor) => (
            <a key={anchor.href} href={anchor.href} className={linkClass}>
              {t(anchor.label as MessageKey)}
            </a>
          ))}
        </nav>

        <div className="flex min-w-0 items-center gap-1">
          <div className="[&_button]:min-h-11 [&_button]:min-w-11">
            <ModeToggle />
          </div>
          {!isSignedIn && !isPending && (
            <Link to="/login" search={{ returnTo: undefined }} className={`${linkClass} max-sm:hidden`}>
              {t("landing.signIn")}
            </Link>
          )}
          {!isPending && (
            <Link
              to={isSignedIn ? "/home" : "/register"}
            className="inline-flex min-h-11 min-w-0 items-center justify-center rounded-full bg-primary px-4 text-center text-sm font-semibold break-words text-primary-foreground transition-colors hover:bg-[color-mix(in_srgb,var(--primary)_88%,black)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px sm:px-4"
          >
              {isSignedIn ? t("landing.openHome") : t("landing.createAccount")}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
