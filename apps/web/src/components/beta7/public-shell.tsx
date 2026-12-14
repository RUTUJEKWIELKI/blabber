import type { ReactNode } from "react";

import { LandingFooter } from "@/components/landing/landing-footer";
import { LandingHeader } from "@/components/landing/landing-header";
import { authClient } from "@/lib/auth-client";
import { useI18n } from "@/lib/i18n";

/** Public page frame reusing the landing header/footer (changelog, help). */
export function PublicShell({ children }: { children: ReactNode }) {
  const { t, language } = useI18n();
  const { data: session, isPending } = authClient.useSession();
  return (
    <div
      lang={language}
      className="min-h-svh bg-card text-foreground [font-family:Figtree,sans-serif] [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ring"
    >
      <a
        href="#tresc"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-primary focus:px-4 focus:text-primary-foreground"
      >
        {t("nav.skipToContent")}
      </a>
      <LandingHeader isSignedIn={Boolean(session)} isPending={isPending} />
      <main id="tresc" className="mx-auto w-full max-w-3xl px-5 py-12 sm:px-8 sm:py-16">
        {children}
      </main>
      <LandingFooter />
    </div>
  );
}
