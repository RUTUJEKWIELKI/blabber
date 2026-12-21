import { externalGameDestination } from "@blabber/auth/external-game";
import { Button, buttonVariants } from "@blabber/ui/components/button";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { ArrowUpRight, Globe } from "lucide-react";
import { useId, useState } from "react";

import { ENV } from "@/env";
import { confirmedGameLinkRel, registerConfirmedGameLink } from "@/lib/confirmed-game-link";
import { useI18n } from "@/lib/i18n";
import { communityGamesCopy } from "@/lib/i18n/community-games";
import { getServerOrigin } from "@/lib/server-url";

export const gameDestination = (raw: string) => externalGameDestination(raw, [
  ...(typeof window === "undefined" ? [] : [window.location.origin]), getServerOrigin(), ENV.VITE_NEON_AUTH_URL ?? "",
]);

export function CommunityGameLaunch({ title, url, host }: { title: string; url: string; host: string }) {
  const { t, language } = useI18n();
  const copy = communityGamesCopy(language);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const destination = gameDestination(url);
  if (!destination || destination.host !== host) return <p className="text-sm text-muted-foreground">{copy.blocked}</p>;

  return (
    <>
      <footer className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"><Globe aria-hidden="true" className="size-4 shrink-0" /><bdi dir="ltr" className="break-all">{destination.host}</bdi></p>
        <Button type="button" variant="outline" aria-haspopup="dialog" aria-label={`${copy.visit}: ${title}`} onClick={() => setOpen(true)}>{copy.visit}<ArrowUpRight aria-hidden="true" /></Button>
      </footer>
      <ModalOverlay open={open} onClose={() => setOpen(false)} aria-labelledby={titleId} sheet className="grid w-full max-w-md gap-4 rounded-panel border border-border bg-card p-5 text-foreground">
        <h2 id={titleId} className="text-xl font-semibold">{copy.leave}</h2>
        <p className="text-sm leading-6">{copy.warning}</p>
        <p dir="ltr" className="break-all rounded-control bg-muted p-3 font-mono text-sm"><strong>{destination.host}</strong><br />{destination.url}</p>
        <footer className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" data-overlay-autofocus onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
          <a ref={registerConfirmedGameLink} href={destination.url} target="_blank" rel={confirmedGameLinkRel} referrerPolicy="no-referrer" className={buttonVariants()}>{copy.continue}<ArrowUpRight aria-hidden="true" /></a>
        </footer>
      </ModalOverlay>
    </>
  );
}
