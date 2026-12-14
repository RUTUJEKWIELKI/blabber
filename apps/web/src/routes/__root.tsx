import { Theme } from "@astryxdesign/core/theme";
import { Toaster } from "@blabber/ui/components/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import {
  HeadContent,
  Link,
  Outlet,
  createRootRouteWithContext,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { ThemeProvider, useTheme } from "@/components/theme-provider";
import { defaultThemeSlug, themes } from "../astryx-themes";
import { applyStoredPreferences } from "@/lib/preferences";
import type { trpc } from "@/utils/trpc";


export interface RouterAppContext {
  trpc: typeof trpc;
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: RootErrorComponent,
  head: () => ({
    meta: [
      {
        title: "incommon",
      },
      {
        name: "description",
        content: "A calm microblog: short posts, replies, likes, bookmarks, notifications, hashtags, and follows.",
      },
      { property: "og:site_name", content: "incommon" },
      { property: "og:type", content: "website" },
      { property: "og:title", content: "incommon" },
      {
        property: "og:description",
        content: "A calm microblog: short posts, replies, likes, bookmarks, notifications, hashtags, and follows.",
      },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "incommon" },
      {
        name: "twitter:description",
        content: "A calm microblog: short posts, replies, likes, bookmarks, notifications, hashtags, and follows.",
      },
      { name: "theme-color", content: "#175E4C" },
    ],
    links: [
      {
        rel: "icon",
        href: "/favicon.svg",
        type: "image/svg+xml",
      },
    ],
  }),
});

function RootComponent() {
  useEffect(() => {
    applyStoredPreferences();
  }, []);

  return (
    <>
      <HeadContent />
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        disableTransitionOnChange
        storageKey="vite-ui-theme"
      >
        <AstryxTheme>
          <Outlet />
          <Toaster richColors />
        </AstryxTheme>
      </ThemeProvider>
    </>
  );
}

function NotFoundComponent() {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-16 sm:py-24">
      <p className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">404</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
        This page does not exist
      </h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        The link may be old, or the post or profile behind it was removed.
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Home
        </Link>
        {/* Plain anchor: /explore is added separately; a full load keeps this
            page valid before that route lands in the generated route tree. */}
        <a
          href="/explore"
          className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Explore
        </a>
      </div>
    </main>
  );
}

function RootErrorComponent({ error, reset }: ErrorComponentProps) {
  const router = useRouter();

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-16 sm:py-24">
      <p className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">
        Something went wrong
      </p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
        incommon hit an error
      </h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {error instanceof Error && error.message
          ? error.message
          : "An unexpected error interrupted this page."}
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            void router.invalidate().finally(() => reset());
          }}
          className="inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Try again
        </button>
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Home
        </Link>
      </div>
    </main>
  );
}

function AstryxTheme({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();

  return (
    <Theme
      theme={themes[defaultThemeSlug]}
      mode={resolvedTheme === "dark" ? "dark" : "light"}
    >
      {children}
    </Theme>
  );
}
