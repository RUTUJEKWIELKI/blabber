import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { pageScroller } from "@/lib/page-scroll";
import { cachedViewer } from "@/lib/viewer-cache";

type Item = { id: string; createdAt: string; author?: { id: string } };
type Position = { id: string; offset: number; top: number };
type Sequence = { ids: string[]; since: string };
type Reading = { sequence: Sequence; position?: Position };

/** A reading session stores IDs and geometry, never a second copy of post data.
 * Intersect the prior sequence with the current authorized response. Don't let
 * pagination, deleted posts, or a recommendation rerank resurrect old cards. */
export function reconcileFeed<T extends Item>(
  fresh: T[], previous: Sequence | undefined, viewer: string, ranked: boolean, deferNew: boolean, newest: string,
) {
  const initial = { posts: fresh, since: newest, held: 0 };
  if (!previous?.ids.length || !fresh.length || (!ranked && !deferNew)) return initial;
  const byId = new Map(fresh.map(post => [post.id, post]));
  const surviving = previous.ids.flatMap(id => {
    const post = byId.get(id);
    return post ? [post] : [];
  });
  if (!surviving.length) return initial;
  const known = new Set(previous.ids);
  const own: T[] = [];
  const rest: T[] = [];
  let held = 0;
  const chronological = fresh.filter(post => {
    if (known.has(post.id)) return true;
    if (deferNew && previous.since && post.createdAt > previous.since) {
      if (post.author?.id !== viewer) {
        held++;
        return false;
      }
      own.push(post);
    } else rest.push(post);
    return true;
  });
  return {
    posts: ranked ? [...own, ...surviving, ...rest] : chronological,
    since: held ? previous.since : newest,
    held,
  };
}

function capture(list: HTMLElement, opened: HTMLElement | null): Position | undefined {
  const scroller = pageScroller();
  const top = scroller instanceof HTMLElement ? scroller.scrollTop : window.scrollY;
  const origin = scroller instanceof HTMLElement ? scroller.getBoundingClientRect().top : 0;
  const height = scroller instanceof HTMLElement ? scroller.clientHeight : window.innerHeight;
  const visible = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return box.bottom > origin + 56 && box.top < origin + height;
  };
  const card = opened && list.contains(opened) && visible(opened) ? opened :
    top > 0 ? Array.from(list.querySelectorAll<HTMLElement>("[data-post-card]")).find(visible) : undefined;
  if (!card?.dataset.postCard) return;
  return { id: card.dataset.postCard, offset: card.getBoundingClientRect().top - origin, top };
}

// Desktop scrolls the middle column, mobile scrolls the document. Correct for
// router restoration, image sizes and content-visibility estimates, but yield
// immediately to the reader instead of fighting their first gesture.
function restore(list: HTMLElement, position: Position) {
  const card = Array.from(list.querySelectorAll<HTMLElement>("[data-post-card]"))
    .find(el => el.dataset.postCard === position.id);
  const align = () => {
    if (!list.isConnected) return;
    const scroller = pageScroller();
    const origin = scroller instanceof HTMLElement ? scroller.getBoundingClientRect().top : 0;
    const top = scroller instanceof HTMLElement ? scroller.scrollTop : window.scrollY;
    const next = card ? top + card.getBoundingClientRect().top - origin - position.offset : position.top;
    if (Math.abs(next - top) > 0.5) scroller.scrollTo({ top: Math.max(0, next), behavior: "instant" });
  };
  align();
  card?.focus({ preventScroll: true });
  let frame = requestAnimationFrame(() => { align(); frame = requestAnimationFrame(align); });
  const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(align);
  observer?.observe(list.closest(".home-stream") ?? list);
  const inputs = ["wheel", "pointerdown", "touchstart", "keydown"];
  const timer = window.setTimeout(stop, 1600);
  function stop() {
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    observer?.disconnect();
    inputs.forEach(type => window.removeEventListener(type, stop, true));
  }
  inputs.forEach(type => window.addEventListener(type, stop, { capture: true, passive: true }));
  return stop;
}

export function useFeedReading<T extends Item>(
  { stream, viewer, fresh, newest, ranked, deferNew, verified }: {
    stream?: string; viewer: string; fresh: T[]; newest: string;
    ranked: boolean; deferNew: boolean; verified: boolean;
  },
) {
  const client = useQueryClient();
  const key = useMemo(() => ["home-reading", viewer, stream] as const, [viewer, stream]);
  // The keyed home feed remounts on every stream or viewer change. Its short
  // lived cache follows QueryClient's own GC and is cleared on sign-out.
  const [resume] = useState(() => stream ? client.getQueryData<Reading>(key) : undefined);
  const [sequence, setSequence] = useState(resume?.sequence);
  const list = useRef<HTMLDivElement>(null);
  const opened = useRef<HTMLElement | null>(null);
  const current = useRef<Sequence | null>(null);
  const result = useMemo(() => reconcileFeed(fresh, sequence, viewer, ranked, deferNew, newest),
    [fresh, sequence, viewer, ranked, deferNew, newest]);
  const hasCards = verified && result.posts.length > 0;
  useLayoutEffect(() => {
    if (!stream || !verified) return;
    const ids = result.posts.map(post => post.id);
    current.current = { ids, since: result.since };
    if (sequence?.since !== result.since || ids.length !== sequence.ids.length ||
        ids.some((id, i) => id !== sequence.ids[i])) setSequence(current.current);
  }, [stream, result, verified, sequence]);
  useLayoutEffect(() => {
    if (!stream || !hasCards || !list.current) return;
    const node = list.current;
    const stop = resume?.position ? restore(node, resume.position) : undefined;
    return () => {
      stop?.();
      if (cachedViewer(client) !== viewer || !current.current) return;
      client.setQueryData<Reading>(key, { sequence: current.current, position: capture(node, opened.current) });
    };
  }, [client, key, stream, viewer, hasCards, resume]);
  return {
    ...result,
    list,
    remember: (target: EventTarget) => {
      opened.current = target instanceof Element ? target.closest<HTMLElement>("[data-post-card]") : null;
    },
    reset: () => { setSequence(undefined); opened.current = null; },
  };
}
