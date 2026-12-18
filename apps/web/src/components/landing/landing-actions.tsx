import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { useI18n } from "@/lib/i18n";

export type LandingAccess = "pending" | "member" | "open" | "invite" | "unknown";

export const primaryAction =
  "inline-flex min-h-12 min-w-0 items-center justify-center gap-3 rounded-full bg-foreground px-6 py-3 text-center text-base font-semibold text-background hover:bg-primary-text hover:text-card";

export const textAction =
  "inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-foreground underline-offset-4 hover:text-primary-text hover:underline";

export function SignInLink({ className = textAction }: { className?: string }) {
  const { t } = useI18n();
  return (
    <Link to="/login" search={{ returnTo: undefined }} className={className}>
      {t("landing.signIn")}
    </Link>
  );
}

/** Use the same access decision at every entry point. An unavailable
 * config is not evidence that registration is open. */
export function AccessLink({
  access,
  className = primaryAction,
  showArrow = false,
}: {
  access: LandingAccess;
  className?: string;
  showArrow?: boolean;
}) {
  const { t } = useI18n();
  const arrow = showArrow && <ArrowRight className="landing-next size-5 shrink-0" aria-hidden="true" />;

  if (access === "pending") return null;
  if (access === "invite") {
    return (
      <a href="#jak-to-dziala" className={className}>
        {t("beta7.waitlistJoin")}
        {arrow}
      </a>
    );
  }
  if (access === "member") {
    return (
      <Link to="/home" className={className}>
        {t("landing.openHome")}
        {arrow}
      </Link>
    );
  }
  return (
    <Link to="/register" search={{ returnTo: undefined }} className={className}>
      {t(access === "open" ? "landing.createAccount" : "beta7.checkAccess")}
      {arrow}
    </Link>
  );
}
