import { createFileRoute } from "@tanstack/react-router";

import { MediaCenter } from "@/components/beta5/media-center";
import { Images } from "lucide-react";
import { CreatorDeskHeader } from "@/components/creator-desk";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/_auth/media")({
  component: MediaPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "beta5.titleMedia") }] }),
});

function MediaPage() {
  const { t } = useI18n();
  return (
    <SocialAppShell activePage="media">
      <section className="creator-desk">
        <CreatorDeskHeader icon={Images} title={t("beta5.mediaTitle")} description={t("beta5.mediaSubtitle")} />
        <div className="mt-6">
          <MediaCenter />
        </div>
      </section>
    </SocialAppShell>
  );
}
