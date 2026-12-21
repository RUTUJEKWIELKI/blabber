import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ShieldAlert } from "lucide-react";
import { useId, useState, useSyncExternalStore } from "react";

import { formatDate } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { privateTokenNoticeCopy } from "@/lib/i18n/private-token-notices";
import { cachedViewer, subscribeViewer } from "@/lib/viewer-cache";
import { trpc } from "@/utils/trpc";

const PROVIDERS = { github: "GitHub", gitlab: "GitLab", npm: "npm" } as const;

export function safeIncidentReference(value: string | null): string | null {
  // Defense in depth: no repo URLs, labels, or secrets from an unexpected
  // response. This reference is display-only, never an href or DOM id.
  return value && /^(?:commit:[a-f0-9]{40}|alert:[1-9][0-9]{0,13})(?![\s\S])/.test(value) ? value : null;
}

export function PrivateTokenNotices({ userId }: { userId: string }) {
  const cache = useQueryClient();
  const activeViewer = useSyncExternalStore(subscribeViewer, () => cachedViewer(cache));
  const isOwner = activeViewer === userId;
  const { language } = useI18n();
  const [heading, guidance, personal, oauth, dm, manual, developerSettings] = privateTokenNoticeCopy[language];
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const incidents = useQuery({
    ...trpc.account.botTokenIncidents.queryOptions({ userId }),
    enabled: isOwner,
    placeholderData: undefined,
    gcTime: 0,
    refetchOnWindowFocus: "always",
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  // Even an already mounted observer must not retain the old owner's alerts
  // while a session change is being propagated through the route.
  if (!isOwner || incidents.isError || !incidents.data?.items.length) return null;
  const labels = { personal, oauth, dm };
  return (
    <section className="mb-3 min-w-0 rounded-xl border border-border bg-card">
      <button type="button" aria-expanded={open} aria-controls={panelId}
        onClick={() => setOpen(value => !value)}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-start text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">
        <ShieldAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
        {heading}
        <ChevronDown aria-hidden="true" className={open ? "ms-auto size-4 shrink-0 rotate-180" : "ms-auto size-4 shrink-0"} />
      </button>
      <section id={panelId} aria-label={heading} hidden={!open} className="border-t border-border px-4 py-3 text-sm">
        {open && <>
          <p className="max-w-prose leading-relaxed">{guidance}</p>
          <a href="/developers" className="inline-flex min-h-11 items-center font-semibold text-primary-text underline underline-offset-4">{developerSettings}</a>
          <ul className="divide-y divide-border border-t border-border">
            {incidents.data.items.map(item => {
              const reference = safeIncidentReference(item.reference);
              return (
                <li key={item.id} className="min-w-0 space-y-1 py-3 [overflow-wrap:anywhere]">
                  <h3 className="font-semibold">{labels[item.kind]}</h3>
                  <p className="text-xs text-muted-foreground">
                    {item.source === "manual" ? manual : PROVIDERS[item.source]} ·{" "}
                    <time dateTime={item.createdAt}>{formatDate(item.createdAt, language)}</time>
                  </p>
                  {reference && <code dir="ltr" translate="no" className="block text-xs">{reference}</code>}
                </li>
              );
            })}
          </ul>
        </>}
      </section>
    </section>
  );
}
