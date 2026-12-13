import { createFileRoute } from "@tanstack/react-router";

import { LandingFooter } from "@/components/landing/landing-footer";
import { LandingHeader } from "@/components/landing/landing-header";
import { FeatureGrid } from "@/components/landing/feature-grid";
import { LandingCta } from "@/components/landing/landing-cta";
import { LandingHero } from "@/components/landing/landing-hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { authClient } from "@/lib/auth-client";
import { serverOrigin } from "@/lib/share";

export function landingHead() {
  const description =
    "Incommon to spokojny mikroblog: załóż konto, pisz krótkie wpisy, odpowiadaj, lajkuj i obserwuj ludzi, których chcesz czytać.";
  return {
    meta: [
      { title: "Incommon | Krótkie wpisy. Prawdziwe rozmowy." },
      { name: "description", content: description },
      { property: "og:title", content: "Incommon | Krótkie wpisy. Prawdziwe rozmowy." },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "incommon" },
      { property: "og:image", content: `${serverOrigin()}/og/default.svg` },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Incommon | Krótkie wpisy. Prawdziwe rozmowy." },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: `${serverOrigin()}/og/default.svg` },
    ],
  };
}

export const Route = createFileRoute("/")({
  component: LandingPage,
  head: landingHead,
});

function LandingPage() {
  const { data: session, isPending } = authClient.useSession();

  return (
    <div lang="pl" className="min-h-svh bg-card text-foreground [font-family:Figtree,sans-serif] [&_section]:scroll-mt-20 [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ring">
      <a
        href="#tresc"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-primary focus:px-4 focus:text-primary-foreground"
      >
        Przejdź do treści
      </a>
      <LandingHeader isSignedIn={Boolean(session)} isPending={isPending} />

      <main id="tresc" lang="pl" className="mx-auto w-full max-w-6xl px-5 sm:px-8">
        <LandingHero isSignedIn={Boolean(session)} isPending={isPending} />
        <FeatureGrid />
        <HowItWorks />
      </main>
      <LandingCta isSignedIn={Boolean(session)} />
      <LandingFooter />
    </div>
  );
}
