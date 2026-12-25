import { Button } from "@blabber/ui/components/button";
import { Outlet, createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import Loader from "@/components/loader";
import { RequiredUsername } from "@/components/required-username";
import SocialAppShell from "@/components/social-app-shell";
import { getSessionCached } from "@/lib/auth-client";
import { cachedViewer, setCachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { translate, useI18n } from "@/lib/i18n";
import { MESSAGE_SHARE_RESUME, readMessageShare, rememberMessageShare } from "@/lib/message-share";
import { getLanguage } from "@/lib/preferences";
import { playReturnPath } from "@/lib/play-hub";
import { secureReturnPath } from "@/lib/e2ee/continuation-path";
import { secureDocumentLoaded } from "@/lib/e2ee/document-boundary";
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
      const share = cause === "preload"
        ? undefined
        : readMessageShare(location.pathname, location.searchStr, location.hash);
      const returnTo = share && rememberMessageShare(share) ? MESSAGE_SHARE_RESUME :
        location.pathname.replace(/\/$/, "") === "/play" ? playReturnPath(location.searchStr) :
        location.pathname.replace(/\/$/, "") === "/secure-messages" ? secureReturnPath(location.searchStr) : location.pathname;
      throw redirect({
        to: "/login",
        search: { returnTo },
      });
    }
    return { session };
  },
});

function AuthPendingComponent() {
  // First entry only: the session really is being checked here, but
  // the visible signal is a page skeleton, not a blocking message.
  return (
    <main className="mx-auto w-full max-w-3xl bg-background px-4 text-foreground sm:px-6">
      <Loader sessionCheck embedded />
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
  return (
    <RequiredUsername key={ownerId} user={session.data!.user}>
      {!secureDocumentLoaded() && showSkeleton && pending && isPathTransition(pending.from, pending.to) ? (
        <SocialAppShell><Loader embedded /></SocialAppShell>
      ) : <Outlet />}
    </RequiredUsername>
  );
}
