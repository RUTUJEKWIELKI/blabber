import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowLeft, ChevronDown, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useI18n } from "@/lib/i18n";

/** Shared by the owner, visitor and public-handle routes. The skip link
 * lets keyboard users bypass long galleries without opening a disclosure. */
export function ProfilePageFrame({ children, backHome, hasContent }: {
  children: ReactNode;
  backHome?: boolean;
  hasContent: boolean;
}) {
  const { t } = useI18n();
  return (
    <section className="min-w-0 pb-5 pt-1.5 sm:pt-3">
      <div className="mb-2 flex min-h-11 flex-wrap items-center justify-between gap-x-3">
        {backHome ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2">
            <Link to="/home" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              <ArrowLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
              {t("common.backHome")}
            </Link>
            <span className="h-3 w-px bg-border" aria-hidden="true" />
            <h1 className="text-sm font-semibold text-foreground">{t("profilePage.title")}</h1>
          </div>
        ) : <h1 className="text-sm font-semibold text-foreground">{t("profilePage.title")}</h1>}
        {hasContent && (
          <a href="#profile-content" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            {t("profile.contentLabel")}<ArrowDown className="size-3.5 shrink-0" aria-hidden="true" />
          </a>
        )}
      </div>
      {children}
    </section>
  );
}

/** A native, keyboard-operable door into one of the profile's public
 * conversations. Closed rooms take up just a single row on a phone. */
export function ProfileDisclosure({ icon: Icon, label, children }: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <details className="group/door min-w-0 rounded-xl border border-border bg-card text-card-foreground open:border-control-border">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-2.5 rounded-xl px-3 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted/50 text-primary-text">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 wrap-anywhere text-sm font-semibold">{label}</span>
        <ChevronDown aria-hidden="true" className="profile-chevron ms-auto size-4 shrink-0 text-muted-foreground group-open/door:rotate-180" />
      </summary>
      <div className="mx-3 border-t border-border pt-2 pb-3.5 @md:mx-4">{children}</div>
    </details>
  );
}
