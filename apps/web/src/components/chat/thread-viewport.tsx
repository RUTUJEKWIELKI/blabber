import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { ArrowDown } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { useI18n } from "@/lib/i18n";

type Metrics = { scrollTop: number; viewportHeight: number; following: boolean };

/** A reader at the live edge follows new arrivals. Reading older messages is an
 * explicit pause: neither an incoming message nor a media resize should undo it. */
export function ThreadViewport({ active = true, latestId, confirmedId, wallpaper, onMetrics, onRead, children }: {
  active?: boolean;
  latestId?: string;
  confirmedId?: string;
  wallpaper: string;
  onMetrics: (metrics: Metrics) => void;
  onRead: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const viewport = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const previous = useRef<Metrics | null>(null);
  const lastRead = useRef<string | undefined>(undefined);
  const [following, setFollowing] = useState(true);

  const measure = useCallback((element: HTMLElement) => {
    const next = { scrollTop: element.scrollTop, viewportHeight: element.clientHeight, following: follow.current };
    const last = previous.current;
    if (last && last.following === next.following && last.scrollTop === next.scrollTop && last.viewportHeight === next.viewportHeight) return;
    previous.current = next;
    onMetrics(next);
  }, [onMetrics]);

  const syncPosition = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    if (follow.current) element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
    measure(element);
  }, [measure]);

  // Settings replaces the scroll element, not the reading session. Restore
  // its last position before layout/resize measurements see a fresh element.
  useLayoutEffect(() => {
    if (active && !follow.current && viewport.current && previous.current) {
      viewport.current.scrollTop = previous.current.scrollTop;
    }
  }, [active]);
  useLayoutEffect(syncPosition, [active, latestId, syncPosition]);
  useLayoutEffect(() => {
    if (!viewport.current || !content.current || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(syncPosition);
    observer.observe(viewport.current);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [active, syncPosition]);

  useEffect(() => {
    if (!active) return;
    const acknowledge = () => {
      if (!follow.current || !confirmedId || lastRead.current === confirmedId || document.visibilityState !== "visible") return;
      lastRead.current = confirmedId;
      onRead();
    };
    acknowledge();
    document.addEventListener("visibilitychange", acknowledge);
    return () => document.removeEventListener("visibilitychange", acknowledge);
  }, [active, confirmedId, following, onRead]);

  if (!active) return null;

  return (
    <div className="thread-timeline relative flex min-h-0 flex-1 flex-col">
      <section
        ref={viewport}
        aria-label={t("nav.messages")}
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          // Allow fractional scroll offsets, but not a whole unread line.
          follow.current = element.scrollHeight - element.clientHeight - element.scrollTop <= 4;
          setFollowing(follow.current);
          measure(element);
        }}
        className={cn("min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4", wallpaper)}
      >
        <div ref={content} className="flow-root">{children}</div>
      </section>
      {!following && (
        <Button
          type="button"
          className="absolute end-3 bottom-3 min-h-11 max-w-[90%] rounded-full px-4 font-semibold whitespace-normal shadow-sm"
          onClick={() => {
            follow.current = true;
            setFollowing(true);
            syncPosition();
            viewport.current?.focus({ preventScroll: true });
          }}
        >
          <ArrowDown className="size-4 shrink-0" aria-hidden="true" />
          {t("chat.jumpToLatest")}
        </Button>
      )}
    </div>
  );
}
