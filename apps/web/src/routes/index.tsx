import { Stack } from "@astryxdesign/core/Stack";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";

import { BetaSection } from "@/components/beta7/beta-section";
import type { LandingAccess } from "@/components/landing/landing-actions";
import { LandingBuilders } from "@/components/landing/landing-builders";
import { LandingFooter } from "@/components/landing/landing-footer";
import { LandingHeader } from "@/components/landing/landing-header";
import { LandingHero } from "@/components/landing/landing-hero";
import { LandingStory } from "@/components/landing-story";
import { useTheme } from "@/components/theme-provider";
import { authClient } from "@/lib/auth-client";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { serverOrigin } from "@/lib/share";
import { DEFAULT_OG_IMAGE_PATH } from "@/lib/social-image";
import { trpc } from "@/utils/trpc";

import "@/components/landing/product-landing.css";

export function landingHead() {
  const language = getLanguage();
  const title = translate(language, "meta.title");
  const description = translate(language, "meta.landingDescription");
  const image = `${serverOrigin()}${DEFAULT_OG_IMAGE_PATH}`;
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "incommon" },
      { property: "og:image", content: image },
      { property: "og:image:type", content: "image/png" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: "incommon" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: image },
    ],
  };
}

export const Route = createFileRoute("/")({
  component: LandingPage,
  head: landingHead,
});

function useLandingAccess(): LandingAccess {
  const { data: session, isPending } = authClient.useSession();
  const config = useQuery(trpc.beta.config.queryOptions());

  if (isPending) return "pending";
  if (session) return "member";
  if (config.isError) return "unknown";
  if (config.data?.inviteOnly === true) return "invite";
  if (config.data?.inviteOnly === false) return "open";
  return "unknown";
}

function LandingPage() {
  const { t, language } = useI18n();
  const access = useLandingAccess();
  const { theme } = useTheme();
  const landingTheme = theme === "light" || theme === "dark" ? theme : "system";

  // The router scrolls to fragments on arrival from Help or Changelog,
  // but unlike same-page anchor navigation it leaves focus on the body.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash || document.activeElement !== document.body) return;
    const target = document.getElementById(hash);
    if (target?.matches("#tresc, #tresc [tabindex='-1'][id]")) {
      target.focus({ preventScroll: true });
    }
  }, []);

  return (
    <Stack
      className="landing-page product-landing min-h-svh [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ring"
      data-landing-theme={landingTheme}
    >
      <a
        lang={language}
        href="#tresc"
        className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-(--layer-overlay) focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-foreground focus:px-4 focus:text-background"
      >
        {t("nav.skipToContent")}
      </a>
      <LandingHeader access={access} onLanding />
      <main id="tresc" tabIndex={-1} lang={language}>
        <LandingHero access={access} />
        <div className="landing-frame product-content">
          <LandingStory />
          <LandingBuilders />
          <BetaSection access={access} />
        </div>
      </main>
      <LandingFooter access={access} onLanding />
    </Stack>
  );
}
