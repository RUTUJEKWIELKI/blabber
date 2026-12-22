import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpen } from "lucide-react";

import { BotOAuthAppsSection } from "@/components/account/bot-oauth-apps-section";
import { IdentityAppsSection } from "@/components/account/identity-apps-section";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/apps")({
  component: AppsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "botOAuth.title") }] }),
});

function AppsPage() {
  const { t } = useI18n();
  const { session } = Route.useRouteContext();
  return (
    <SocialAppShell>
      <article className="mx-auto max-w-2xl min-w-0 py-4 sm:py-6">
        <Link to="/developers" className="inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          <ArrowLeft aria-hidden="true" className="size-4" />{t("nav.developers")}
        </Link>
        <BotOAuthAppsSection ownerId={session.data!.user.id} standalone />
        <IdentityAppsSection ownerId={session.data!.user.id} />
        <Link to="/play" search={{}} className="me-4 mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">{t("nav.play")}</Link>
        <a href="/docs/bot-oauth" className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          <BookOpen aria-hidden="true" className="size-4" />{t("developers.reference")}
        </a>
      </article>
    </SocialAppShell>
  );
}
