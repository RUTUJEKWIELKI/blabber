import { Link } from "@tanstack/react-router";

import { BrandWordmark } from "@/components/brand-wordmark";
import { ModeToggle } from "@/components/mode-toggle";

const ANCHORS = [
  { label: "Funkcje", href: "#funkcje" },
  { label: "Jak to działa", href: "#jak-to-dziala" },
  { label: "Podgląd", href: "#podglad" },
] as const;

const linkClass =
  "inline-flex min-h-11 items-center rounded-control px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function LandingHeader({
  isSignedIn,
  isPending = false,
}: {
  isSignedIn: boolean;
  isPending?: boolean;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-card">
      <div className="mx-auto flex min-h-16 w-full max-w-6xl items-center justify-between gap-1 px-3 sm:px-8">
        <Link
          to="/"
          className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap text-xl sm:text-2xl font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <BrandWordmark />
        </Link>

        <nav aria-label="Nawigacja landingu" className="hidden items-center gap-1 md:flex">
          {ANCHORS.map((anchor) => (
            <a key={anchor.href} href={anchor.href} className={linkClass}>
              {anchor.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-1">
          <div className="[&_button]:min-h-11 [&_button]:min-w-11">
            <ModeToggle />
          </div>
          {!isSignedIn && !isPending && (
            <Link to="/login" search={{ returnTo: undefined }} className={`${linkClass} max-sm:hidden`}>
              Zaloguj się
            </Link>
          )}
          {!isPending && (
            <Link
              to={isSignedIn ? "/home" : "/register"}
            className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-control bg-primary px-2 sm:px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:translate-y-px"
          >
              {isSignedIn ? "Otwórz Home" : "Utwórz konto"}
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
