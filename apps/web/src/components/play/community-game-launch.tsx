import { externalGameDestination } from "@blabber/auth/external-game";
import { Button, buttonVariants } from "@blabber/ui/components/button";
import { ModalOverlay } from "@blabber/ui/components/overlay";
import { ArrowUpRight, Globe } from "lucide-react";
import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { ENV } from "@/env";
import { confirmedGameLinkRel, registerConfirmedGameLink } from "@/lib/confirmed-game-link";
import { useI18n } from "@/lib/i18n";
import { communityGamesCopy } from "@/lib/i18n/community-games";
import { getServerOrigin } from "@/lib/server-url";
import { trpcClient } from "@/utils/trpc";

export const gameDestination = (raw: string) => externalGameDestination(raw, [
  ...(typeof window === "undefined" ? [] : [window.location.origin]), getServerOrigin(), ENV.VITE_NEON_AUTH_URL ?? "",
]);

const LINK_VALID_FOR_MS = 15_000;
type LaunchState =
  | { kind: "idle" | "checking" | "unavailable" | "failed" | "limited" | "expired" }
  | { kind: "ready"; url: string; validUntil: number };

function OutboundGameLink({ url, onActivate, focus, register }: {
  url: string; onActivate?: (event: MouseEvent<HTMLAnchorElement>) => void;
  focus?: boolean; register?: (link: HTMLAnchorElement | null) => void;
}) {
  const { language } = useI18n();
  const copy = communityGamesCopy(language);
  const linkRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => { if (focus) linkRef.current?.focus(); }, [focus]);
  return <a ref={link => { linkRef.current = link; registerConfirmedGameLink(link); register?.(link); }}
    href={url} target="_blank" rel={confirmedGameLinkRel} referrerPolicy="no-referrer"
    onClick={onActivate} onAuxClick={onActivate} className={buttonVariants()}>
    {copy.continue}<ArrowUpRight aria-hidden="true" />
  </a>;
}

function LaunchControls({ title, host, url, open, onOpen, onClose, message, action }: {
  title: string; host: string; url?: string; open: boolean; onOpen: () => void; onClose: () => void;
  message?: ReactNode; action: ReactNode;
}) {
  const { t, language } = useI18n();
  const copy = communityGamesCopy(language);
  const titleId = useId();
  return (
    <>
      <footer className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"><Globe aria-hidden="true" className="size-4 shrink-0" /><bdi dir="ltr" className="break-all">{host}</bdi></p>
        <Button type="button" variant="outline" aria-haspopup="dialog" aria-label={`${copy.visit}: ${title}`} onClick={onOpen}>{copy.visit}<ArrowUpRight aria-hidden="true" /></Button>
      </footer>
      <ModalOverlay open={open} onClose={onClose} aria-labelledby={titleId} sheet className="grid w-full max-w-md gap-4 rounded-panel border border-border bg-card p-5 text-foreground">
        <h2 id={titleId} className="text-xl font-semibold">{copy.leave}</h2>
        <p className="text-sm leading-6">{copy.warning}</p>
        <p dir="ltr" className="break-all rounded-control bg-muted p-3 font-mono text-sm"><strong>{host}</strong>{url && <><br />{url}</>}</p>
        {message}
        <footer className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" data-overlay-autofocus onClick={onClose}>{t("common.cancel")}</Button>
          {action}
        </footer>
      </ModalOverlay>
    </>
  );
}

// Staff can review a pending destination. This preview does not grant catalog
// approval; member launches must instead go through prepareLaunch below.
export function CommunityGameLaunch({ title, url, host }: { title: string; url: string; host: string }) {
  const { language } = useI18n();
  const [open, setOpen] = useState(false);
  const destination = gameDestination(url);
  if (!destination || destination.host !== host) return <p className="text-sm text-muted-foreground">{communityGamesCopy(language).blocked}</p>;
  return <LaunchControls title={title} host={host} url={destination.url} open={open}
    onOpen={() => setOpen(true)} onClose={() => setOpen(false)} action={<OutboundGameLink url={destination.url} />} />;
}

export function MemberGameLaunch(props: { id: string; title: string; host: string }) {
  return <FreshLaunch key={JSON.stringify([props.id, props.host])} {...props} />;
}

function FreshLaunch({ id, title, host }: { id: string; title: string; host: string }) {
  const { t, language } = useI18n();
  const copy = communityGamesCopy(language);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<LaunchState>({ kind: "idle" });
  const request = useRef<AbortController | null>(null);
  const verifyRef = useRef<HTMLButtonElement>(null);
  const [focusLink, setFocusLink] = useState(false);
  const outboundRef = useRef<HTMLAnchorElement>(null);
  const refocusCheck = useRef(false);

  function cancelRequest() {
    request.current?.abort();
    request.current = null;
  }

  useEffect(() => () => cancelRequest(), []);
  useEffect(() => {
    if (state.kind !== "ready") return;
    const expire = () => {
      if (Date.now() >= state.validUntil) {
        refocusCheck.current = document.activeElement === outboundRef.current;
        setState(current => current === state ? { kind: "expired" } : current);
      }
    };
    const timer = window.setTimeout(expire, Math.max(0, state.validUntil - Date.now()));
    document.addEventListener("visibilitychange", expire);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [state]);
  useEffect(() => {
    if (state.kind === "expired" && refocusCheck.current) {
      refocusCheck.current = false;
      verifyRef.current?.focus();
    }
  }, [state.kind]);

  function close() {
    cancelRequest();
    setOpen(false);
    setFocusLink(false);
    setState({ kind: "idle" });
  }

  async function check() {
    if (request.current || state.kind === "unavailable") return;
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: "checking" });
    try {
      const result = await trpcClient.communityGames.prepareLaunch.mutate({ id }, { signal: controller.signal });
      if (request.current !== controller || controller.signal.aborted) return;
      const destination = gameDestination(result.url);
      if (!destination || destination.url !== result.url || destination.host !== result.host || result.host !== host) {
        setState({ kind: "unavailable" });
        return;
      }
      setFocusLink(document.activeElement === verifyRef.current);
      setState({ kind: "ready", url: destination.url, validUntil: Date.now() + LINK_VALID_FOR_MS });
    } catch (error) {
      if (request.current !== controller || controller.signal.aborted) return;
      const code = (error as {data?: {code?: unknown}} | null)?.data?.code;
      if (code === "NOT_FOUND" || code === "FORBIDDEN" || code === "UNAUTHORIZED") setState({ kind: "unavailable" });
      else if (code === "TOO_MANY_REQUESTS") setState({ kind: "limited" });
      else setState({ kind: "failed" });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const failure = state.kind === "unavailable" ? copy.blocked : state.kind === "failed" ? copy.failed : state.kind === "limited" ? copy.checkLimited : null;
  const isExpired = state.kind === "expired" || (state.kind === "ready" && Date.now() >= state.validUntil);
  const ready = state.kind === "ready" && !isExpired ? state : null;
  return <LaunchControls title={title} host={host} url={ready?.url} open={open}
    onOpen={() => setOpen(true)} onClose={close}
    message={failure ? <p role="alert" className="text-sm text-muted-foreground">{failure}</p>
      : state.kind === "checking" ? <p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>
      : isExpired ? <p role="status" className="text-sm text-muted-foreground">{copy.checkExpired}</p> : null}
    action={ready ? <OutboundGameLink url={ready.url} focus={focusLink} register={link => { outboundRef.current = link; }} onActivate={event => {
      // Timers can be delayed in background tabs. Check again at activation.
      if (Date.now() >= ready.validUntil) {
        event.preventDefault();
        refocusCheck.current = document.activeElement === outboundRef.current;
        setState({ kind: "expired" });
      }
    }} /> : state.kind !== "unavailable" && (
      <Button ref={verifyRef} type="button" aria-disabled={state.kind === "checking"} onClick={() => void check()}>
        {failure || isExpired ? t("common.tryAgain") : copy.checkAvailability}
      </Button>
    )}
  />;
}
