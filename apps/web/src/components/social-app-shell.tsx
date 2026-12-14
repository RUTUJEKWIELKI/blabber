import { Button } from "@blabber/ui/components/button";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useModal } from "@/lib/use-modal";
import { cn } from "@blabber/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Activity, Bell, Bookmark, CalendarDays, CalendarRange, CircleEllipsis, CircleHelp, Clapperboard, Compass, FileText, FolderKanban, Hash, Home, Hourglass, Image, LayoutGrid, MapPin, MessageCircle, MessagesSquare, Palette, PenLine, Radio, Rss, Search, Settings, Shield, Sprout, UserRound, Users, UsersRound, X } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { BrandWordmark } from "@/components/brand-wordmark";
// Loaded on first open (Ctrl/Cmd+K), not with every authenticated page.
const CommandPalette = lazy(() =>
  import("@/components/command-palette").then((m) => ({ default: m.CommandPalette })),
);
import { ProfileHoverCard } from "@/components/profile-hover-card";
import { PeopleSkeleton } from "@/components/skeletons";
import { CallHost } from "@/components/chat/call-overlay";
import { chat, pollIntervalMs, useChatEvents, useRealtimeConnected } from "@/components/chat/chat-api";
import { MiniChatHost } from "@/components/chat/mini-chat";
import { getSessionCached } from "@/lib/auth-client";
import { FollowButton } from "@/components/follow-button";
import { ModeToggle } from "@/components/mode-toggle";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import { getOnboardingState, shouldRedirectToOnboarding } from "@/lib/design-v3";
import { playNotificationSound, shouldApplyPersonalizationTheme, syncAccountScope } from "@/lib/preferences";
import { applyPersonalization, clearPersonalizationTheme, msUntilAutoThemeBoundary, orderModules, personalizationThemeFingerprint } from "@/lib/beta5";
import { navPageForPath, type NavPage } from "@/lib/navigation";
import { isTaskViewPath, trendingTags } from "@/lib/feed-ui";
import {
  effectiveShortcutKey,
  resolveGoShortcut,
  shouldIgnoreShortcutEvent,
  SHORTCUT_DESTINATIONS,
} from "@/lib/shortcuts";
import { quietPrefsFromServer, setQuietPrefs } from "@/components/unique/quiet";
import { useTheme } from "@/components/theme-provider";
import { trpc } from "@/utils/trpc";

/**
 * @deprecated The active item is derived from the pathname via
 * lib/navigation (A07); route components no longer need to pass it.
 * Kept as an alias so existing call sites keep compiling.
 */
export type SocialPage = NavPage;

/**
 * Primary destinations. On phones the bottom bar keeps Home, Explore,
 * compose, Notifications, Messages (with badge) and Profile; Search,
 * Bookmarks and Drafts live in the tablet/desktop rail and in the
 * command palette. `mobileHidden` only affects <md layout.
 */
const destinations = [
  { page: "home", to: "/home", label: "nav.homeShort", icon: Home, mobileHidden: false },
  { page: "explore", to: "/explore", label: "nav.explore", icon: Compass, mobileHidden: false },
  { page: "search", to: "/search", label: "nav.search", icon: Search, mobileHidden: true },
  { page: "notifications", to: "/notifications", label: "nav.notifications", icon: Bell, mobileHidden: false },
  { page: "messages", to: "/messages", label: "nav.messages", icon: MessageCircle, mobileHidden: false },
  { page: "bookmarks", to: "/bookmarks", label: "nav.bookmarks", icon: Bookmark, mobileHidden: true },
  { page: "drafts", to: "/drafts", label: "nav.drafts", icon: FileText, mobileHidden: true },
  { page: "profile", to: "/profile", label: "nav.profile", icon: UserRound, mobileHidden: false },
] as const;

/**
 * Secondary destinations behind "More": the expandable section on
 * md+ and the bottom-bar sheet on phones. Every authenticated
 * section has its own item here or in `destinations`, so the active
 * page is always represented (lib/navigation maps route -> page).
 */
const moreDestinations = [
  { page: "live", to: "/live", label: "nav.live", icon: Radio },
  { page: "daily", to: "/daily", label: "nav.daily", icon: CalendarDays },
  { page: "projects", to: "/projects", label: "nav.projects", icon: FolderKanban },
  { page: "friends", to: "/friends", label: "nav.friends", icon: Users },
  { page: "spaces", to: "/spaces", label: "nav.spaces", icon: MessagesSquare },
  { page: "boards", to: "/boards", label: "nav.boards", icon: LayoutGrid },
  { page: "studio", to: "/studio", label: "nav.studio", icon: Clapperboard },
  { page: "feeds", to: "/feeds", label: "nav.feeds", icon: Rss },
  { page: "events", to: "/events", label: "nav.events", icon: CalendarRange },
  { page: "local", to: "/local", label: "nav.local", icon: MapPin },
  { page: "ask", to: "/ask", label: "nav.ask", icon: CircleHelp },
  { page: "timeCapsule", to: "/time-capsule", label: "nav.timeCapsule", icon: Hourglass },
  { page: "commonGround", to: "/common-ground", label: "nav.commonGround", icon: Sprout },
  { page: "common", to: "/common", label: "beta5.navCommon", icon: UsersRound },
  { page: "media", to: "/media", label: "beta5.navMedia", icon: Image },
  { page: "status", to: "/status", label: "nav.status", icon: Activity },
  { page: "personalize", to: "/personalize", label: "beta5.navPersonalize", icon: Palette },
  { page: "settings", to: "/settings", label: "nav.settings", icon: Settings },
] as const;

type MoreDestination = (typeof moreDestinations)[number] | {
  page: "admin"; to: "/admin"; label: "nav.admin"; icon: typeof Shield;
};

function RightRail() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const trendingQuery = useQuery(trpc.post.trendingHashtags.queryOptions({ limit: 8 }));
  const suggestionsQuery = useQuery(trpc.user.suggestions.queryOptions({ limit: 5 }));
  // Real search input (A17): typing stays in the rail, suggestions
  // appear below, Enter/submit goes to /search with the query.
  const [railQuery, setRailQuery] = useState("");
  const [railSuggestionsOpen, setRailSuggestionsOpen] = useState(false);
  const railTerm = railQuery.trim().replace(/^[@#]/, "");
  const autocomplete = useQuery({
    ...trpc.post.autocomplete.queryOptions({ query: railTerm }),
    enabled: railSuggestionsOpen && railTerm.length >= 2,
  });
  const railSuggestions = [
    ...((autocomplete.data?.users ?? []) as Array<{ username: string | null; name: string }>)
      .filter((u) => u.username)
      .slice(0, 4)
      .map((u) => ({ label: `@${u.username} · ${u.name}`, value: `@${u.username}` })),
    ...((autocomplete.data?.hashtags ?? []) as string[])
      .slice(0, 4)
      .map((tag) => ({ label: `#${tag}`, value: `#${tag}` })),
  ];
  const goSearch = (value: string) => {
    setRailSuggestionsOpen(false);
    void navigate({ to: "/search", search: value.trim() ? { q: value.trim() } : {} });
  };
  const trending = trendingTags(trendingQuery.data);

  return (
    <aside className="hidden min-w-0 py-3 pr-4 xl:col-start-3 xl:row-start-1 xl:block 2xl:pr-6">
      <div className="sticky top-3 max-h-[calc(100dvh-1.5rem)] space-y-4 overflow-y-auto overscroll-contain pb-4">
        <form
          role="search"
          className="relative"
          onSubmit={(event) => {
            event.preventDefault();
            goSearch(railQuery);
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
          <input
            type="search"
            value={railQuery}
            onChange={(event) => {
              setRailQuery(event.target.value);
              setRailSuggestionsOpen(true);
            }}
            onFocus={() => setRailSuggestionsOpen(true)}
            onBlur={() => window.setTimeout(() => setRailSuggestionsOpen(false), 150)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setRailSuggestionsOpen(false);
            }}
            placeholder={t("search.placeholderShort")}
            aria-label={t("search.placeholderShort")}
            aria-expanded={railSuggestionsOpen && railSuggestions.length > 0}
            aria-controls="rail-search-suggestions"
            role="combobox"
            aria-autocomplete="list"
            className="min-h-11 w-full rounded-[10px] border border-transparent bg-muted pr-3.5 pl-11 text-base text-foreground outline-none transition-colors placeholder:text-muted-foreground hover:border-border focus-visible:border-primary focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          {railSuggestionsOpen && railSuggestions.length > 0 && (
            <ul
              id="rail-search-suggestions"
              role="listbox"
              aria-label={t("composer.suggestions")}
              className="absolute inset-x-0 top-full z-(--layer-popover) mt-1.5 overflow-hidden rounded-[12px] border border-border bg-popover p-1.5 text-popover-foreground shadow-(--shadow-popover)"
            >
              {railSuggestions.map((item) => (
                <li key={item.value}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      goSearch(item.value);
                    }}
                    className="flex min-h-11 w-full cursor-pointer items-center truncate rounded-[8px] px-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>
        <section aria-labelledby="rail-trending" className="rounded-[14px] border border-border bg-card px-4 py-3.5 shadow-(--shadow-card)">
          <h2 id="rail-trending" className="text-[17px] font-semibold">
            {t("nav.trending")}
          </h2>
          {trendingQuery.isPending ? (
            <div className="mt-3" role="status" aria-label={t("shell.loadingHashtags")}>
              <PeopleSkeleton />
            </div>
          ) : trendingQuery.isError || trending.length === 0 ? (
            <p className="mt-2 text-sm leading-5 text-muted-foreground">
              {t("shell.noHashtags")}
            </p>
          ) : (
            <ul className="mt-1">
              {trending.map(({ tag, count }) => (
                <li key={tag}>
                  <Link
                    to="/tags/$tag"
                    params={{ tag }}
                    className="-mx-2 flex min-h-11 items-center gap-2 rounded-[10px] px-2 py-2 text-sm transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  >
                    <Hash className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{tag}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {t("count.posts", { count })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="rail-suggestions" className="rounded-[14px] border border-border bg-card px-4 py-3.5 shadow-(--shadow-card)">
          <h2 id="rail-suggestions" className="text-[17px] font-semibold">
            {t("nav.peopleToFollow")}
          </h2>
          {suggestionsQuery.isPending ? (
            <div className="mt-3">
              <PeopleSkeleton />
            </div>
          ) : suggestionsQuery.isError || !suggestionsQuery.data?.length ? (
            <div className="mt-3">
              <p className="text-sm leading-5 text-muted-foreground">
                {t("shell.noSuggestions")}
              </p>
              <Link
                to="/search"
                className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-primary-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t("design.findPeopleAction")}
              </Link>
            </div>
          ) : (
            <ul className="mt-1">
              {(suggestionsQuery.data as unknown as PersonSummary[]).map((person) => (
                <li key={person.id} className="-mx-2 flex min-w-0 items-center gap-3 rounded-[10px] px-2 py-2 transition-colors hover:bg-surface-hover">
                  <ProfileHoverCard userId={person.id} name={person.name} align="end">
                  <Link
                    to="/users/$userId"
                    params={{ userId: person.id }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <UserAvatar name={person.name} image={person.image} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {person.name}
                      </span>
                      {person.username && (
                        <span className="block truncate text-[13px] text-muted-foreground">
                          @{person.username}
                        </span>
                      )}
                    </span>
                  </Link>
                  </ProfileHoverCard>
                  <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <p className="px-2 text-xs leading-5 text-muted-foreground">
          {t("shell.pressShortcuts").split("?")[0]}<kbd className="font-sans font-semibold text-foreground">?</kbd>{t("shell.pressShortcuts").split("?")[1]}
        </p>
      </div>
    </aside>
  );
}

export default function SocialAppShell({
  children,
}: {
  /** @deprecated Ignored: active item derives from the pathname (A07). */
  activePage?: SocialPage;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  // Single source of truth for the active item: the current route.
  // Refresh, history navigation and query params all stay correct
  // because nothing is hand-passed by route components any more.
  const activePage = navPageForPath(location.pathname);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsRef = useModal(shortcutsOpen, () => setShortcutsOpen(false));
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreRef = useModal(mobileMoreOpen, () => setMobileMoreOpen(false));
  // A "More" destination must show its active item, not hide it
  // behind a collapsed section (e.g. /personalize, /live).
  const activeInMore = moreDestinations.some((d) => d.page === activePage)
    || activePage === "admin";
  useEffect(() => {
    if (activeInMore) setMoreOpen(true);
  }, [activeInMore, location.pathname]);
  useEffect(() => {
    setMobileMoreOpen(false);
  }, [location.pathname]);
  const adminQuery = useQuery({
    ...trpc.admin.me.queryOptions(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const isStaff = Boolean(adminQuery.data?.isStaff);
  // Onboarding gate: only when interests are known-empty and the user
  // has neither finished nor dismissed it (see lib/design-v3).
  const interestsQuery = useQuery({
    ...trpc.unique.myInterests2.queryOptions(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  useEffect(() => {
    if (
      shouldRedirectToOnboarding({
        pathname: location.pathname,
        state: getOnboardingState(),
        interests: interestsQuery.data?.slugs,
      })
    ) {
      void navigate({ to: "/onboarding", replace: true });
    }
  }, [interestsQuery.data, location.pathname, navigate]);
  // Beta 5+6 personalization: synced theme/sidebar/shortcuts/default page.
  const { setTheme } = useTheme();
  const personalizationQuery = useQuery({
    ...trpc.beta5.personalization.queryOptions(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const personalization = personalizationQuery.data;
  const lastAutoTheme = useRef<"light" | "dark" | null>(null);
  useEffect(() => {
    if (!personalization) return;
    // After the redesign migration, pre-redesign synced theme values
    // (e.g. a legacy green primary / auto-dark) stay suppressed until the user
    // re-chooses them in Personalize (which now says so and applies
    // them on Save); radius/sidebar still apply.
    const fingerprint = personalizationThemeFingerprint(personalization);
    const effective = shouldApplyPersonalizationTheme(fingerprint)
      ? personalization
      : { ...personalization, theme: { radius: personalization.theme.radius }, autoTheme: false };
    const apply = () => {
      const choice = applyPersonalization(effective);
      // Only write the theme when the auto choice actually flips, so
      // a manual toggle is not fought every tick; the boundary timer
      // below is what flips it (dark from 19:00 means 19:00, without
      // needing a refresh).
      if (choice && choice !== lastAutoTheme.current) {
        lastAutoTheme.current = choice;
        setTheme(choice);
      }
      return choice;
    };
    apply();
    if (!effective.autoTheme) {
      lastAutoTheme.current = null;
      return;
    }
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(() => {
        apply();
        schedule();
      }, msUntilAutoThemeBoundary(new Date(), effective.lightStartMin, effective.darkStartMin));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [personalization, setTheme]);
  useEffect(() => {
    if (!personalization || location.pathname !== "/home") return;
    const target = personalization.defaultPage;
    if (!target || target === "home") return;
    try {
      if (window.sessionStorage.getItem("incommon:default-page-applied")) return;
      window.sessionStorage.setItem("incommon:default-page-applied", "1");
    } catch { return; }
    void navigate({ to: `/${target}` as never, replace: true });
  }, [personalization, location.pathname, navigate]);
  const realtimeConnected = useRealtimeConnected();
  const unreadQuery = useQuery({
    ...trpc.notification.unreadCount.queryOptions(),
    refetchInterval: 60_000,
    // Shell remounts per route: reuse the cached count, the interval
    // (and SSE for chat) keeps it fresh instead of a fetch per mount.
    refetchOnMount: false,
  });
  const unreadCount = unreadQuery.data?.count ?? 0;
  const chatUnreadQuery = useQuery({
    ...chat.unreadCount.queryOptions(),
    // SSE message/read events refetch this immediately; polling is
    // the fallback for a dead stream only.
    refetchInterval: pollIntervalMs(realtimeConnected, 15_000, 60_000),
    refetchOnMount: false,
  });
  const chatUnreadCount = chatUnreadQuery.data?.count ?? 0;
  const [me, setMe] = useState<
    { id: string; name: string; username?: string | null; image?: string | null } | undefined
  >(undefined);
  const myId = me?.id;
  useEffect(() => {
    let cancelled = false;
    // Shell remounts per route; the shared cache makes this free
    // after the first navigation instead of a fetch per mount.
    void getSessionCached().then((session) => {
      if (!cancelled && session.data?.user) setMe(session.data.user);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // Account-bound preferences (quiet mirror, synced personalization)
  // must not carry over to another account on this device.
  useEffect(() => {
    if (!myId) return;
    if (syncAccountScope(myId) === "changed") {
      clearPersonalizationTheme();
      lastAutoTheme.current = null;
      void queryClient.invalidateQueries();
    }
  }, [myId, queryClient]);
  // Keep the Quiet mirror in sync with the server copy for this
  // account, so hide-counters etc. are right without first visiting
  // Settings (and never show the previous account's values).
  const quietPrefsQuery = useQuery({
    ...trpc.unique.prefs.queryOptions(),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: Boolean(myId),
  });
  useEffect(() => {
    if (myId && quietPrefsQuery.data) {
      setQuietPrefs(quietPrefsFromServer(quietPrefsQuery.data), myId);
    }
  }, [myId, quietPrefsQuery.data]);
  useChatEvents((event) => {
    if (event.type === "message" || event.type === "read" || event.type === "resync") {
      void chatUnreadQuery.refetch();
    }
  });
  const { t, language: lang } = useI18n();
  // CSS reduced-motion rules cannot stop JS smooth scrolling; check
  // both the OS setting and the in-app preference (data attribute).
  const scrollBehavior = (): ScrollBehavior =>
    document.documentElement.dataset.reduceMotion === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";
  function focusComposer() {
    const composer = document.querySelector<HTMLTextAreaElement>("[data-post-composer]");
    if (composer) {
      composer.focus();
      composer.scrollIntoView({ block: "center" });
    } else {
      void navigate({ to: "/home" }).then(() => {
        window.setTimeout(() => {
          document.querySelector<HTMLTextAreaElement>("[data-post-composer]")?.focus();
        }, 60);
      });
    }
  }
  const previousUnread = useRef<number | null>(null);
  const pendingG = useRef(false);
  useEffect(() => {
    if (previousUnread.current !== null && unreadCount > previousUnread.current) {
      playNotificationSound();
    }
    previousUnread.current = unreadCount;
  }, [unreadCount]);

  useEffect(() => {
    function onPaletteKey(event: KeyboardEvent) {
      if (event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onPaletteKey);
    return () => window.removeEventListener("keydown", onPaletteKey);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Never fire while typing (input/textarea/select/contenteditable)
      // or during IME composition; modifier chords belong to the browser.
      if (shouldIgnoreShortcutEvent(event)) return;
      const modalOpen = document.querySelector('[aria-modal="true"], [role="dialog"]');
      if (modalOpen && event.key !== "Escape" && event.key !== "?") return;
      if (pendingG.current) {
        pendingG.current = false;
        // One registry, one destination per key (A25): g+m is Messages
        // only, Media is g+i; custom bindings resolve through the same
        // table the help dialog and Personalize validate against.
        const destination = resolveGoShortcut(
          event.key,
          personalization?.shortcuts ?? {},
        );
        if (destination) {
          event.preventDefault();
          void navigate({ to: destination.path as never });
          return;
        }
        // Unknown second key: fall through so e.g. "?" still opens help.
      }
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
          composer.scrollIntoView({ block: "center", behavior: scrollBehavior() });
        }
      } else if (event.key === "Escape") {
        setShortcutsOpen(false);
      } else if (event.key.toLowerCase() === "g") {
        pendingG.current = true;
        window.setTimeout(() => { pendingG.current = false; }, 1200);
      } else if (event.key.toLowerCase() === "j" || event.key.toLowerCase() === "k") {
        const cards = [...document.querySelectorAll<HTMLElement>("[data-post-card]")];
        if (!cards.length) return;
        event.preventDefault();
        const current = cards.findIndex((card) => card === document.activeElement || card.contains(document.activeElement));
        const next = event.key.toLowerCase() === "j" ? Math.min(current + 1, cards.length - 1) : Math.max(current - 1, 0);
        cards[next < 0 ? 0 : next]?.focus({ preventScroll: true });
        cards[next < 0 ? 0 : next]?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, personalization]);

  // Personalization may hide More modules, but never the page the
  // user is currently on: its active item must stay visible.
  const visibleMoreDestinations: MoreDestination[] = [
    ...orderModules(
      moreDestinations.map((d) => d.page),
      personalization?.sidebar ?? {},
      (personalization?.hiddenModules ?? []).filter((m) => m !== activePage),
    ).map((page) => moreDestinations.find((d) => d.page === page)!),
    ...(isStaff
      ? [{ page: "admin", to: "/admin", label: "nav.admin", icon: Shield } as const]
      : []),
  ];
  const mobileSheetDestinations = [
    ...destinations.filter((d) => d.mobileHidden),
    ...visibleMoreDestinations,
  ];
  // Task views (messages/settings) drop the right rail (A17).
  const hideRail = isTaskViewPath(location.pathname);
  const wideMain = location.pathname === "/messages" || location.pathname.startsWith("/messages/");

  return (
    <>
    <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-(--layer-overlay) focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-primary focus:px-4 focus:text-primary-foreground">{t("nav.skipToContent")}</a>
    <div className={cn("min-h-dvh w-full bg-background md:grid md:grid-cols-[4.5rem_minmax(0,1fr)] md:gap-5 lg:grid-cols-[clamp(240px,17vw,320px)_minmax(0,1fr)] lg:gap-6 xl:gap-7", hideRail ? "xl:grid-cols-[clamp(240px,17vw,320px)_minmax(0,1fr)]" : "xl:grid-cols-[clamp(240px,17vw,320px)_minmax(0,1fr)_clamp(300px,23vw,420px)]")}>
      <div className="fixed inset-x-0 bottom-0 z-(--layer-nav) border-t border-border-light bg-card/95 px-[max(0.5rem,env(safe-area-inset-left))] pt-1.5 pr-[max(0.5rem,env(safe-area-inset-right))] pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur-md md:sticky md:top-0 md:col-start-1 md:row-start-1 md:flex md:h-dvh md:flex-col md:overflow-y-auto md:overscroll-contain md:border-t-0 md:bg-sidebar md:px-2.5 md:py-3 md:backdrop-blur-none lg:px-4 lg:py-4">
        <Link
          to="/"
          aria-label={t("nav.landingPage")}
          className="mb-2 hidden min-h-11 w-fit items-center self-center rounded-[10px] px-3 text-[22px] leading-none text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex lg:self-start lg:px-3.5"
        >
          <span className="brand-wordmark lg:hidden" aria-hidden="true">i</span>
          <span className="hidden lg:inline">
            <BrandWordmark />
          </span>
        </Link>
        <nav aria-label={t("nav.primary")} className="grid grid-cols-7 gap-0.5 md:flex md:flex-col md:items-center md:gap-1 lg:items-stretch">
          {destinations.map(({ page, to, label: labelKey, icon: Icon, mobileHidden }) => { const label = t(labelKey as MessageKey);
            const active = activePage === page;
            const badgeCount = page === "notifications" ? unreadCount : page === "messages" ? chatUnreadCount : 0;
            const showBadge = badgeCount > 0;
            return (
              <Fragment key={page}>
              <Link
                to={to}
                aria-current={active ? "page" : undefined}
                aria-label={showBadge ? `${label}, ${t("count.unread", { count: badgeCount })}` : label}
                className={cn(
                  "relative flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[0.625rem] font-medium transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-surface-hover md:size-11 md:flex-row md:justify-center md:gap-3.5 md:px-0 lg:h-11 lg:w-full lg:justify-start lg:px-3.5",
                  mobileHidden && "hidden md:flex",
                  active
                    ? "bg-surface-hover font-semibold text-foreground md:border md:border-border-light md:bg-card md:shadow-(--shadow-card)"
                    : "text-foreground",
                )}
              >
                <span className="relative">
                  <Icon className="size-[22px] shrink-0 md:size-5" strokeWidth={active ? 2.2 : 1.7} aria-hidden="true" />
                  {showBadge && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -right-2 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-bold tabular-nums text-primary-foreground"
                    >
                      {badgeCount > 99 ? "99+" : badgeCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate md:sr-only lg:not-sr-only lg:min-w-0 lg:text-[15px] lg:leading-5">{label}</span>
              </Link>
              {page === "explore" && (
          <button
            type="button"
            onClick={focusComposer}
            className="v3-press flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full bg-primary px-1 text-[0.625rem] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
          >
            <PenLine className="size-[22px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span className="max-w-full truncate">{t("design.newPost")}</span>
          </button>
              )}
              </Fragment>
            );
          })}
          {/* Phones: every non-bottom-bar destination (incl. the
              active one) lives in this sheet, so /live, /personalize
              etc. are reachable and marked active on mobile too. */}
          <button
            type="button"
            aria-expanded={mobileMoreOpen}
            aria-controls="shell-mobile-more"
            aria-label={t("nav.more")}
            onClick={() => setMobileMoreOpen((open) => !open)}
            className={cn(
              "flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[0.625rem] font-medium transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden",
              activeInMore || destinations.some((d) => d.mobileHidden && d.page === activePage)
                ? "bg-surface-hover font-semibold text-foreground"
                : "text-foreground",
            )}
          >
            <CircleEllipsis className="size-[22px] shrink-0" strokeWidth={activeInMore ? 2.2 : 1.7} aria-hidden="true" />
            <span className="max-w-full truncate">{t("nav.more")}</span>
          </button>
        </nav>

        {/* More: every secondary section (+ Admin for staff). Tablet
            rail shows icons only; labels return at lg. */}
        <div className="mt-1 hidden md:flex md:flex-col md:items-center lg:items-stretch">
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="shell-more-nav"
            aria-label={t("nav.more")}
            onClick={() => setMoreOpen((open) => !open)}
            className="flex size-11 cursor-pointer items-center justify-center gap-3.5 rounded-[10px] text-[15px] font-medium text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:h-11 lg:w-full lg:justify-start lg:px-3.5"
          >
            <CircleEllipsis className="size-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
            <span className="sr-only lg:not-sr-only lg:leading-5">{t("nav.more")}</span>
          </button>
          {moreOpen && (
            <nav id="shell-more-nav" aria-label={t("design.moreNavigation")} className="mt-1 flex flex-col items-center gap-1 lg:items-stretch">
              {visibleMoreDestinations.map(
                ({ page, to, label: labelKey, icon: Icon }) => {
                  const label = t(labelKey as MessageKey);
                  const active = activePage === page;
                  return (
                    <Link
                      key={page}
                      to={to}
                      aria-current={active ? "page" : undefined}
                      aria-label={label}
                      className={cn(
                        "flex size-11 items-center justify-center gap-3.5 rounded-[10px] text-[15px] font-medium transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:h-11 lg:w-full lg:justify-start lg:px-3.5",
                        active
                          ? "border border-border-light bg-card font-semibold text-foreground shadow-(--shadow-card)"
                          : "text-foreground",
                      )}
                    >
                      <Icon className="size-5 shrink-0" strokeWidth={active ? 2.2 : 1.7} aria-hidden="true" />
                      <span className="sr-only lg:not-sr-only lg:min-w-0 lg:truncate lg:leading-5">{label}</span>
                    </Link>
                  );
                },
              )}
            </nav>
          )}
        </div>
        <button
          type="button"
          onClick={focusComposer}
          aria-label={t("design.newPost")}
          className="v3-press mt-4 hidden size-11 shrink-0 cursor-pointer items-center justify-center self-center rounded-full bg-primary text-[15px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex lg:h-11 lg:w-full lg:self-stretch"
        >
          <PenLine className="size-5 shrink-0 lg:hidden" strokeWidth={1.8} aria-hidden="true" />
          <span className="sr-only lg:not-sr-only">{t("design.newPost")}</span>
        </button>
        <div className="mt-auto hidden flex-col gap-1 pt-4 md:flex md:items-center lg:items-stretch">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label={t("nav.shortcutsShort")}
            className="hidden min-h-11 cursor-pointer items-center gap-3.5 rounded-[10px] px-3.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex"
          >
            <span aria-hidden="true" className="flex size-5 items-center justify-center text-base font-semibold">
              ?
            </span>
            {t("nav.shortcutsShort")}
          </button>
          {me && (
            <Link
              to="/profile"
              aria-label={me.username ? `${me.name} (@${me.username})` : me.name}
              aria-current={activePage === "profile" ? "page" : undefined}
              className="flex min-h-11 items-center justify-center gap-3 rounded-[10px] p-1.5 transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:justify-start lg:px-3"
            >
              <UserAvatar name={me.name} image={me.image} size="sm" />
              <span className="hidden min-w-0 flex-1 lg:block">
                <span className="block truncate text-sm leading-5 font-semibold text-foreground">{me.name}</span>
                {me.username && (
                  <span className="block truncate text-[13px] leading-5 text-muted-foreground">@{me.username}</span>
                )}
              </span>
            </Link>
          )}
        </div>
      </div>

      <div className="min-w-0 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-5 md:col-start-2 md:row-start-1 md:w-full md:pb-10 lg:px-2 xl:px-0">
        <header className="sticky top-0 z-(--layer-sticky) -mx-4 flex min-h-12 items-center justify-between border-b border-border-light bg-background/85 px-4 backdrop-blur-md sm:-mx-5 sm:px-5 lg:hidden">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-full px-2 text-xl text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
          >
            <BrandWordmark />
          </Link>
          <div className="ml-auto flex items-center gap-1 [&_button]:min-h-11 [&_button]:min-w-11">
            <button
              type="button"
              aria-label={t("design.commandPalette")}
              aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Search className="size-5" aria-hidden="true" />
              <kbd className="hidden rounded-md border border-border bg-secondary px-1.5 py-0.5 font-sans text-xs font-semibold lg:inline">
                Ctrl K
              </kbd>
            </button>
            <ModeToggle />
          </div>
        </header>
        <main id="main-content" lang={lang} className={cn("w-full min-w-0", wideMain ? "max-w-none" : "max-w-[51.25rem]")} tabIndex={-1}>
          {children}
        </main>
      </div>

      {!hideRail && <RightRail />}

      {mobileMoreOpen && (
        <OverlayPortal>
        <div
          className="fixed inset-0 z-(--layer-overlay) flex items-end justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:hidden"
          role="presentation"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            ref={mobileMoreRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("design.moreNavigation")}
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-[14px] border border-border bg-popover p-3 shadow-(--shadow-card)"
            onClick={(event) => event.stopPropagation()}
          >
            <nav id="shell-mobile-more" aria-label={t("design.moreNavigation")} className="grid grid-cols-2 gap-1">
              {mobileSheetDestinations.map(({ page, to, label: labelKey, icon: Icon }) => {
                const label = t(labelKey as MessageKey);
                const active = activePage === page;
                return (
                  <Link
                    key={page}
                    to={to}
                    aria-current={active ? "page" : undefined}
                    aria-label={label}
                    onClick={() => setMobileMoreOpen(false)}
                    className={cn(
                      "flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-sm font-medium transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      active
                        ? "border border-border-light bg-card font-semibold text-foreground shadow-(--shadow-card)"
                        : "text-foreground",
                    )}
                  >
                    <Icon className="size-5 shrink-0" strokeWidth={active ? 2.2 : 1.7} aria-hidden="true" />
                    <span className="min-w-0 truncate">{label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
        </OverlayPortal>
      )}

      {shortcutsOpen && (
        <OverlayPortal>
        <div
          className="fixed inset-0 z-(--layer-overlay) flex items-end justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
          role="presentation"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            ref={shortcutsRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-title"
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-[14px] border border-border bg-popover shadow-(--shadow-card)"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-start justify-between gap-4 px-5 pt-5 pb-3 sm:px-6">
              <h2 id="shortcuts-title" className="text-lg font-semibold">
                {t("nav.shortcuts")}
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="min-h-11 min-w-11 rounded-full"
                aria-label={t("nav.closeShortcuts")}
                onClick={() => setShortcutsOpen(false)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
            <dl className="min-h-0 flex-1 divide-y divide-border-light overflow-y-auto overscroll-contain px-5 pb-5 text-sm sm:px-6">
              {[
                ["n", t("shortcut.writePost")],
                ["/", t("shortcut.goSearch")],
                ["?", t("shortcut.toggleHelp")],
                ["Ctrl + Enter", t("shortcut.publish")],
                ["Ctrl + K", t("design.shortcutsCommand")],
                ["Esc", t("shortcut.closeHelp")],
                ["j / k", t("shortcut.nextPrev")],
                // Every g-sequence from the registry, with the user's
                // effective (possibly rebound) key — readable one
                // destination per row instead of "g then h/s/n/p/e".
                ...SHORTCUT_DESTINATIONS.map(
                  (destination) =>
                    [
                      `g + ${effectiveShortcutKey(destination, personalization?.shortcuts ?? {})}`,
                      t(destination.labelKey),
                    ] as const,
                ),
              ].map(([key, description]) => (
                <div key={key} className="flex items-center justify-between gap-4 py-3">
                  <dt>
                    <kbd className="rounded-md border border-border bg-secondary px-2 py-1 font-sans text-[13px] font-semibold">
                      {key}
                    </kbd>
                  </dt>
                  <dd className="min-w-0 text-right break-words text-muted-foreground">{description}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
        </OverlayPortal>
      )}
    </div>
    {paletteOpen && (
      <Suspense fallback={null}>
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} isAdmin={isStaff} />
      </Suspense>
    )}
    <MiniChatHost myId={myId} />
    <CallHost myId={myId} />
    </>
  );
}
