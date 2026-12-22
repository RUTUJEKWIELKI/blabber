import { createFileRoute } from "@tanstack/react-router";

import { IdentityInteraction } from "@/components/account/identity-interaction";
import { translate } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/identity/consent")({
  component: () => <IdentityInteraction step="consent" />,
  head: () => ({ meta: [
    { title: translate(getLanguage(), "botOAuth.identityTitle") },
    { name: "robots", content: "noindex,nofollow" },
    { name: "referrer", content: "no-referrer" },
  ] }),
});
