import { Shield } from "lucide-react";
import { managedSecurePilot, pilotHomeserver, SECURE_INBOX_PATH } from "@/lib/e2ee/pilot-config";
import { secureInboxCopy } from "@/lib/i18n/secure-inbox";
import type { LanguagePreference } from "@/lib/preferences";

/** Keep the boundary next to its link: it must never label the ordinary conversation list as encrypted. */
export function SecureInboxEntry({ language }: { language: LanguagePreference }) {
  if (!pilotHomeserver()) return null;
  const copy = secureInboxCopy(language);
  return <aside className="mb-3 space-y-1">
    <a href={SECURE_INBOX_PATH} aria-describedby={managedSecurePilot ? "secure-inbox-boundary" : undefined} className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-semibold text-primary-text hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
      <Shield className="size-4 shrink-0" aria-hidden="true" />{copy.title}
    </a>
    {managedSecurePilot && <p id="secure-inbox-boundary" className="px-1 text-sm leading-relaxed text-muted-foreground">{copy.boundary}</p>}
  </aside>;
}
