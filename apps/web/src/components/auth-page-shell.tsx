import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";

import { BrandWordmark } from "@/components/brand-wordmark";
import HomeEmptyState from "@/components/home-empty-state";
import { ModeToggle } from "@/components/mode-toggle";
import { useI18n, type MessageKey } from "@/lib/i18n";

const PANEL_POINTS = ["auth.shellFeature1", "auth.shellFeature2", "auth.shellFeature3"] as const;

function PanelPreview() {
  const { t } = useI18n();
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-md">
      <div className="absolute inset-0 translate-x-3 translate-y-3 rounded-3xl bg-foreground/10" />
      <div className="relative -rotate-1 rounded-panel bg-card p-5 text-foreground shadow-2xl shadow-black/35 sm:p-6">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <p className="text-sm font-semibold">{t("nav.homeShort")}</p>
          <BrandWordmark className="text-sm text-muted-foreground" />
        </div>
        <HomeEmptyState compact />
        <div className="mt-5 flex items-center gap-3 border-t border-border pt-5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground">
            {t("common.you")}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t("auth.shellYourProfile")}</p>
            <p className="text-sm text-muted-foreground">{t("landing.demoYourUsername")}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AuthPageShell({ children }: { children: ReactNode }) {
  const { t, language } = useI18n();
  return (
    <main
      lang={language}
      className="grid min-h-dvh w-full bg-background lg:grid-cols-[minmax(0,1.08fr)_minmax(26rem,1fr)]"
    >
      <aside className="dark relative flex flex-col justify-between overflow-hidden bg-background px-5 py-5 text-foreground sm:px-8 lg:min-h-dvh lg:px-12 lg:py-12 xl:px-16">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-4 left-0 select-none text-[6.5rem] font-bold leading-none tracking-tight text-foreground/5 lg:text-[10rem]"
        >
          <BrandWordmark />
        </span>

        <div className="relative animate-in fade-in-0 slide-in-from-bottom-4 duration-500">
          <p
            className="text-2xl font-semibold tracking-tight lg:text-3xl"
            >
            <BrandWordmark />
          </p>
          <p className="mt-3 max-w-md font-display text-[1.35rem] font-semibold leading-[1.15] tracking-tight sm:text-[1.65rem] lg:mt-14 lg:text-5xl lg:leading-[1.08]">
            {t("auth.shellTitle")}<span className="text-primary">.</span>
          </p>
          <p className="mt-5 hidden max-w-md text-base leading-7 text-muted-foreground lg:block">
            {t("auth.shellBody")}
          </p>
        </div>

        <div className="animate-in fade-in-0 slide-in-from-bottom-4 duration-700 lg:mt-12">
          <div className="hidden lg:block">
            <PanelPreview />
          </div>
          <ul className="relative mt-10 hidden gap-3 lg:grid">
            {PANEL_POINTS.map((point) => (
              <li key={point} className="flex items-center gap-3 text-sm font-medium text-foreground">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                </span>
                {t(point as MessageKey)}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <section className="flex min-w-0 flex-col px-5 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 lg:py-10">
        <header className="flex min-h-11 items-center justify-between">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-control px-1 text-2xl font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <BrandWordmark />
          </Link>
          <div className="[&_button]:min-h-11 [&_button]:min-w-11">
            <ModeToggle />
          </div>
        </header>

        <div className="flex flex-1 items-center justify-center py-8 lg:py-10">
          <div className="w-full max-w-md">
            <div className="animate-in fade-in-0 slide-in-from-bottom-4 rounded-panel border border-border bg-card p-5 shadow-sm duration-500 motion-reduce:animate-none sm:p-8">
              {children}
            </div>
            <p className="mt-6 text-center text-xs text-muted-foreground">
              {t("auth.shellTitle")}.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
