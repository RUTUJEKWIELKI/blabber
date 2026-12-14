import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Bell, Bookmark, Compass, FileText, Hash, Home, Search, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { BrandWordmark } from "@/components/brand-wordmark";
import { FollowButton } from "@/components/follow-button";
import { ModeToggle } from "@/components/mode-toggle";
import { UserAvatar } from "@/components/user-avatar";
import type { PersonSummary } from "@/lib/person";
import { trpc } from "@/utils/trpc";

export type SocialPage = "home" | "search" | "notifications" | "bookmarks" | "profile" | "explore" | "drafts" | "status";

const destinations = [
  { page: "home", to: "/home", label: "Home", pl: "Główna", icon: Home },
  { page: "explore", to: "/explore", label: "Explore", pl: "Odkrywaj", icon: Compass },
  { page: "search", to: "/search", label: "Search", pl: "Szukaj", icon: Search },
  { page: "notifications", to: "/notifications", label: "Notifications", pl: "Powiadomienia", icon: Bell },
  { page: "bookmarks", to: "/bookmarks", label: "Bookmarks", pl: "Zakładki", icon: Bookmark },
  { page: "drafts", to: "/drafts", label: "Drafts", pl: "Szkice", icon: FileText },
  { page: "profile", to: "/profile", label: "Profile", pl: "Profil", icon: UserRound },
] as const;
function useLanguageLabel() {
  const [lang, setLang] = useState(() => { try { return window.localStorage.getItem("incommon:language") === "pl" ? "pl" : "en"; } catch { return "en"; } });
  useEffect(() => {
    const update = () => { try { setLang(window.localStorage.getItem("incommon:language") === "pl" ? "pl" : "en"); } catch {} };
    window.addEventListener("incommon:preferences", update);
    window.addEventListener("storage", update);
    return () => { window.removeEventListener("incommon:preferences", update); window.removeEventListener("storage", update); };
  }, []);
  return lang;
}

function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

function RightRail() {
  const trendingQuery = useQuery(trpc.post.trendingHashtags.queryOptions({ limit: 8 }));
  const suggestionsQuery = useQuery(trpc.user.suggestions.queryOptions({ limit: 5 }));

  return (
    <aside className="hidden border-l border-border px-6 py-8 xl:col-start-3 xl:row-start-1 xl:block">
      <div className="sticky top-8 space-y-10">
        <section aria-labelledby="rail-trending">
          <h2 id="rail-trending" className="font-display text-lg font-semibold">
            Trending
          </h2>
          {trendingQuery.isPending ? (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
              Loading hashtags...
            </p>
          ) : trendingQuery.isError || !trendingQuery.data?.length ? (
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              No hashtags in the last 7 days. Add one to a post, like #reading.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {trendingQuery.data.map(({ tag, count }) => (
                <li key={tag}>
                  <Link
                    to="/tags/$tag"
                    params={{ tag }}
                    className="flex min-h-11 items-center gap-2 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <Hash className="size-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">{tag}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {count} {count === 1 ? "post" : "posts"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="rail-suggestions">
          <h2 id="rail-suggestions" className="font-display text-lg font-semibold">
            People to follow
          </h2>
          {suggestionsQuery.isPending ? (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
              Loading people...
            </p>
          ) : suggestionsQuery.isError || !suggestionsQuery.data?.length ? (
            <p className="mt-3 text-sm leading-6 text-muted-foreground">
              No suggestions right now. Search for people by name or username.
            </p>
          ) : (
            <ul className="mt-3 space-y-4">
              {(suggestionsQuery.data as unknown as PersonSummary[]).map((person) => (
                <li key={person.id} className="flex min-w-0 items-center gap-3">
                  <Link
                    to="/users/$userId"
                    params={{ userId: person.id }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <UserAvatar name={person.name} image={person.image} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {person.name}
                      </span>
                      {person.username && (
                        <span className="block truncate text-sm text-muted-foreground">
                          @{person.username}
                        </span>
                      )}
                    </span>
                  </Link>
                  <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="text-xs leading-5 text-muted-foreground">
          Press <kbd className="font-sans font-semibold text-foreground">?</kbd> for keyboard
          shortcuts.
        </p>
      </div>
    </aside>
  );
}

export default function SocialAppShell({
  activePage,
  children,
}: {
  activePage: SocialPage;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const unreadQuery = useQuery({
    ...trpc.notification.unreadCount.queryOptions(),
    refetchInterval: 60_000,
  });
  const unreadCount = unreadQuery.data?.count ?? 0;
  const lang = useLanguageLabel();
  const previousUnread = useRef<number | null>(null);
  const pendingG = useRef(false);
  useEffect(() => {
    if (previousUnread.current !== null && unreadCount > previousUnread.current) {
      try {
        if (window.localStorage.getItem("incommon:sound-notifications") === "true") {
          const AudioCtor = window.AudioContext || (window as any).webkitAudioContext;
          if (AudioCtor) { const ctx = new AudioCtor(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); osc.frequency.value = 880; gain.gain.value = 0.04; osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.15); }
        }
      } catch {}
    }
    previousUnread.current = unreadCount;
  }, [unreadCount]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key === "?") {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
      } else if (event.key === "/") {
        event.preventDefault();
        void navigate({ to: "/search" });
      } else if (event.key.toLowerCase() === "n") {
        const composer = document.querySelector<HTMLTextAreaElement>("[data-post-composer]");
        if (composer) {
          event.preventDefault();
          composer.focus();
          composer.scrollIntoView({ block: "center", behavior: "smooth" });
        }
      } else if (event.key === "Escape") {
        setShortcutsOpen(false);
      } else if (pendingG.current) {
        pendingG.current = false;
        const key = event.key.toLowerCase();
        const target = key === "h" ? "/home" : key === "s" ? "/search" : key === "n" ? "/notifications" : key === "p" ? "/profile" : key === "e" ? "/explore" : null;
        if (target) { event.preventDefault(); void navigate({ to: target }); }
      } else if (event.key.toLowerCase() === "g") {
        pendingG.current = true;
        window.setTimeout(() => { pendingG.current = false; }, 1200);
      } else if (event.key.toLowerCase() === "j" || event.key.toLowerCase() === "k") {
        const cards = [...document.querySelectorAll<HTMLElement>("[data-post-card]")];
        if (!cards.length) return;
        event.preventDefault();
        const current = cards.findIndex((card) => card === document.activeElement || card.contains(document.activeElement));
        const next = event.key.toLowerCase() === "j" ? Math.min(current + 1, cards.length - 1) : Math.max(current - 1, 0);
        cards[next < 0 ? 0 : next]?.focus();
        cards[next < 0 ? 0 : next]?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  return (
    <>
    <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-primary focus:px-4 focus:text-primary-foreground">Skip to content</a>
    <div className="mx-auto min-h-svh w-full max-w-360 md:grid md:grid-cols-[5rem_minmax(0,1fr)] md:justify-center lg:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,42rem)_19rem]">
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-card px-2 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:sticky md:top-0 md:col-start-1 md:row-start-1 md:flex md:h-svh md:flex-col md:border-r md:border-t-0 md:bg-transparent md:px-3 md:py-7 lg:px-4">
        <Link
          to="/"
          aria-label="incommon — landing page"
          className="mb-10 hidden min-h-11 w-fit items-center px-3 text-2xl text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex"
        >
          <BrandWordmark />
        </Link>
        <nav aria-label="Primary navigation" className="grid grid-cols-7 gap-0.5 md:flex md:flex-col md:gap-1">
          {destinations.map(({ page, to, label: enLabel, pl, icon: Icon }) => { const label = lang === "pl" ? pl : enLabel;
            const active = activePage === page;
            const showBadge = page === "notifications" && unreadCount > 0;
            return (
              <Link
                key={page}
                to={to}
                aria-current={active ? "page" : undefined}
                aria-label={showBadge ? `${label}, ${unreadCount} unread` : label}
                className={cn(
                  "relative flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-control px-2 text-[0.6875rem] transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-muted md:flex-row md:justify-center md:gap-3 md:px-3 md:text-sm lg:justify-start",
                  active
                    ? "bg-accent font-semibold text-foreground shadow-[inset_2px_0_0_var(--primary)]"
                    : "font-medium text-muted-foreground",
                )}
              >
                <span className="relative">
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  {showBadge && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-2 -right-3 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-bold tabular-nums text-primary-foreground"
                    >
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate text-[0.625rem] md:sr-only lg:not-sr-only lg:text-sm">{label}</span>
              </Link>
            );
          })}
        </nav>
        <button
          type="button"
          onClick={() => setShortcutsOpen(true)}
          className="mt-auto hidden min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex"
        >
          <span aria-hidden="true" className="flex size-5 items-center justify-center font-display text-base font-semibold">
            ?
          </span>
          Shortcuts
        </button>
      </div>

      <div className="min-w-0 px-4 pb-24 sm:px-7 md:col-start-2 md:row-start-1 md:w-full md:max-w-2xl md:justify-self-center md:px-6 md:pb-10 lg:px-8">
        <header className="flex min-h-16 items-center justify-between border-b border-border">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center text-xl text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:hidden"
          >
            <BrandWordmark />
          </Link>
          <div className="ml-auto [&_button]:min-h-11 [&_button]:min-w-11">
            <ModeToggle />
          </div>
        </header>
        <main id="main-content" lang={lang} className="min-w-0" tabIndex={-1}>
          {children}
        </main>
      </div>

      <RightRail />

      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-20 flex items-end justify-center bg-foreground/40 p-4 sm:items-center"
          role="presentation"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-title"
            className="w-full max-w-md rounded-panel border border-border bg-card p-5 shadow-lg sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2 id="shortcuts-title" className="font-display text-xl font-semibold">
                Keyboard shortcuts
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="min-h-11 min-w-11"
                aria-label="Close shortcuts"
                onClick={() => setShortcutsOpen(false)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
            <dl className="mt-4 divide-y divide-border text-sm">
              {[
                ["n", "Write a post (on Home)"],
                ["/", "Go to Search"],
                ["?", "Open or close this help"],
                ["Ctrl + Enter", "Publish from the composer"],
                ["Esc", "Close this help"],
                ["g then h/s/n/p/e", "Go to Home/Search/Notifications/Profile/Explore"],
                ["j / k", "Next / previous post in feed"],
              ].map(([key, description]) => (
                <div key={key} className="flex items-center justify-between gap-4 py-3">
                  <dt>
                    <kbd className="rounded-control border border-control-border bg-muted px-2 py-1 font-sans text-xs font-semibold">
                      {key}
                    </kbd>
                  </dt>
                  <dd className="text-right text-muted-foreground">{description}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
    </>
  );
}
