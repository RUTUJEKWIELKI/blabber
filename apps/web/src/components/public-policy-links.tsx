import { Link } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { legalUiCopy } from "@/lib/i18n/legal-ui";
import { compareHeading } from "@/lib/i18n/compare-heading";

/** Draft policies remain informational until an explicitly approved publication release. */
export function PublicPolicyLinks({ includeCompare = false, className = "" }: { includeCompare?: boolean; className?: string }) {
  const { language } = useI18n();
  const copy = legalUiCopy(language);
  const links = [
    { to: "/terms", label: copy.terms },
    { to: "/privacy", label: copy.privacy },
    { to: "/community-guidelines", label: copy.guidelines },
    { to: "/cookies", label: copy.cookies },
    ...(includeCompare ? [{ to: "/compare" as const, label: compareHeading(language).navLabel }] : []),
  ] as const;
  return (
    <nav aria-label={copy.library} className={`flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 ${className}`}>
      {links.map(({ to, label }) => (
        <Link key={to} to={to} className="inline-flex min-h-11 items-center rounded-md text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [overflow-wrap:anywhere]">
          {label}
        </Link>
      ))}
    </nav>
  );
}
