import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Check, Search, X } from "lucide-react";
import { useRef, useState } from "react";

import { UserAvatar } from "@/components/user-avatar";
import { usePickerSearch } from "@/lib/picker-search";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

export type PickablePost = {
  id: string;
  content: string;
  imageUrl?: string | null;
  author: { name: string; username?: string | null; image?: string | null };
};

function fold(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    // Letters NFD does not decompose (Polish ł above all).
    .replace(/ł/g, "l")
    .replace(/đ/g, "d")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss");
}

/** Case/diacritic-insensitive local filter, exported for tests. */
export function filterPickablePosts(posts: PickablePost[], query: string): PickablePost[] {
  const needle = fold(query);
  if (!needle) return posts;
  return posts.filter((post) =>
    fold(`${post.author.name} ${post.author.username ?? ""} ${post.content}`).includes(needle),
  );
}

/**
 * Picker for bookmarked posts (A11): choose from the saved posts by
 * author/content instead of typing an internal Post ID. Search runs
 * on the server (post.list query) once the user types, so posts
 * beyond the first page are reachable too.
 */
export function BookmarkPostPicker({
  selected,
  onSelect,
  bookmarkedOnly = true,
  enabled = true,
}: {
  selected: PickablePost | null;
  onSelect: (post: PickablePost | null) => void;
  /** Boards pick from all visible posts; bookmarks from saved ones. */
  bookmarkedOnly?: boolean;
  /** False while the containing disclosure is collapsed. */
  enabled?: boolean;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const search = usePickerSearch(query);
  const trimmed = search.query;
  const listRef = useRef<HTMLDivElement>(null);
  const posts = useQuery({
    ...trpc.post.list.queryOptions({
      limit: 50,
      bookmarkedOnly,
      ...(trimmed ? { query: trimmed.slice(0, 100) } : {}),
    }),
    enabled: enabled && !search.waiting,
  });
  const items = filterPickablePosts(
    ((search.waiting ? [] : posts.data?.items ?? []) as unknown as PickablePost[]).filter(Boolean),
    // Server already matched the query; local filter only narrows the
    // un-searched first page while typing feedback is instant.
    posts.isFetching && trimmed ? "" : trimmed,
  );

  if (selected) {
    return (
      <div className="flex min-w-0 items-start gap-3 rounded-xl border border-primary/40 bg-primary/5 px-3 py-2.5">
        <UserAvatar name={selected.author.name} image={selected.author.image} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <Check className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
            <span className="truncate">{selected.author.name}</span>
          </span>
          <span className="mt-0.5 line-clamp-2 block text-sm break-words text-muted-foreground">
            {selected.content}
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 shrink-0 rounded-full font-semibold"
          aria-label={t("common.cancel")}
          onClick={() => onSelect(null)}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <div>
      <label className="block text-sm font-medium">
        {t(bookmarkedOnly ? "bookmarks.pickPost" : "ia.pickPost")}
        <span className="relative mt-1 block">
          <Search
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            value={query}
            maxLength={100}
            onKeyDown={(event) => {if (event.key === "ArrowDown" && items.length) {event.preventDefault();listRef.current?.querySelector<HTMLButtonElement>('[role="option"]')?.focus();}}}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(bookmarkedOnly ? "bookmarks.pickPostSearch" : "ia.pickPostSearch")}
            className="min-h-11 w-full rounded-xl border border-border bg-card pe-3 ps-10 text-base"
          />
        </span>
      </label>
      <div ref={listRef} className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-card" role="listbox" aria-busy={search.waiting || posts.isPending} onKeyDown={(event) => { if (!["ArrowDown","ArrowUp","Home","End"].includes(event.key)) return; const options=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')); if(!options.length)return; event.preventDefault(); const index=options.indexOf(document.activeElement as HTMLButtonElement); const next=event.key==="Home"?0:event.key==="End"?options.length-1:event.key==="ArrowDown"?Math.min(index+1,options.length-1):Math.max(index-1,0);options[next]?.focus(); }} aria-label={t(bookmarkedOnly ? "bookmarks.pickPost" : "ia.pickPost")}>
        {search.waiting || posts.isPending ? (
          <p className="px-3 py-4 text-sm text-muted-foreground" role="status">
            {t("common.loading")}
          </p>
        ) : posts.isError ? (
          <p className="px-3 py-4 text-sm text-destructive" role="alert">
            {t("extras.loadError")}
          </p>
        ) : !items.length ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">{t(bookmarkedOnly ? "bookmarks.pickPostEmpty" : "ia.pickPostEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((post) => (
              <li key={post.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => onSelect(post)}
                  className="flex min-h-11 w-full min-w-0 cursor-pointer items-start gap-3 px-3 py-2.5 text-start transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  {post.imageUrl ? (
                    <img src={post.imageUrl} alt="" className="size-10 shrink-0 rounded-[10px] object-cover" />
                  ) : (
                    <UserAvatar name={post.author.name} image={post.author.image} size="sm" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">
                      {post.author.name}
                      {post.author.username && (
                        <span className="font-normal text-muted-foreground"> @{post.author.username}</span>
                      )}
                    </span>
                    <span className="line-clamp-2 block text-sm break-words text-muted-foreground">
                      {post.content}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
