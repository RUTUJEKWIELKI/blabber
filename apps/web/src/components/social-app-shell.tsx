import { Button } from "@blabber/ui/components/button";
import { cn } from "@blabber/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Bell, Bookmark, CalendarDays, CircleEllipsis, Compass, FileText, FolderKanban, Hash, Home, Image, MessageCircle, Palette, PenLine, Radio, Search, Settings, Shield, UserRound, Users, UsersRound, X } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { BrandWordmark } from "@/components/brand-wordmark";
// Loaded on first open (Ctrl/Cmd+K), not with every authenticated page.
const CommandPalette = lazy(() =>
  import("@/components/command-palette").then((m) => ({ default: m.CommandPalette })),
);
import { ProfileHoverCard } from "@/components/profile-hover-card";
import { PeopleSkeleton } from "@/components/skeletons";
import { CallHost } from "@/components/chat/call-overlay";
import { chat, useChatEvents } from "@/components/chat/chat-api";
import { MiniChatHost } from "@/components/chat/mini-chat";
import { authClient } from "@/lib/auth-client";
import { FollowButton } from "@/components/follow-button";
import { ModeToggle } from "@/components/mode-toggle";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import { getOnboardingState, shouldRedirectToOnboarding } from "@/lib/design-v3";
import { playNotificationSound } from "@/lib/preferences";
import { applyPersonalization, orderModules } from "@/lib/beta5";
import { useTheme } from "@/components/theme-provider";
import { trpc } from "@/utils/trpc";

export type SocialPage = "home" | "search" | "notifications" | "bookmarks" | "profile" | "explore" | "drafts" | "status" | "messages" | "live" | "daily" | "projects" | "friends" | "admin" | "settings" | "common" | "media" | "personalize";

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

/** Secondary destinations behind the expandable "More" section (md+). */
const moreDestinations = [
  { page: "live", to: "/live", label: "nav.live", icon: Radio },
  { page: "daily", to: "/daily", label: "nav.daily", icon: CalendarDays },
  { page: "projects", to: "/projects", label: "nav.projects", icon: FolderKanban },
  { page: "friends", to: "/friends", label: "nav.friends", icon: Users },
  { page: "common", to: "/common", label: "beta5.navCommon", icon: UsersRound },
  { page: "media", to: "/media", label: "beta5.navMedia", icon: Image },
  { page: "personalize", to: "/personalize", label: "beta5.navPersonalize", icon: Palette },
  { page: "settings", to: "/settings", label: "nav.settings", icon: Settings },
] as const;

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
  const { t } = useI18n();
  const trendingQuery = useQuery(trpc.post.trendingHashtags.queryOptions({ limit: 8 }));
  const suggestionsQuery = useQuery(trpc.user.suggestions.queryOptions({ limit: 5 }));

  return (
    <aside className="hidden bg-secondary px-5 py-3 dark:bg-background xl:col-start-3 xl:row-start-1 xl:block">
      <div className="sticky top-3 max-h-[calc(100dvh-1.5rem)] space-y-4 overflow-y-auto overscroll-contain pb-4">
        <Link
          to="/search"
          className="flex min-h-11 items-center gap-3 rounded-full border border-transparent bg-card px-4 text-[15px] text-muted-foreground transition-colors hover:border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Search className="size-[18px] shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{t("nav.search")}</span>
        </Link>
        <section aria-labelledby="rail-trending" className="rounded-2xl border border-border bg-card px-4 pt-3 pb-2">
          <h2 id="rail-trending" className="font-display text-xl font-extrabold">
            {t("nav.trending")}
          </h2>
          {trendingQuery.isPending ? (
            <div className="mt-3" role="status" aria-label={t("shell.loadingHashtags")}>
              <PeopleSkeleton />
            </div>
          ) : trendingQuery.isError || !trendingQuery.data?.length ? (
            <p className="mt-3 pb-2 text-[15px] leading-5 text-muted-foreground">
              {t("shell.noHashtags")}
            </p>
          ) : (
            <ul className="mt-1">
              {trendingQuery.data.map(({ tag, count }) => (
                <li key={tag}>
                  <Link
                    to="/tags/$tag"
                    params={{ tag }}
                    className="-mx-4 flex min-h-11 items-center gap-2 px-4 py-2 text-[15px] transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  >
                    <Hash className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-bold text-foreground">{tag}</span>
                    <span className="text-[13px] tabular-nums text-muted-foreground">
                      {t("count.posts", { count })}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="rail-suggestions" className="rounded-2xl border border-border bg-card px-4 pt-3 pb-2">
          <h2 id="rail-suggestions" className="font-display text-xl font-extrabold">
            {t("nav.peopleToFollow")}
          </h2>
          {suggestionsQuery.isPending ? (
            <div className="mt-3">
              <PeopleSkeleton />
            </div>
          ) : suggestionsQuery.isError || !suggestionsQuery.data?.length ? (
            <div className="mt-3">
              <p className="text-[15px] leading-5 text-muted-foreground">
                {t("shell.noSuggestions")}
              </p>
              <Link
                to="/search"
                className="mt-1 inline-flex min-h-11 items-center text-[15px] font-bold text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t("design.findPeopleAction")}
              </Link>
            </div>
          ) : (
            <ul className="mt-1">
              {(suggestionsQuery.data as unknown as PersonSummary[]).map((person) => (
                <li key={person.id} className="-mx-4 flex min-w-0 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-accent">
                  <ProfileHoverCard userId={person.id} name={person.name} align="end">
                  <Link
                    to="/users/$userId"
                    params={{ userId: person.id }}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <UserAvatar name={person.name} image={person.image} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-bold text-foreground">
                        {person.name}
                      </span>
                      {person.username && (
                        <span className="block truncate text-[15px] text-muted-foreground">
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

        <p className="px-4 text-[13px] leading-5 text-muted-foreground">
          {t("shell.pressShortcuts").split("?")[0]}<kbd className="font-sans font-semibold text-foreground">?</kbd>{t("shell.pressShortcuts").split("?")[1]}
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
  const location = useLocation();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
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
  useEffect(() => {
    if (!personalization) return;
    const choice = applyPersonalization(personalization);
    if (choice) setTheme(choice);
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
  const unreadQuery = useQuery({
    ...trpc.notification.unreadCount.queryOptions(),
    refetchInterval: 60_000,
  });
  const unreadCount = unreadQuery.data?.count ?? 0;
  const chatUnreadQuery = useQuery({
    ...chat.unreadCount.queryOptions(),
    refetchInterval: 15_000,
  });
  const chatUnreadCount = chatUnreadQuery.data?.count ?? 0;
  const [me, setMe] = useState<
    { id: string; name: string; username?: string | null; image?: string | null } | undefined
  >(undefined);
  const myId = me?.id;
  useEffect(() => {
    let cancelled = false;
    void authClient.getSession().then((session) => {
      if (!cancelled && session.data?.user) setMe(session.data.user);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useChatEvents((event) => {
    if (event.type === "message" || event.type === "read") {
      void chatUnreadQuery.refetch();
    }
  });
  const { t, language: lang } = useI18n();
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
        const custom = Object.entries(personalization?.shortcuts ?? {})
          .find(([, shortcut]) => shortcut && shortcut.toLowerCase() === key)?.[0];
        const target = custom ? `/${custom}` : key === "h" ? "/home" : key === "s" ? "/search" : key === "n" ? "/notifications" : key === "p" ? "/profile" : key === "e" ? "/explore" : key === "m" ? "/messages" : key === "c" ? "/common" : null;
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
  }, [navigate, personalization]);

  return (
    <>
    <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-primary focus:px-4 focus:text-primary-foreground">{t("nav.skipToContent")}</a>
    <div className="mx-auto min-h-svh w-full max-w-[79rem] md:grid md:grid-cols-[4.5rem_minmax(0,40rem)] md:justify-center lg:grid-cols-[17rem_minmax(0,40rem)] xl:grid-cols-[17rem_minmax(0,40rem)_21.875rem]">
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/90 px-[max(0.5rem,env(safe-area-inset-left))] pt-1.5 pr-[max(0.5rem,env(safe-area-inset-right))] pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur-md md:sticky md:top-0 md:col-start-1 md:row-start-1 md:flex md:h-dvh md:flex-col md:overflow-y-auto md:overscroll-contain md:border-r md:border-t-0 md:border-sidebar-border md:bg-sidebar md:px-2 md:py-2 md:backdrop-blur-none lg:px-3">
        <Link
          to="/"
          aria-label={t("nav.landingPage")}
          className="mb-1 hidden min-h-12 w-fit items-center self-center rounded-full px-3 text-[28px] leading-none text-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex lg:self-start"
        >
          <span className="brand-wordmark lg:hidden" aria-hidden="true">i</span>
          <span className="hidden lg:inline">
            <BrandWordmark />
          </span>
        </Link>
        <nav aria-label={t("nav.primary")} className="grid grid-cols-6 gap-0.5 md:flex md:flex-col md:items-center md:gap-0.5 lg:items-start">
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
                  "relative flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full px-1 text-[0.625rem] transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-accent md:min-h-12 md:w-12 md:flex-row md:justify-center md:gap-5 md:px-0 md:hover:bg-sidebar-accent lg:w-fit lg:max-w-full lg:justify-start lg:pr-7 lg:pl-3",
                  mobileHidden && "hidden md:flex",
                  active
                    ? "bg-accent font-extrabold text-foreground md:bg-background md:shadow-[0_1px_3px_rgb(0_0_0/0.08)] md:dark:bg-sidebar-accent md:dark:shadow-none"
                    : "font-normal text-foreground",
                )}
              >
                <span className="relative">
                  <Icon className="size-6 shrink-0 md:size-[26px]" strokeWidth={active ? 2.4 : 1.8} aria-hidden="true" />
                  {showBadge && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-2 -right-3 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-bold tabular-nums text-primary-foreground"
                    >
                      {badgeCount > 99 ? "99+" : badgeCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate md:sr-only lg:not-sr-only lg:min-w-0 lg:text-[17px] lg:leading-6">{label}</span>
              </Link>
              {page === "explore" && (
          <button
            type="button"
            onClick={focusComposer}
            className="v3-press flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full bg-primary px-1 text-[0.625rem] font-bold text-primary-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
          >
            <PenLine className="size-6 shrink-0" aria-hidden="true" />
            <span className="max-w-full truncate">{t("design.newPost")}</span>
          </button>
              )}
              </Fragment>
            );
          })}
        </nav>

        {/* More: Live / Daily / Projects / Friends / Settings (+ Admin for
            staff). Tablet rail shows icons only; labels return at lg.
            On phones these destinations are in the command palette. */}
        <div className="mt-0.5 hidden md:flex md:flex-col md:items-center lg:items-start">
          <button
            type="button"
            aria-expanded={moreOpen}
            aria-controls="shell-more-nav"
            aria-label={t("nav.more")}
            onClick={() => setMoreOpen((open) => !open)}
            className="flex min-h-12 w-12 cursor-pointer items-center justify-center gap-5 rounded-full text-foreground transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:w-fit lg:max-w-full lg:justify-start lg:pr-7 lg:pl-3"
          >
            <CircleEllipsis className="size-[26px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <span className="sr-only lg:not-sr-only lg:text-[17px] lg:leading-6">{t("nav.more")}</span>
          </button>
          {moreOpen && (
            <nav id="shell-more-nav" aria-label={t("design.moreNavigation")} className="mt-0.5 flex flex-col items-center gap-0.5 lg:items-start">
              {orderModules(
                moreDestinations.map((d) => d.page),
                personalization?.sidebar ?? {},
                personalization?.hiddenModules ?? [],
              )
                .map((page) => moreDestinations.find((d) => d.page === page)!)
                .concat(isStaff ? [{ page: "admin", to: "/admin", label: "nav.admin", icon: Shield } as never] : [])
                .map(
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
                        "flex min-h-12 w-12 items-center justify-center gap-5 rounded-full transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:w-fit lg:max-w-full lg:justify-start lg:pr-7 lg:pl-3",
                        active
                          ? "bg-background font-extrabold text-foreground shadow-[0_1px_3px_rgb(0_0_0/0.08)] dark:bg-sidebar-accent dark:shadow-none"
                          : "font-normal text-foreground",
                      )}
                    >
                      <Icon className="size-[26px] shrink-0" strokeWidth={active ? 2.4 : 1.8} aria-hidden="true" />
                      <span className="sr-only lg:not-sr-only lg:min-w-0 lg:truncate lg:text-[17px] lg:leading-6">{label}</span>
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
          className="v3-press mt-4 hidden size-[52px] shrink-0 cursor-pointer items-center justify-center self-center rounded-full bg-primary text-[17px] font-bold text-primary-foreground shadow-[0_8px_20px_color-mix(in_srgb,var(--primary)_35%,transparent)] transition-colors hover:bg-[color-mix(in_srgb,var(--primary)_88%,black)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex lg:min-h-[52px] lg:w-[92%] lg:self-start"
        >
          <PenLine className="size-6 shrink-0 lg:hidden" aria-hidden="true" />
          <span className="sr-only lg:not-sr-only">{t("design.newPost")}</span>
        </button>
        <div className="mt-auto hidden flex-col gap-1 pt-4 md:flex md:items-center lg:items-stretch">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label={t("nav.shortcutsShort")}
            className="hidden min-h-11 cursor-pointer items-center gap-5 rounded-full px-3 text-[15px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex"
          >
            <span aria-hidden="true" className="flex size-[26px] items-center justify-center font-display text-lg font-bold">
              ?
            </span>
            {t("nav.shortcutsShort")}
          </button>
          {me && (
            <Link
              to="/profile"
              aria-label={me.username ? `${me.name} (@${me.username})` : me.name}
              aria-current={activePage === "profile" ? "page" : undefined}
              className="flex min-h-12 items-center justify-center gap-3 rounded-full p-2 transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:justify-start lg:px-3"
            >
              <UserAvatar name={me.name} image={me.image} size="sm" />
              <span className="hidden min-w-0 flex-1 lg:block">
                <span className="block truncate text-[15px] leading-5 font-bold text-foreground">{me.name}</span>
                {me.username && (
                  <span className="block truncate text-[15px] leading-5 text-muted-foreground">@{me.username}</span>
                )}
              </span>
            </Link>
          )}
        </div>
      </div>

      <div className="min-w-0 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:col-start-2 md:row-start-1 md:w-full md:border-r md:border-border md:pb-10">
        <header className="sticky top-0 z-20 flex min-h-[53px] items-center justify-between border-b border-border bg-background/70 px-4 backdrop-blur-md lg:hidden">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-full px-2 text-[22px] text-foreground transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
          >
            <BrandWordmark />
          </Link>
          <div className="ml-auto flex items-center gap-1 [&_button]:min-h-11 [&_button]:min-w-11">
            <button
              type="button"
              aria-label={t("design.commandPalette")}
              aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Search className="size-5" aria-hidden="true" />
              <kbd className="hidden rounded-md border border-border bg-secondary px-1.5 py-0.5 font-sans text-xs font-semibold lg:inline">
                Ctrl K
              </kbd>
            </button>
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
          role="presentation"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-title"
            className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-border bg-popover p-5 shadow-[0_8px_30px_rgb(0_0_0/0.18)] dark:shadow-[0_8px_30px_rgb(0_0_0/0.7)] sm:p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h2 id="shortcuts-title" className="font-display text-xl font-extrabold">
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
            <dl className="mt-4 divide-y divide-border text-[15px]">
              {[
                ["n", t("shortcut.writePost")],
                ["/", t("shortcut.goSearch")],
                ["?", t("shortcut.toggleHelp")],
                ["Ctrl + Enter", t("shortcut.publish")],
                ["Ctrl + K", t("design.shortcutsCommand")],
                ["Esc", t("shortcut.closeHelp")],
                [t("shortcut.then"), t("shortcut.goPages", { pages: [t("nav.homeShort"), t("nav.search"), t("nav.notifications"), t("nav.profile"), t("nav.explore")].join("/") })],
                ["j / k", t("shortcut.nextPrev")],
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
