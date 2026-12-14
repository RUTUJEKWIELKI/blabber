import { useMutation } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { PublicShell } from "@/components/beta7/public-shell";
import { authClient } from "@/lib/auth-client";
import { HELP_FAQ, writeLocalTourState } from "@/lib/beta7";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/help")({
  component: HelpPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta7.titleHelp") }] }),
});

function HelpPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { data: session } = authClient.useSession();
  const resetTour = useMutation(trpc.beta.setTourState.mutationOptions());

  return (
    <PublicShell>
      <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">
        {t("beta7.helpTitle")}
      </h1>
      <p className="mt-3 max-w-prose leading-7 text-muted-foreground">{t("beta7.helpBody")}</p>

      <div className="mt-10 divide-y divide-border border-y border-border">
        {HELP_FAQ.map((item) => (
          <details key={item.qKey} className="group py-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-2 text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              {t(item.qKey)}
              <span aria-hidden="true" className="text-muted-foreground transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <p className="max-w-prose pb-4 leading-7 text-muted-foreground">{t(item.aKey)}</p>
          </details>
        ))}
      </div>

      <nav aria-label={t("beta7.navHelp")} className="mt-8 flex flex-wrap gap-1">
        <Link
          to="/changelog"
          className="inline-flex min-h-11 items-center rounded-control px-3 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("beta7.navChangelog")}
        </Link>
        <Link
          to="/status"
          className="inline-flex min-h-11 items-center rounded-control px-3 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("nav.status")}
        </Link>
        {session ? (
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-control px-3 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onClick={() => {
              writeLocalTourState(window.localStorage, {
                step: 0,
                dismissed: false,
                completed: false,
              });
              resetTour.mutate(
                { reset: true },
                { onSettled: () => void navigate({ to: "/home" }) },
              );
            }}
          >
            {t("beta7.helpTourRestart")}
          </button>
        ) : null}
      </nav>
    </PublicShell>
  );
}
