import { ArrowUpRight, Globe } from "lucide-react";
import { useId } from "react";

type LinkCardProps = {
  href: string;
  title?: string | null;
  description?: string | null;
};

function destinationFor(value: string) {
  try {
    const url = new URL(value.trim());
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * A preview uses already stored text only. Author-supplied link thumbnails
 * must not make a viewer contact an external site merely by reading a post.
 */
export function PostLinkCard({ href, title, description }: LinkCardProps) {
  const titleId = useId();
  const hostId = useId();
  const summaryId = useId();
  const url = destinationFor(href);
  if (!url) return null;
  const label = title?.trim();
  const path = url.pathname !== "/" ? url.pathname : null;
  const summary = description?.trim();
  const secondary = label || path;
  return (
    <a
      href={url.href}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      referrerPolicy="no-referrer"
      aria-labelledby={secondary ? `${titleId} ${hostId}` : hostId}
      aria-describedby={summary ? summaryId : undefined}
      className="group/post-link mt-2.5 grid min-h-11 min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl border border-border bg-background px-2.5 py-2.5 transition-colors hover:border-primary/40 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none sm:gap-3 sm:px-3"
    >
      <Globe aria-hidden="true" className="size-9 self-start rounded-lg border border-border bg-muted p-2 text-primary-text sm:size-10" strokeWidth={1.7} />
      <section className="min-w-0">
        <p id={hostId} dir="ltr" className="text-start text-xs leading-4 font-medium text-primary-text wrap-anywhere">{url.host}</p>
        {secondary && <p id={titleId} dir={label ? "auto" : "ltr"} className="mt-0.5 line-clamp-2 text-sm leading-5 font-semibold text-foreground wrap-anywhere">{secondary}</p>}
        {summary && <p id={summaryId} dir="auto" className="mt-0.5 line-clamp-2 text-sm leading-5 text-muted-foreground wrap-anywhere">{summary}</p>}
      </section>
      <ArrowUpRight aria-hidden="true" className="size-4 shrink-0 self-start text-muted-foreground group-hover/post-link:text-primary-text" />
    </a>
  );
}
