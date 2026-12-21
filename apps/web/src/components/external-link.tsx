import { OverlayPortal } from "@blabber/ui/components/overlay";
import { ArrowLeft, ExternalLink, Globe, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isConfirmedGameLink } from "@/lib/confirmed-game-link";
import { useI18n } from "@/lib/i18n";
import { useModal } from "@/lib/use-modal";
import { trpcClient } from "@/utils/trpc";

type Page = Awaited<ReturnType<typeof trpcClient.social.readPage.mutate>>;

export function ExternalLinks() {
  const [url, setUrl] = useState<URL>();
  useEffect(() => {
    function intercept(event: MouseEvent) {
      if (event.defaultPrevented || event.button > 1 || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || link.hasAttribute("download") || isConfirmedGameLink(link)) return;
      const target = new URL(link.href, location.href);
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
  return url ? <LinkDialog initial={url} close={() => setUrl(undefined)} /> : null;
}

function LinkDialog({ initial, close }: { initial: URL; close: () => void }) {
  const { t } = useI18n();
  const dialog = useModal(true, close);
  const [history, setHistory] = useState<{url: URL; page: Page}[]>([]);
  const [pending, setPending] = useState<URL>();
  const [failed, setFailed] = useState(false);
  const current = history.at(-1);
  const url = current?.url ?? initial;
  const content = useRef<HTMLElement>(null);

  async function read(target: URL) {
    setPending(target);
    setFailed(false);
    try {
      const address = new URL(target);
      address.hash = "";
      const page = await trpcClient.social.readPage.mutate({url: address.href});
      if (!page.image && !page.blocks.length) throw Error();
      setHistory(items => [...items.slice(-5), {url: target, page}]);
      content.current?.scrollTo(0, 0);
    } catch { setFailed(true); }
    finally { setPending(undefined); }
  }
  function direct() {
    window.open(url.href, "_blank", "noopener,noreferrer");
    close();
  }
  return (
    <OverlayPortal>
      <section className="fixed inset-0 z-(--layer-overlay) grid place-items-center bg-black/45 p-4 backdrop-blur-sm" onClick={close}>
        <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="external-title"
          className={`flex max-h-[90dvh] w-full min-w-0 flex-col overflow-hidden rounded-panel border border-border bg-card shadow-(--shadow-dialog) ${current ? "max-w-3xl" : "max-w-md"}`}
          onClick={event => event.stopPropagation()}>
          <header className="flex items-center gap-3 border-b border-border p-4">
            {current ? <button className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted" disabled={!!pending}
              aria-label={t("reader.back")} onClick={() => {setHistory(items => items.slice(0,-1)); setFailed(false); content.current?.scrollTo(0,0);}}>
              <ArrowLeft className="size-5" /></button> : <Globe className="size-10 shrink-0 rounded-xl bg-accent p-2 text-primary-text" />}
            <h2 id="external-title" className="min-w-0 flex-1 text-lg font-semibold wrap-anywhere">{current ? url.host : t("reader.title")}</h2>
            <button type="button" className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted" onClick={close} aria-label={t("common.close")}><X className="size-5" /></button>
          </header>
          <article ref={content} className="min-h-0 overflow-y-auto overscroll-contain p-5 wrap-anywhere">
            <p dir="ltr" className="mb-4 rounded-control bg-muted px-3 py-2 text-sm break-all">{url.href}</p>
            {current ? (
              <>
                <p className="flex items-center gap-2 text-sm font-medium text-primary-text"><ShieldCheck className="size-4" />{t("reader.private")}</p>
                {current.page.image ? (
                  <figure className="mt-4">
                    <figcaption className="mb-2 text-sm text-muted-foreground">{t("reader.snapshot")}</figcaption>
                    <img className="w-full rounded-control border border-border" width={1100} height={900}
                      alt={current.page.title} src={`data:image/jpeg;base64,${current.page.image}`} />
                  </figure>
                ) : <p className="mt-2 text-sm text-muted-foreground">{t("reader.textOnly")}</p>}
                <h3 className="my-4 text-2xl font-semibold">{current.page.title}</h3>
                {current.page.blocks.map(({kind,text,href},i) => href ?
                  <button disabled={!!pending} className="mr-3 min-h-11 cursor-pointer text-left text-sm font-medium text-primary-text underline underline-offset-4" key={i} title={href} onClick={() => void read(new URL(href))}>{text} · {new URL(href).host}</button>
                  : kind.startsWith("h") ? <h4 key={i} className="mt-5 mb-2 text-lg font-semibold">{text}</h4>
                  : <p key={i} className="mb-3 leading-7">{text}</p>)}
              </>
            ) : (
              <>
                <button disabled={!!pending || url.protocol !== "https:"} onClick={() => void read(url)}
                  className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-control bg-primary px-3 font-semibold text-primary-foreground disabled:opacity-50">
                  <ShieldCheck className="size-5" />{t("reader.private")}
                </button>
                <p className="mt-2 text-sm leading-5 text-muted-foreground">{t("reader.info")}</p>
              </>
            )}
          </article>
          <footer className="border-t border-border p-5">
            {pending && <p role="status" className="mb-3 truncate text-sm">{t("common.loading")} {pending.host}</p>}
            {failed && <p role="alert" className="mb-3 text-sm text-destructive">{t("reader.error")}</p>}
            <button className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-control border border-border px-3 font-semibold hover:bg-muted" onClick={direct}>
              <ExternalLink className="size-4" />{t("reader.direct")}
            </button>
            <p className="mt-2 text-sm text-muted-foreground">{t("reader.warning")}</p>
            {!current && <button className="mt-2 min-h-11 w-full cursor-pointer text-sm font-medium hover:underline" onClick={close}>{t("common.cancel")}</button>}
          </footer>
        </div>
      </section>
    </OverlayPortal>
  );
}
