import type { CSSProperties, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";

import { BrandWordmark } from "@/components/brand-wordmark";
import HomeEmptyState from "@/components/home-empty-state";
import { ModeToggle } from "@/components/mode-toggle";

const PANEL_POINTS = ["Własny profil z bio", "Własna nazwa użytkownika", "Twój kanał Home"] as const;

function PanelPreview() {
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-md">
      <div className="absolute inset-0 translate-x-3 translate-y-3 rounded-3xl bg-white/10" />
      <div className="relative -rotate-1 rounded-3xl bg-white p-5 text-foreground shadow-2xl shadow-black/35 sm:p-6">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <p className="text-sm font-semibold">Home</p>
          <BrandWordmark className="text-sm text-muted-foreground" />
        </div>
        <HomeEmptyState compact />
        <div className="mt-5 flex items-center gap-3 border-t border-border pt-5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground">
            Ty
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">Twój profil</p>
            <p className="text-sm text-muted-foreground">@twoja_nazwa</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AuthPageShell({ children }: { children: ReactNode }) {
  return (
    <main
      lang="en"
      className="grid min-h-svh w-full bg-background lg:grid-cols-[minmax(0,1.08fr)_minmax(26rem,1fr)]"
    >
      <aside className="relative flex flex-col justify-between overflow-hidden bg-[#14273e] px-5 py-7 text-white sm:px-8 lg:min-h-svh lg:px-12 lg:py-12 xl:px-16">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-4 left-0 select-none text-[6.5rem] font-bold leading-none tracking-tight text-white/[0.05] lg:text-[10rem]"
          style={{ "--primary": "#91B5FF" } as CSSProperties}
        >
          <BrandWordmark />
        </span>

        <div className="relative animate-in fade-in-0 slide-in-from-bottom-4 duration-500">
          <p
            className="text-2xl font-semibold tracking-tight lg:text-3xl"
            style={{ "--primary": "#91B5FF" } as CSSProperties}
          >
            <BrandWordmark />
          </p>
          <p className="mt-4 max-w-md text-[1.65rem] font-semibold leading-[1.12] tracking-tight lg:mt-14 lg:text-5xl lg:leading-[1.08]">
            Krótkie wpisy. Własny profil<span className="text-[#91B5FF]">.</span>
          </p>
          <p className="mt-5 hidden max-w-md text-base leading-7 text-white/75 lg:block">
            Incommon to spokojny mikroblog do krótkich wpisów i własnego profilu. Zaloguj się, żeby
            wrócić do swojego Home.
          </p>
        </div>

        <div className="animate-in fade-in-0 slide-in-from-bottom-4 duration-700 lg:mt-12">
          <div className="hidden lg:block">
            <PanelPreview />
          </div>
          <ul className="relative mt-10 hidden gap-3 lg:grid">
            {PANEL_POINTS.map((point) => (
              <li key={point} className="flex items-center gap-3 text-sm font-medium text-white/85">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-[#91B5FF] text-[#14273e]">
                  <Check className="size-3.5" strokeWidth={3} aria-hidden="true" />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <section className="flex min-w-0 flex-col px-5 py-6 sm:px-8 lg:py-10">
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
            <div className="animate-in fade-in-0 slide-in-from-bottom-4 rounded-[1.5rem] border border-border bg-card p-5 shadow-[0_24px_60px_-28px_rgba(23,38,55,0.35)] duration-500 sm:p-8">
              {children}
            </div>
            <p className="mt-6 text-center text-xs text-muted-foreground">
              Krótkie wpisy. Własny profil.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
