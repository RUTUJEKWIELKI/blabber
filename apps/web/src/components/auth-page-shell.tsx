import type { ReactNode } from "react";
import styles from "./auth-page-shell.module.css";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";

import { RoomMark } from "@/components/common-room-masthead";
import { BrandWordmark } from "@/components/brand-wordmark";
import { PublicPolicyLinks } from "@/components/public-policy-links";
import { PublicPreferences } from "@/components/public-preferences";
import { useI18n, type MessageKey } from "@/lib/i18n";

const PANEL_POINTS = ["auth.shellFeature1", "auth.shellFeature2", "auth.shellFeature3"] as const;

export default function AuthPageShell({ children, registration = false }: { children: ReactNode; registration?: boolean }) {
  const { t, language } = useI18n();
  return (
    <main lang={language} className="flex min-h-dvh w-full flex-col bg-background text-foreground">
      <header className="mx-auto flex min-h-16 w-full max-w-6xl items-center justify-between px-5 pt-[env(safe-area-inset-top)] sm:px-8">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center rounded-full px-1 text-[22px] font-semibold tracking-[-0.01em] text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <BrandWordmark />
        </Link>
        <PublicPreferences />
      </header>

      <section className={registration ? `room-entry ${styles.registration}` : "room-entry"}>
        <div className="room-entry-form @container/auth">{children}</div>
        <div className="room-entry-note">
          <RoomMark className="room-entry-stamp" />
          <p className="room-display">{t("auth.shellTitle")}</p>
          <p className="room-entry-description">{t("auth.shellBody")}</p>
          <ul className="room-entry-points">
            {PANEL_POINTS.map((point) => (
              <li key={point}>
                <Check className="size-4 shrink-0 text-primary-text" strokeWidth={2.2} aria-hidden="true" />
                <span>{t(point as MessageKey)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <footer className="mx-auto w-full max-w-6xl px-5 pb-5 sm:px-8">
        <PublicPolicyLinks className="justify-center" />
      </footer>
    </main>
  );
}
