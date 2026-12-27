import { Compass, CircleAlert } from "lucide-react";
import support from "@/components/public-support.module.css";
import { CookieNotice } from "@/components/cookie-preferences";
import { ExternalLinks } from "@/components/external-link";
import { Theme } from "@astryxdesign/core/theme";
import { Toaster } from "@blabber/ui/components/sonner";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import {
  HeadContent,
  Link,
  Outlet,
  createRootRouteWithContext,
  useRouter,
  useRouterState,
  useLocation,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { MaintenanceGate } from "@/components/maintenance";
import Loader from "@/components/loader";
import { StepUpDialogHost } from "@/components/step-up-dialog";
import { AnnouncementBanner } from "@/components/admin/announcement-banner";
import { Beta7Chrome } from "@/components/beta7/chrome";
import { ThemeProvider, useTheme } from "@/components/theme-provider";
import { defaultThemeSlug, themes } from "../astryx-themes";
import { I18nProvider, translate, useI18n } from "@/lib/i18n";
import { applyStoredPreferences, getLanguage } from "@/lib/preferences";
import { staticTitleKeyForPath } from "@/lib/route-transition";
import type { trpc } from "@/utils/trpc";
import { securePathClass } from "@/lib/e2ee/secure-paths";
import { enforceSecureDocumentBoundary } from "@/lib/e2ee/document-boundary";


export interface RouterAppContext {
  trpc: typeof trpc;
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  component: RootComponent,
  beforeLoad: ({location,cause}) => enforceSecureDocumentBoundary({location,cause}),
  // The synchronous document guard makes Root a loading boundary too. On
  // first protected entry the router may present that boundary before its
  // _auth child; never leave an empty document while auth is pending.
  pendingMs: 0,
  pendingComponent: RootPendingComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: RootErrorComponent,
  head: ({ matches }) => {
    const language = getLanguage();
    const title = translate(language, "meta.title");
    const titleKey = staticTitleKeyForPath(matches.at(-1)?.fullPath ?? "/");
    const shareTitle = titleKey ? translate(language, titleKey) : title;
    const description = translate(language, "meta.description");
    return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:site_name", content: "incommon" },
      { property: "og:type", content: "website" },
      { property: "og:title", content: shareTitle },
      { property: "og:description", content: description },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: shareTitle },
      { name: "twitter:description", content: description },
      { name: "theme-color", content: "#149BF3" },
    ],
    links: [
      {
        rel: "icon",
        href: "/favicon.svg",
        type: "image/svg+xml",
      },
    ],
    };
  },
});

function RootPendingComponent() {
  const sessionCheck = useRouterState({select: state => state.matches.some(match => match.routeId === "/_auth" && match.status === "pending")});
  return <main className="mx-auto w-full max-w-3xl bg-background px-4 text-foreground sm:px-6"><Loader sessionCheck={sessionCheck} embedded /></main>;
}

function RootComponent() {
  const isolatedInteraction = useLocation({ select: ({ pathname }) => /^\/identity(?:\/|$)/.test(pathname) || securePathClass(pathname) !== "ordinary" });
  // Apply the stored motion preference before the first painted frame.
  useLayoutEffect(() => {
    applyStoredPreferences();
  }, []);

  return (
    <>
      <HeadContent />
      {/* Light is the default. System is honoured only when the user
          picks it explicitly in the theme toggle (stored "system");
          the one-time redesign migration in theme-provider.tsx resets
          any pre-redesign stored choice to light first. */}
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        enableSystem
        disableTransitionOnChange
        storageKey="vite-ui-theme"
      >
        <AstryxTheme>
          <I18nProvider>
            <MaintenanceGate>
              <div className="app-route-frame contents">
                {!isolatedInteraction && <AnnouncementBanner />}
                {!isolatedInteraction && <CookieNotice />}
                <Outlet />
              </div>
              {/* Do not mount global error capture, tours or PWA UI over a signed authorization interaction. */}
              {!isolatedInteraction && <Beta7Chrome />}
              {!isolatedInteraction && <ExternalLinks />}
            </MaintenanceGate>
            <AppNotifications />
            <StepUpDialogHost />
          </I18nProvider>
        </AstryxTheme>
      </ThemeProvider>
    </>
  );
}

function AppNotifications() {
  const { t } = useI18n();
  return (
    <Toaster
      closeButton
      containerAriaLabel={t("nav.notifications")}
      toastOptions={{ closeButtonAriaLabel: t("common.close") }}
      mobileOffset={{ bottom: "calc(5.75rem + env(safe-area-inset-bottom))", left: "1rem", right: "1rem" }}
    />
  );
}

function NotFoundComponent() {
  const { t } = useI18n();
  return (
    <main className={support.noticePage}>
    <section className={support.notice}>
      <span className={support.icon} aria-hidden="true"><Compass size={22}/></span>
      <p className="text-sm font-semibold text-muted-foreground">404</p>
      <h1 className="v3-title mt-2">
        {t("root.notFoundTitle")}
      </h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {t("root.notFoundBody")}
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("nav.homeShort")}
        </Link>
        <Link
          to="/explore"
          className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("nav.explore")}
        </Link>
      </div>
    </section>
    </main>
  );
}

function RootErrorComponent({ error, reset }: ErrorComponentProps) {
  const { t, tError } = useI18n();
  const router = useRouter();

  return (
    <main className={support.noticePage}>
    <section className={support.notice}>
      <span className={support.icon} aria-hidden="true"><CircleAlert size={22}/></span>
      <p className="text-sm font-semibold text-muted-foreground">
        {t("root.errorEyebrow")}
      </p>
      <h1 className="v3-title mt-2">
        {t("root.errorTitle")}
      </h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        {tError(error, "root.errorBody")}
      </p>
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            void router.invalidate().finally(() => reset());
          }}
          className="inline-flex min-h-11 items-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("common.tryAgain")}
        </button>
        <Link
          to="/home"
          className="inline-flex min-h-11 items-center rounded-control border border-border px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("nav.homeShort")}
        </Link>
      </div>
    </section>
    </main>
  );
}

function AstryxTheme({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();

  // Browser chrome follows the chosen theme, not a fixed brand blue:
  // a blue bar above a graphite dark UI (or a light bar above it)
  // reads as a rendering bug. Values mirror --background tokens.
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) meta.content = resolvedTheme === "dark" ? "#15181D" : "#F7F8FA";
  }, [resolvedTheme]);

  return (
    <Theme
      theme={themes[defaultThemeSlug]}
      mode={resolvedTheme === "dark" ? "dark" : "light"}
    >
      {children}
    </Theme>
  );
}
