import { ArrowUpRight, Globe } from "lucide-react";
import { useId } from "react";

type LinkCardProps = {
  href: string;
  title?: string | null;
  description?: string | null;
};

export function destinationFor(value: string) {
  try {
    const url = new URL(value.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Local artwork, not a favicon, site screenshot, tracking pixel or a
 * statement of trust. Author-supplied image URLs are deliberately not used.
 */
export function LinkPreviewArtwork({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`relative isolate flex shrink-0 items-center justify-center overflow-hidden rounded-[11px] border border-border bg-muted/55 ${className}`}
      data-link-art=""
    >
      <span className="pointer-events-none absolute -end-4 -top-5 size-16 rounded-full border border-primary/20" />
      <span className="pointer-events-none absolute -bottom-5 -start-5 size-14 rounded-full border border-primary/15" />
      <span className="relative grid h-[72%] max-h-12 w-[72%] max-w-12 place-items-center rounded-[6px] border border-border bg-card pt-1.5 text-primary-text shadow-sm">
        <span className="absolute inset-x-0 top-0 flex h-2.5 items-center gap-[3px] border-b border-border bg-primary/5 px-1.5" >
          <span className="size-[3px] rounded-full bg-primary/50" />
          <span className="size-[3px] rounded-full bg-primary/35" />
          <span className="size-[3px] rounded-full bg-primary/20" />
        </span>
        <Globe className="size-4 sm:size-[18px]" strokeWidth={1.7} />
      </span>
    </span>
  );
}

/**
 * A preview uses already stored text only. Author-supplied link thumbnails
 * must not make a viewer contact an external site merely by reading a post.
 * The card therefore uses deterministic local artwork even when a remote
 * thumbnail URL was supplied. There is no request or pending download.
 */
export function PostLinkCard({ href, title, description }: LinkCardProps) {
  const titleId = useId();
  const hostId = useId();
  const summaryId = useId();
  const url = destinationFor(href);
  if (!url) return null;
  const path = url.pathname !== "/" ? url.pathname : null;
  const storedTitle = title?.trim();
  // A destination-looking title should not repeat the host or surface the
  // query/fragment of an otherwise bare link.
  const label = storedTitle && ![url.host, url.hostname, url.href].includes(storedTitle) ? storedTitle : undefined;
  const headline = label || path;
  const storedSummary = description?.trim();
  const summary = storedSummary && ![headline, url.host, url.hostname, url.href, path].includes(storedSummary)
    ? storedSummary : undefined;
  const detailed = !!(headline || summary);

  return (
    <a
      href={url.href}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      referrerPolicy="no-referrer"
      aria-labelledby={headline ? `${titleId} ${hostId}` : hostId}
      aria-describedby={summary ? summaryId : undefined}
      className="group/post-link mt-3 grid min-h-11 min-w-0 max-w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[14px] border border-border bg-card p-2.5 transition-colors hover:border-primary/45 hover:bg-muted/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none sm:gap-3 sm:p-3"
      data-link-card={detailed ? "rich" : "destination"}
    >
      <LinkPreviewArtwork className={detailed ? "size-14 self-start sm:size-[68px]" : "size-11 sm:size-12"} />
      <div className="min-w-0 py-0.5">
        <p id={hostId} dir="ltr" className={`w-full wrap-anywhere text-start ${headline ? "text-xs font-medium leading-4 text-primary-text" : "text-[15px] font-semibold leading-5 text-foreground"}`}>
          {url.host}
        </p>
        {headline && (
          <p id={titleId} dir={label ? "auto" : "ltr"} className="mt-1 line-clamp-2 text-[15px] font-semibold leading-[1.35] text-foreground wrap-anywhere">
            {headline}
          </p>
        )}
        {summary && (
          <p id={summaryId} dir="auto" className="mt-1 line-clamp-2 text-[13px] leading-[1.45] text-muted-foreground wrap-anywhere">
            {summary}
          </p>
        )}
      </div>
      <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center self-start rounded-full border border-transparent text-muted-foreground transition-colors group-hover/post-link:border-border group-hover/post-link:bg-card group-hover/post-link:text-primary-text motion-reduce:transition-none sm:size-8">
        <ArrowUpRight className="size-4" strokeWidth={1.8} />
      </span>
    </a>
  );
}
