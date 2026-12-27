import { createFileRoute } from "@tanstack/react-router";
import { PublicShell } from "@/components/beta7/public-shell";
import { CookiePreferences } from "@/components/cookie-preferences";
import { cookieCopy } from "@/lib/i18n/cookie-copy";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/cookies")({
  component: () => <PublicShell readingRoom><CookiePreferences /></PublicShell>,
  head: () => ({ meta: [{ title: cookieCopy(getLanguage()).title }] }),
});
