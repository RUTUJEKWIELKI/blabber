import { createFileRoute } from "@tanstack/react-router";

import { LivePage } from "@/components/live/live-page";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/live")({
  component: LiveRoute,
  head: () => ({ meta: [{ title: translate(getLanguage(), "live.pageTitle") }] }),
});

function LiveRoute() {
  const { session } = Route.useRouteContext();
  return (
    <>
      <LivePage myId={session.data?.user.id} />
    </>
  );
}
