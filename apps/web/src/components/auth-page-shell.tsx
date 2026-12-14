import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";

import { BrandWordmark } from "@/components/brand-wordmark";
import { ModeToggle } from "@/components/mode-toggle";
import { useI18n, type MessageKey } from "@/lib/i18n";

const PANEL_POINTS = ["auth.shellFeature1", "auth.shellFeature2", "auth.shellFeature3"] as const;

export default function AuthPageShell({ children }: { children: ReactNode }) {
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
        <div className="[&_button]:min-h-11 [&_button]:min-w-11">
          <ModeToggle />
        </div>
      </header>

      <section className="flex flex-1 items-center justify-center px-5 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
        <div className="w-full max-w-md">
          <p className="mb-6 text-center text-xl font-semibold leading-7 tracking-[-0.01em]">
            {t("auth.shellTitle")}
            <span className="text-primary">.</span>
          </p>
          <div className="animate-in fade-in-0 slide-in-from-bottom-2 rounded-2xl border border-border bg-card shadow-[0_2px_6px_rgba(16,24,40,0.035)] p-6 duration-200 motion-reduce:animate-none sm:p-8">
            {children}
          </div>
          <ul className="mt-6 grid gap-2">
            {PANEL_POINTS.map((point) => (
              <li key={point} className="flex items-center gap-3 text-sm font-medium text-muted-foreground">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                </span>
                {t(point as MessageKey)}
              </li>
            ))}
          </ul>
          <p className="mt-6 text-center text-xs text-muted-foreground">{t("auth.shellBody")}</p>
        </div>
      </section>
    </main>
  );
}
