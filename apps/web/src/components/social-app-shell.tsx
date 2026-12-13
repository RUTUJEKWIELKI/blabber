import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";

import { BrandWordmark } from "@/components/brand-wordmark";
import { ModeToggle } from "@/components/mode-toggle";

type SocialPage = "home" | "search" | "profile";

const destinations = [
  { page: "home", to: "/home", label: "Home" },
  { page: "search", to: "/search", label: "Search" },
  { page: "profile", to: "/profile", label: "Profile" },
] as const;

export default function SocialAppShell({
  activePage,
  children,
}: {
  activePage: SocialPage;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto min-h-svh w-full max-w-360 md:grid md:grid-cols-[9rem_minmax(0,1fr)] md:justify-center lg:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[13rem_minmax(0,42rem)_18rem]">
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:sticky md:top-0 md:col-start-1 md:row-start-1 md:flex md:h-svh md:flex-col md:border-r md:border-t-0 md:px-3 md:py-7 lg:px-4">
        <Link
          to="/"
          className="mb-10 hidden min-h-11 w-fit items-center px-3 text-2xl font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex"
        >
          <BrandWordmark />
        </Link>
        <nav aria-label="Primary navigation" className="grid grid-cols-3 gap-2 md:flex md:flex-col">
          {destinations.map(({ page, to, label }) => (
            <Link
              key={page}
              to={to}
              aria-current={activePage === page ? "page" : undefined}
              className={`flex min-h-11 cursor-pointer items-center justify-center rounded-control border px-4 text-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-muted md:justify-start ${
                activePage === page
                  ? "border-primary bg-primary/10 font-semibold text-primary"
                  : "border-transparent font-medium text-muted-foreground"
              }`}
            >
              {label}
            </Link>
          ))}
        </nav>
      </div>

      <div className="min-w-0 px-4 pb-24 sm:px-7 md:col-start-2 md:row-start-1 md:w-full md:max-w-2xl md:justify-self-center md:px-6 md:pb-10 lg:px-8">
        <header className="flex min-h-16 items-center justify-between border-b border-border">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center text-xl font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
          >
            <BrandWordmark />
          </Link>
          <div className="ml-auto [&_button]:min-h-11 [&_button]:min-w-11">
            <ModeToggle />
          </div>
        </header>
        <main lang="en" className="min-w-0">{children}</main>
      </div>

      <aside className="hidden border-l border-border px-6 py-8 xl:col-start-3 xl:row-start-1 xl:block">
        <h2 className="text-sm font-semibold text-foreground">About incommon</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Post short updates, reply to people, like what you enjoy, and follow the accounts you
          want to keep up with.
        </p>
      </aside>
    </div>
  );
}
