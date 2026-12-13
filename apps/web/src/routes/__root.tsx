import { Theme } from "@astryxdesign/core/theme";
import { Toaster } from "@blabber/ui/components/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { HeadContent, Outlet, createRootRouteWithContext } from "@tanstack/react-router";
import { ThemeProvider, useTheme } from "@/components/theme-provider";
import { defaultThemeSlug, themes } from "../astryx-themes";
import { applyStoredDensity } from "@/lib/preferences";
import type { trpc } from "@/utils/trpc";


export interface RouterAppContext {
  trpc: typeof trpc;
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  component: RootComponent,
  head: () => ({
    meta: [
      {
        title: "incommon",
      },
      {
        name: "description",
        content: "A calm microblog: short posts, replies, likes, bookmarks, notifications, hashtags, and follows.",
      },
    ],
    links: [
      {
        rel: "icon",
        href: "/favicon.ico",
      },
    ],
  }),
});

function RootComponent() {
  useEffect(() => {
    applyStoredDensity();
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
