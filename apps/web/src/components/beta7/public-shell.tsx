import type { ReactNode } from "react";

import { FeedbackDialog } from "./feedback-dialog";
import { LandingFooter } from "@/components/landing/landing-footer";
import { LandingHeader } from "@/components/landing/landing-header";
import { authClient } from "@/lib/auth-client";
import { useI18n } from "@/lib/i18n";

/** Public page frame reusing the landing header/footer (changelog, help). */
export function PublicShell({ children, readingRoom = false }: { children: ReactNode; readingRoom?: boolean }) {
  const { t, language } = useI18n();
  const { data: session, isPending } = authClient.useSession();
  const access = isPending ? "pending" : session ? "member" : "unknown";
  return (
    <div
      lang={language}
      className="min-h-svh bg-background text-foreground [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-2 [&_:focus-visible]:outline-ring"
    >
      <a
        href="#tresc"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-(--layer-overlay) focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-primary focus:px-4 focus:text-primary-foreground"
      >
        {t("nav.skipToContent")}
      </a>
      <LandingHeader access={access} />
      <main id="tresc" className={`mx-auto w-full sm:px-8 ${readingRoom ? "max-w-6xl px-4 py-8 sm:py-14" : "max-w-3xl px-5 py-12 sm:py-16"}`}>
        {children}
        {session && <footer className="mt-6 border-t border-border pt-3"><FeedbackDialog /></footer>}
      </main>
      <LandingFooter access={access} />
    </div>
  );
}
