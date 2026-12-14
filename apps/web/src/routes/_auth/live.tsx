import { createFileRoute } from "@tanstack/react-router";

import { LivePage } from "@/components/live/live-page";
import SocialAppShell from "@/components/social-app-shell";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/live")({
  component: LiveRoute,
  head: () => ({ meta: [{ title: translate(getLanguage(), "live.pageTitle") }] }),
});

function LiveRoute() {
  const { session } = Route.useRouteContext();
  return (
    <SocialAppShell activePage="messages">
      <LivePage myId={session.data?.user.id} />
    </SocialAppShell>
  );
}
