import { OverlayPortal } from "@blabber/ui/components/overlay";
import { ArrowLeft, ArrowUpRight, ExternalLink, LoaderCircle, ShieldCheck, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { isConfirmedGameLink } from "@/lib/confirmed-game-link";
import { useI18n } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
import { trpcClient } from "@/utils/trpc";
import { destinationFor, LinkPreviewArtwork } from "./post-link-card";

type Page = Awaited<ReturnType<typeof trpcClient.social.readPage.mutate>>;

export function ExternalLinks() {
  const [url, setUrl] = useState<URL>();
  useEffect(() => {
    function intercept(event: MouseEvent) {
      if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("download") || isConfirmedGameLink(link)) return;
      let target: URL;
      try { target = new URL(link.href, location.href); } catch { return; }
      if (!["https:", "http:"].includes(target.protocol) || target.origin === location.origin) return;
      event.preventDefault();
      event.stopPropagation();
      target.username = target.password = "";
      setUrl(target);
    }
    document.addEventListener("click", intercept, true);
    document.addEventListener("auxclick", intercept, true);
    return () => {
      document.removeEventListener("click", intercept, true);
      document.removeEventListener("auxclick", intercept, true);
    };
  }, []);
  return url ? <LinkDialog key={url.href} initial={url} close={() => setUrl(undefined)} /> : null;
}

/** Present the complete destination as text, accentuating the host without repeating it. */
function Destination({ url }: { url: URL }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-[14px] border border-border bg-card p-3">
      <LinkPreviewArtwork className="size-12 sm:size-14" />
      <p dir="ltr" className="min-w-0 flex-1 text-start text-[13px] leading-5 text-muted-foreground wrap-anywhere">
        <span>{url.protocol}//</span>
        <strong className="font-semibold text-foreground">{url.host}</strong>
        <span>{url.pathname}{url.search}{url.hash}</span>
      </p>
    </div>
  );
}

function LinkDialog({ initial, close }: { initial: URL; close: () => void }) {
  const { t } = useI18n();
  const dialog = useModal(true, close);
  const titleId = useId();
  const [history, setHistory] = useState<{url: URL; page: Page}[]>([]);
  const [pending, setPending] = useState<URL>();
  const [failed, setFailed] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const current = history.at(-1);
  const url = current?.url ?? initial;
  const content = useRef<HTMLElement>(null);
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => { reading.current?.abort(); }, []);

  async function read(target: URL) {
    // The private reader is only requested after an explicit HTTPS selection.
    // Prevent duplicate pending clicks without relying on a React render.
    if (reading.current || target.protocol !== "https:" || target.username || target.password) return;
    const controller = new AbortController();
    reading.current = controller;
    setPending(target);
    setFailed(false);
    try {
      const address = new URL(target);
      address.hash = "";
      const page = await trpcClient.social.readPage.mutate({url: address.href}, {signal: controller.signal});
      if (controller.signal.aborted) return;
      if (!page.image && !page.blocks.length) throw Error();
      setImageFailed(false);
      setHistory(items => [...items.slice(-5), {url: target, page}]);
      content.current?.scrollTo(0, 0);
    } catch { if (!controller.signal.aborted) setFailed(true); }
    finally {
      if (reading.current === controller) reading.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }
  function direct() {
    window.open(url.href, "_blank", "noopener,noreferrer");
    close();
  }
  function back() {
    setHistory(items => items.slice(0,-1));
    setFailed(false);
    setImageFailed(false);
    content.current?.scrollTo(0,0);
  }
  const snapshot = current?.page.image;
  const canShowSnapshot = !!snapshot && snapshot.length <= 2_000_004 && snapshot.startsWith("/9j/") && !imageFailed;

  return (
    <OverlayPortal>
      <section className="fixed inset-0 z-(--layer-overlay) grid place-items-center bg-black/45 p-3 backdrop-blur-sm sm:p-5" onClick={close}>
        <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}
          className={`flex max-h-[calc(100dvh-1.5rem)] w-full min-w-0 flex-col overflow-hidden rounded-panel border border-border bg-card shadow-(--shadow-dialog) sm:max-h-[90dvh] ${current ? "max-w-3xl" : "max-w-md"}`}
          onClick={event => event.stopPropagation()} data-external-link-dialog="">
          <header className="flex shrink-0 items-center gap-2.5 border-b border-border p-3 sm:gap-3 sm:p-4">
            {current ? <button type="button" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-control text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50" disabled={!!pending}
              aria-label={t("reader.back")} onClick={back}>
              <ArrowLeft aria-hidden="true" className="size-5 rtl:rotate-180" /></button> : null}
            <h2 id={titleId} className="min-w-0 flex-1 text-base font-semibold leading-6 wrap-anywhere sm:text-lg">{current ? <bdi dir="ltr">{url.host}</bdi> : t("reader.title")}</h2>
            <button type="button" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={close} aria-label={t("common.close")}><X aria-hidden="true" className="size-5" /></button>
          </header>

          <article ref={content} aria-busy={!!pending} className="min-h-0 overflow-y-auto overscroll-contain p-3 wrap-anywhere sm:p-5">
            <Destination url={url} />
            {current ? (
              <>
                <div className="mt-4 flex min-w-0 items-center gap-2 text-sm font-semibold text-primary-text">
                  <ShieldCheck aria-hidden="true" className="size-4 shrink-0" />
                  <span>{t("reader.private")}</span>
                </div>
                {canShowSnapshot ? (
                  <figure className="mt-3 overflow-hidden rounded-[14px] border border-border bg-muted/40">
                    <img className="block h-auto w-full bg-card" width={1100} height={900}
                      alt={current.page.title} src={`data:image/jpeg;base64,${snapshot}`} decoding="async" onError={() => setImageFailed(true)} />
                    <figcaption className="border-t border-border px-3 py-2 text-xs leading-5 text-muted-foreground">{t("reader.snapshot")}</figcaption>
                  </figure>
                ) : <p className="mt-3 rounded-control border border-dashed border-border bg-muted/35 px-3 py-2.5 text-sm leading-5 text-muted-foreground">{t("reader.textOnly")}</p>}
                <h3 dir="auto" className="mb-4 mt-5 text-xl leading-snug font-semibold sm:text-2xl">{current.page.title}</h3>
                <div className="space-y-3">
                  {current.page.blocks.map(({kind,text,href},i) => {
                    const target = href ? destinationFor(href) : null;
                    return target?.protocol === "https:" ?
                      <button type="button" disabled={!!pending} className="flex min-h-11 w-full min-w-0 cursor-pointer items-start gap-2 rounded-control border border-border bg-card px-3 py-2 text-start hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50" key={i} title={target.href} onClick={() => void read(target)}>
                        <span className="min-w-0 flex-1">
                          <span dir="auto" className="block text-sm font-medium leading-5 text-primary-text wrap-anywhere">{text}</span>
                          <bdi dir="ltr" className="block text-xs leading-4 text-muted-foreground wrap-anywhere">{target.host}</bdi>
                        </span>
                        <ArrowUpRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      </button>
                      : kind.startsWith("h") ? <h4 key={i} dir="auto" className="pt-2 text-lg font-semibold leading-snug">{text}</h4>
                      : <p key={i} dir="auto" className="text-sm leading-7 text-foreground sm:text-base">{text}</p>;
                  })}
                </div>
              </>
            ) : (
              <div className="mt-3 rounded-[14px] border border-border bg-muted/30 p-3">
                <button type="button" disabled={!!pending || url.protocol !== "https:"} onClick={() => void read(url)}
                  className="flex min-h-12 w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-control bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none">
                  <ShieldCheck aria-hidden="true" className="size-5 shrink-0" /><span>{t("reader.private")}</span>
                </button>
                <p className="mt-2 text-[13px] leading-5 text-muted-foreground">{t("reader.info")}</p>
              </div>
            )}
          </article>

          <footer className="shrink-0 border-t border-border p-3 sm:p-4">
            {pending && <p role="status" className="mb-3 flex min-w-0 items-start gap-2 rounded-control bg-muted/45 px-3 py-2 text-sm leading-5">
              <LoaderCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 animate-spin text-primary-text motion-reduce:animate-none" />
              <span className="min-w-0 wrap-anywhere">{t("common.loading")} <bdi dir="ltr">{pending.host}</bdi></span>
            </p>}
            {failed && <p role="alert" className="mb-3 rounded-control border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm leading-5 text-destructive">{t("reader.error")}</p>}
            <button type="button" className="flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-center gap-2 rounded-control border border-border bg-card px-3 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none" onClick={direct}>
              <ExternalLink aria-hidden="true" className="size-4 shrink-0" /><span>{t("reader.direct")}</span>
            </button>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">{t("reader.warning")}</p>
            {!current && <button type="button" className="mt-1 min-h-11 w-full cursor-pointer rounded-control text-sm font-medium text-muted-foreground hover:bg-muted/35 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" onClick={close}>{t("common.cancel")}</button>}
          </footer>
        </div>
      </section>
    </OverlayPortal>
  );
}
