import { createFileRoute } from "@tanstack/react-router";

import { PublicShell } from "@/components/beta7/public-shell";
import { PlatformComparison } from "@/components/compare/platform-comparison";
import { useI18n } from "@/lib/i18n";
import { compareHeading } from "@/lib/i18n/compare-heading";
import { getLanguage } from "@/lib/preferences";

export const Route = createFileRoute("/compare")({
  component: ComparePage,
  head: () => ({ meta: [{ title: compareHeading(getLanguage()).title + " · incommon" }] }),
});

function ComparePage() {
  const { language } = useI18n();
  return <PublicShell><PlatformComparison language={language} /></PublicShell>;
}
