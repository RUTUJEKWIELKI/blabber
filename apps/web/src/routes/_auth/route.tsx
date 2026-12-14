import { Button } from "@blabber/ui/components/button";
import { Outlet, createFileRoute, redirect, useRouter } from "@tanstack/react-router";

import { authClient } from "@/lib/auth-client";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_auth")({
  component: AuthLayout,
  pendingMs: 0,
  pendingComponent: AuthPendingComponent,
  errorComponent: AuthRouteError,
  beforeLoad: async ({ location }) => {
    const session = await authClient.getSession();
    if (session.error) {
      throw session.error;
    }
    if (!session.data) {
      throw redirect({
        to: "/login",
        search: { returnTo: location.pathname },
      });
    }
    return { session };
  },
});

function AuthPendingComponent() {
  const { t } = useI18n();
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-xl items-center justify-center bg-background px-5 text-foreground">
      <p className="rounded-control border border-border bg-card px-4 py-3 text-sm text-muted-foreground" role="status">
        {t("common.checkingSession")}
      </p>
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

function AuthLayout() {
  return <Outlet />;
}
