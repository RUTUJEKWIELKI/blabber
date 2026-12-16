import { Button } from "@blabber/ui/components/button";
import { Skeleton } from "@blabber/ui/components/skeleton";
import { Outlet, createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import SocialAppShell from "@/components/social-app-shell";
import { getSessionCached } from "@/lib/auth-client";
import { cachedViewer, setCachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { isPathTransition, titleKeyForPath } from "@/lib/route-transition";

export const Route = createFileRoute("/_auth")({
  component: AuthLayout,
  pendingMs: 0,
  pendingComponent: AuthPendingComponent,
  errorComponent: AuthRouteError,
  beforeLoad: async ({ location, context, cause }) => {
    // Cached/deduped: beforeLoad runs on every navigation (and
    // intent preload), which used to mean a get-session per click.
    // A login callback can navigate before Better Auth emits its signal.
    // Re-check at the public → authenticated boundary, not on every click.
    const session = await getSessionCached({ force: cause === "enter" });
    if (session.error) {
      throw session.error;
    }
    setCachedViewer(context.queryClient, session.data?.user.id ?? null);
    if (!session.data) {
      throw redirect({
        to: "/login",
        search: { returnTo: location.pathname },
      });
    }
    return { session };
  },
});

/**
 * Page-shaped skeleton shown in the content column while a route
 * loads (A08) — never a full-screen "checking your session" block,
 * which made a signed-in user look signed out.
 */
function PageSkeleton({ sessionCheck = false }: { sessionCheck?: boolean }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("common.loading")} aria-busy="true" className="py-6 sm:py-8">
      <div aria-hidden="true">
        <Skeleton className="h-7 w-48 max-w-full" />
        <Skeleton className="mt-2 h-4 w-72 max-w-full" />
        <div className="mt-6 space-y-3">
          {[0, 1, 2].map((index) => (
            <div key={index} className="rounded-2xl border border-border bg-card p-4">
              <div className="flex gap-3">
                <Skeleton className="size-10 shrink-0 rounded-avatar" />
                <div className="min-w-0 flex-1 space-y-2">
                  <Skeleton className="h-4 w-40 max-w-full" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-3/4" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">
        {sessionCheck ? t("common.checkingSession") : t("common.loading")}
      </span>
    </div>
  );
}

function AuthPendingComponent() {
  // First entry only: the session really is being checked here, but
  // the visible signal is a page skeleton, not a blocking message.
  return (
    <main className="mx-auto w-full max-w-3xl bg-background px-4 text-foreground sm:px-6">
      <PageSkeleton sessionCheck />
    </main>
  );
}

function AuthRouteError({ reset }: { reset: () => void }) {
  const { t } = useI18n();
  const router = useRouter();

  const retry = () => {
    reset();
    void router.invalidate();
  };

  return (
    <main className="mx-auto flex min-h-svh w-full max-w-xl flex-col items-start justify-center gap-4 bg-background px-5 text-foreground">
      <h1 className="text-2xl font-semibold">{t("authRoute.loadErrorTitle")}</h1>
      <p className="max-w-prose rounded-control border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm leading-6 text-destructive" role="alert">
        {t("authRoute.loadErrorBody")}
      </p>
      <Button type="button" className="min-h-11" onClick={retry}>
        {t("common.tryAgain")}
      </Button>
    </main>
  );
}

/**
 * Route transitions (A08): the title updates the moment navigation
 * starts, and if the destination takes longer than a beat the old
 * page is replaced by a skeleton inside the shell instead of staying
 * on screen under the new URL. Fast (preloaded) navigations resolve
 * before the delay and never flash the skeleton. Search-param-only
 * changes keep the current page as-is.
 */
function AuthLayout() {
  const router = useRouter();
  const { queryClient, session } = Route.useRouteContext();
  const activeViewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(queryClient));
  const ownerId = session.data!.user.id;
  // Evict mounted observer state too when another tab changes accounts.
  const changedViewer = activeViewer !== undefined && activeViewer !== ownerId;
  useEffect(() => {
    if (changedViewer && !router.state.isLoading) void router.invalidate();
  }, [changedViewer, router]);
  const [pending, setPending] = useState<{ from: string; to: string } | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const offBefore = router.subscribe("onBeforeNavigate", (event) => {
      if (!event.pathChanged) return;
      const to = event.toLocation.pathname;
      const titleKey = titleKeyForPath(to);
      if (titleKey) document.title = translate(getLanguage(), titleKey);
      setPending({ from: event.fromLocation?.pathname ?? to, to });
      clearTimer();
      timerRef.current = window.setTimeout(() => setShowSkeleton(true), 120);
    });
    const offResolved = router.subscribe("onResolved", () => {
      clearTimer();
      setPending(null);
      setShowSkeleton(false);
    });
    return () => {
      clearTimer();
      offBefore();
      offResolved();
    };
  }, [router]);

  if (changedViewer) return <AuthPendingComponent />;
  if (showSkeleton && pending && isPathTransition(pending.from, pending.to)) {
    return (
      <SocialAppShell>
        <PageSkeleton />
      </SocialAppShell>
    );
  }
  return <Outlet key={ownerId} />;
}
