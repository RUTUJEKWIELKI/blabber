import "./workspace-shell.css";
import { Button } from "@blabber/ui/components/button";
import { OverlayPortal, useMediaQuery } from "@blabber/ui/components/overlay";
import { useModal } from "@/lib/use-modal";
import { cn } from "@blabber/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useRouteContext } from "@tanstack/react-router";
import { Bell, Bookmark, ChevronDown, CircleEllipsis, CircleHelp, Command, Compass, FileText, Hash, Home, MessageCircle, PenLine, Plus, Search, Shield, UserRound, UsersRound, X } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { OfflineConnectionBanner } from "@/components/offline-connection-banner";
import { FeedbackDialog } from "@/components/beta7/feedback-dialog";
import { BrandWordmark } from "@/components/brand-wordmark";
// Loaded on first open (Ctrl/Cmd+K), not with every authenticated page.
const CommandPalette = lazy(() =>
  import("@/components/command-palette").then((m) => ({ default: m.CommandPalette })),
);
import { ProfileHoverCard } from "@/components/profile-hover-card";
import { PeopleSkeleton } from "@/components/skeletons";
import { chat, pollIntervalMs, useChatEvents, useRealtimeConnected } from "@/components/chat/chat-api";
import { FollowButton } from "@/components/follow-button";
import { ModeToggle } from "@/components/mode-toggle";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import { commandScore, getOnboardingState, shouldRedirectToOnboarding } from "@/lib/design-v3";
import { playNotificationSound, shouldApplyPersonalizationTheme, syncAccountScope } from "@/lib/preferences";
import { applyPersonalization, clearPersonalizationTheme, msUntilAutoThemeBoundary, orderModules, personalizationThemeFingerprint } from "@/lib/beta5";
import { moreDestinations, moreGroups, type MoreDestination } from "@/lib/more-navigation";
import { navPageForPath, normalizePathname, type NavPage } from "@/lib/navigation";
import { motionScrollBehavior } from "@/lib/page-scroll";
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
import { nativeGroupEnabled } from "@/lib/e2ee/native-dm-config";

const NativePolicyIntro = import.meta.env.VITE_E2EE_NATIVE_MLS_DM_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_DM_RESTART_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_GROUP_PILOT === "true" &&
  import.meta.env.VITE_E2EE_NATIVE_MLS_EXISTING_POLICY_PILOT === "true"
  ? lazy(()=>import("@/components/chat/native-policy-intro").then(m=>({default:m.NativePolicyIntro}))) : null;
function nativeIntroPath(pathname:string){
  const path=pathname.replace(/\/$/,"");
  return !["/messages","/secure-messages","/onboarding","/identity","/admin","/login","/register"].some(prefix=>path===prefix||path.startsWith(prefix+"/"));
}


/**
 * @deprecated The active item is derived from the pathname via
 * lib/navigation (A07); route components no longer need to pass it.
 * Kept as an alias so existing call sites keep compiling.
 */
export type SocialPage = NavPage;

// On phones, mobileHidden destinations move into the avatar drawer.
const destinations = [
  { page: "home", to: "/home", label: "nav.homeShort", icon: Home, mobileHidden: false },
  { page: "explore", to: "/explore", label: "nav.explore", icon: Compass, mobileHidden: true },
  { page: "search", to: "/search", label: "nav.search", icon: Search, mobileHidden: false },
  { page: "notifications", to: "/notifications", label: "nav.notifications", icon: Bell, mobileHidden: false },
  { page: "messages", to: "/messages", label: "nav.messages", icon: MessageCircle, mobileHidden: false },
  { page: "bookmarks", to: "/bookmarks", label: "nav.bookmarks", icon: Bookmark, mobileHidden: true },
  { page: "drafts", to: "/drafts", label: "nav.drafts", icon: FileText, mobileHidden: true },
  { page: "profile", to: "/profile", label: "nav.profile", icon: UserRound, mobileHidden: true },
] as const;

const mobileExtras = destinations
  .filter(d => d.mobileHidden)
  .sort((a, b) => Number(b.page === "profile") - Number(a.page === "profile"));

function RightRail({ visible }: { visible: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [peopleOpen, setPeopleOpen] = useState(false);
  const [trendingOpen, setTrendingOpen] = useState(false);
  const trendingQuery = useQuery({ ...trpc.post.trendingHashtags.queryOptions({ limit: 8 }), staleTime: 120_000, enabled: visible && trendingOpen });
  const suggestionsQuery = useQuery({ ...trpc.user.suggestions.queryOptions({ limit: 5 }), staleTime: 120_000, enabled: visible && peopleOpen });
  // Real search input (A17): typing stays in the rail, suggestions
  // appear below, Enter/submit goes to /search with the query.
  const [railQuery, setRailQuery] = useState("");
  const [railSuggestionsOpen, setRailSuggestionsOpen] = useState(false);
  const [railActiveIndex, setRailActiveIndex] = useState(-1);
  useEffect(() => {
    if (!visible) { setRailSuggestionsOpen(false); setRailActiveIndex(-1); }
  }, [visible]);
  const railTerm = railQuery.trim().replace(/^[@#]/, "");
  const autocomplete = useQuery({
    ...trpc.post.autocomplete.queryOptions({ query: railTerm }),
    staleTime: 30_000,
    enabled: visible && railSuggestionsOpen && railTerm.length >= 2,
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
    setRailActiveIndex(-1);
    void navigate({ to: "/search", search: value.trim() ? { q: value.trim() } : {} });
  };
  const trending = trendingTags(trendingQuery.data);

  return (
    <aside data-workspace-rail hidden={!visible} className={cn("social-rail room-rail hidden min-w-0 p-4", visible && "xl:block")}>
      <div className="space-y-2.5 overflow-y-auto overscroll-contain pb-4">
        <form
          role="search"
          className="relative"
          onSubmit={(event) => {
            event.preventDefault();
            goSearch(railSuggestionsOpen && railSuggestions[railActiveIndex] ? railSuggestions[railActiveIndex].value : railQuery);
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-[18px] -translate-y-1/2 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
          <input
            type="search"
            value={railQuery}
            onChange={(event) => {
              setRailQuery(event.target.value);
              setRailActiveIndex(-1);
              setRailSuggestionsOpen(true);
            }}
            onFocus={() => setRailSuggestionsOpen(true)}
            onBlur={() => window.setTimeout(() => setRailSuggestionsOpen(false), 150)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setRailSuggestionsOpen(false);
                setRailActiveIndex(-1);
              } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && railSuggestions.length) {
                event.preventDefault();
                setRailSuggestionsOpen(true);
                setRailActiveIndex((index) => event.key === "ArrowDown"
                  ? (index + 1) % railSuggestions.length
                  : index <= 0 ? railSuggestions.length - 1 : index - 1);
              }
            }}
            placeholder={t("search.placeholderShort")}
            aria-label={t("search.placeholderShort")}
            aria-expanded={railSuggestionsOpen && railSuggestions.length > 0}
            aria-controls={railSuggestionsOpen && railSuggestions.length ? "rail-search-suggestions" : undefined}
            aria-activedescendant={railSuggestionsOpen && railSuggestions[railActiveIndex] ? `rail-suggestion-${railActiveIndex}` : undefined}
            role="combobox"
            aria-autocomplete="list"
            className="min-h-11 w-full rounded-xl border border-border bg-card pr-3.5 pl-11 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground hover:border-border focus-visible:border-primary focus-visible:bg-card focus-visible:ring-[3px] focus-visible:ring-primary/15"
          />
          {railSuggestionsOpen && railSuggestions.length > 0 && (
            <ul
              id="rail-search-suggestions"
              role="listbox"
              aria-label={t("composer.suggestions")}
              className="absolute inset-x-0 top-full z-(--layer-popover) mt-1.5 overflow-hidden rounded-[12px] border border-border bg-popover p-1.5 text-popover-foreground shadow-(--shadow-popover)"
            >
              {railSuggestions.map((item, index) => (
                <li key={item.value}>
                  <button
                    type="button"
                    role="option"
                    id={`rail-suggestion-${index}`}
                    tabIndex={-1}
                    aria-selected={railActiveIndex === index}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => goSearch(item.value)}
                    className="flex min-h-11 w-full cursor-pointer items-center truncate rounded-[8px] px-2.5 text-left text-sm transition-colors hover:bg-muted aria-selected:bg-accent aria-selected:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>
        <details className="room-rail-details workspace-rail-card" onToggle={(event) => setPeopleOpen(event.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer py-3 font-semibold" id="rail-suggestions">
            <UsersRound className="size-[18px] text-primary-text" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{t("nav.peopleToFollow")}</span>
            <ChevronDown className="workspace-rail-chevron size-4 text-muted-foreground" aria-hidden="true" />
          </summary>
          {/* Unmount transient profile popovers when their anchor is hidden. */}
          {!visible || !peopleOpen ? null : suggestionsQuery.isPending ? (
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
                <li key={person.id} className="workspace-rail-person flex min-w-0 items-center gap-2 py-2">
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
        </details>

        <details className="room-rail-details workspace-rail-card" onToggle={(event) => setTrendingOpen(event.currentTarget.open)}>
          <summary className="min-h-11 cursor-pointer py-3 font-semibold" id="rail-trending">
            <Hash className="size-[18px] text-primary-text" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{t("nav.trending")}</span>
            <ChevronDown className="workspace-rail-chevron size-4 text-muted-foreground" aria-hidden="true" />
          </summary>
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
        </details>

        <p className="px-2 text-xs leading-5 text-muted-foreground">
          {t("shell.pressShortcuts").split("?")[0]}<kbd className="font-sans font-semibold text-foreground">?</kbd>{t("shell.pressShortcuts").split("?")[1]}
        </p>
      </div>
    </aside>
  );
}

export default function SocialAppShell({
  children,
  navigationPath,
}: {
  navigationPath?: string;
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
  const me = useRouteContext({ from: "/_auth", select: ({ session }) => session.data?.user });
  const myId = me?.id;
  const profileLink = myId
    ? { to: "/profile/$profileId", params: { profileId: myId } } as const
    : { to: "/profile" } as const;
  const path = normalizePathname(navigationPath ?? location.pathname);
  const routePage = navPageForPath(path);
  const targetProfileId = routePage === "profile" ? path.split("/")[2] : undefined;
  const activePage = targetProfileId && targetProfileId !== myId ? null : routePage;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const shortcutsRef = useModal(shortcutsOpen, () => setShortcutsOpen(false));
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useModal(moreOpen, () => setMoreOpen(false));
  const [expandedGroup, setExpandedGroup] = useState<MessageKey | null>(null);
  const [moreQuery, setMoreQuery] = useState("");
  function openMore() {
    setMoreQuery("");
    setExpandedGroup(moreGroups.find(group => group.pages.some(page => page === activePage))?.title ?? null);
    setMoreOpen(true);
  }
  const activeInMore = moreDestinations.some((d) => d.page === activePage)
    || activePage === "admin";
  useEffect(() => {
    setMoreOpen(false);
    setShortcutsOpen(false);
    setPaletteOpen(false);
  }, [path]);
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
        state: getOnboardingState(myId),
        interests: interestsQuery.data?.slugs,
      })
    ) {
      void navigate({ to: "/onboarding", replace: true });
    }
  }, [interestsQuery.data, location.pathname, myId, navigate]);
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
    // Reuse the cached count after returning from a standalone route; the interval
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
    if (event.type === "notifications-changed") void unreadQuery.refetch();
  }, myId);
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
          composer.scrollIntoView({ block: "center", behavior: motionScrollBehavior() });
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
        cards[next < 0 ? 0 : next]?.scrollIntoView({ block: "center", behavior: motionScrollBehavior() });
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
      { order: personalization?.sidebar?.order, hidden: personalization?.sidebar?.hidden?.filter(m => m !== activePage) },
      (personalization?.hiddenModules ?? []).filter((m) => m !== activePage),
    ).map((page) => moreDestinations.find((d) => d.page === page)!),
    ...(isStaff
      ? [{ page: "admin", to: "/admin", label: "nav.admin", icon: Shield } as const]
      : []),
  ];
  const phone = useMediaQuery("(width < 48rem)");
  // Search only the destinations this drawer could show: do not expose
  // hidden modules or an admin result that was not authorized above.
  const moreTerm = moreQuery.trim().replace(/\s+/g, " ");
  const moreMatches = moreOpen && moreTerm
    ? [...(phone ? mobileExtras : []), ...visibleMoreDestinations]
      .map(destination => {
        const group = moreGroups.find(section => section.pages.some(page => page === destination.page));
        const score = commandScore(moreTerm, {
          id: destination.page,
          group: "pages",
          label: t(destination.label),
          keywords: group ? t(group.title) : undefined,
        });
        return { destination, score };
      })
      // A filter should not keep incidental subsequence matches around.
      .filter(({ score }) => score >= 40)
      .sort((a, b) => b.score - a.score)
      .map(({ destination }) => destination)
    : [];
  const drawerActive = activeInMore || mobileExtras.some(d => d.page === activePage);
  // Task views (messages/settings) drop the right rail (A17).
  const hideRail = isTaskViewPath(path);
  const wideShelf = useMediaQuery("(width >= 80rem)");
  const showRail = !hideRail && wideShelf;
  const [railVisited, setRailVisited] = useState(false);
  useEffect(() => { if (showRail) setRailVisited(true); }, [showRail]);
  const wideMain = ["/admin", "/studio", "/media", "/live", "/projects", "/boards", "/events", "/play"].includes(path) || activePage === "developers" || path === "/messages" || path.startsWith("/messages/");

  return (
    <>
    <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-(--layer-overlay) focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-full focus:bg-primary focus:px-4 focus:text-primary-foreground">{t("nav.skipToContent")}</a>
    <div data-workspace-shell className={cn("social-shell", hideRail && "social-task", wideMain && "room-task-wide")}>
      <div data-workspace-navigation className="social-navigation room-navigation fixed inset-x-0 bottom-0 z-(--layer-nav) border-t border-border-light bg-card/95 px-[max(0.5rem,env(safe-area-inset-left))] pt-1.5 pr-[max(0.5rem,env(safe-area-inset-right))] pb-[calc(0.375rem+env(safe-area-inset-bottom))] backdrop-blur-md md:sticky md:top-0 md:col-start-1 md:row-start-1 md:flex md:flex-col md:overflow-y-auto md:overscroll-contain md:border-t-0 md:bg-transparent md:px-2.5 md:py-3 md:backdrop-blur-none lg:px-3">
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
        <nav aria-label={t("nav.primary")} className="grid grid-cols-5 gap-0.5 md:flex md:flex-col md:items-center md:gap-1 lg:items-stretch">
          {destinations.map(({ page, to, label: labelKey, icon: Icon, mobileHidden }) => { const label = t(labelKey as MessageKey);
            const active = activePage === page;
            const badgeCount = page === "notifications" ? unreadCount : page === "messages" ? chatUnreadCount : 0;
            const showBadge = badgeCount > 0;
            return (
              <Fragment key={page}>
              {page === "bookmarks" && <div className="workspace-nav-group hidden lg:block" aria-hidden="true" />}
              <Link
                {...(page === "profile" ? profileLink : { to })}
                aria-current={active ? "page" : undefined}
                aria-label={showBadge ? `${label}, ${t("count.unread", { count: badgeCount })}` : label}
                className={cn(
                  "workspace-nav-link relative flex min-h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[0.625rem] font-medium transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-surface-hover md:size-11 md:flex-row md:justify-center md:gap-3.5 md:px-0 lg:h-11 lg:w-full lg:justify-start lg:px-3.5",
                  mobileHidden && "hidden md:flex",
                  active
                    ? "bg-surface-hover font-semibold text-foreground md:border md:border-border-light md:bg-card md:shadow-(--shadow-card)"
                    : "text-foreground",
                )}
              >
                <span className="workspace-nav-marker" aria-hidden="true" />
                <span className="relative">
                  <Icon data-nav-icon={page} className="size-[22px] shrink-0 md:size-5" strokeWidth={active ? 2.2 : 1.7} aria-hidden="true" />
                  {showBadge && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -right-2 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-bold tabular-nums text-primary-foreground"
                    >
                      {badgeCount > 99 ? "99+" : badgeCount}
                    </span>
                  )}
                </span>
                <span className="room-nav-label min-w-0 max-w-full truncate md:sr-only lg:not-sr-only lg:text-sm lg:leading-5">{label}</span>
              </Link>
              {page === "search" && (
                <button
                  type="button"
                  onClick={focusComposer}
                  className="workspace-compose v3-press grid size-11 place-items-center justify-self-center rounded-2xl bg-primary text-primary-foreground shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
                >
                  <Plus className="size-6" aria-hidden="true" />
                  <span className="sr-only">{t("design.newPost")}</span>
                </button>
              )}
              </Fragment>
            );
          })}
        </nav>

        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          aria-controls="shell-more-nav"
          onClick={openMore}
          className={cn(
            "mt-1 hidden size-11 shrink-0 cursor-pointer items-center justify-center gap-3.5 rounded-(--radius-control) text-sm font-medium hover:bg-surface-hover md:flex md:self-center lg:w-full lg:justify-start lg:px-3.5",
            activeInMore && "bg-card font-semibold shadow-(--shadow-card)",
          )}
        >
          <CircleEllipsis className="size-5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
          <span className="sr-only lg:not-sr-only">{t("nav.more")}</span>
        </button>
        <button
          type="button"
          onClick={focusComposer}
          aria-label={t("design.newPost")}
          className="workspace-compose v3-press mt-4 hidden size-11 shrink-0 cursor-pointer items-center justify-center self-center rounded-full bg-primary text-[15px] font-semibold text-primary-foreground transition-colors hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:flex lg:h-11 lg:w-full lg:self-stretch"
        >
          <PenLine className="size-5 shrink-0 lg:hidden" strokeWidth={1.8} aria-hidden="true" />
          <span className="sr-only lg:not-sr-only">{t("design.newPost")}</span>
        </button>
        <div className="mt-auto hidden flex-col gap-1 pt-4 md:flex md:items-center lg:items-stretch">
          <section className="hidden lg:grid"><FeedbackDialog /></section>
          {me && (
            <Link
              {...profileLink}
              aria-label={me.username ? `${me.name} (@${me.username})` : me.name}
              aria-current={activePage === "profile" ? "page" : undefined}
              className="workspace-account-card flex min-h-11 items-center justify-center gap-3 rounded-[10px] p-1.5 transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:justify-start lg:px-3"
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

      <div data-overlay-scroll-lock data-scroll-restoration-id="workspace-content" className="social-content min-w-0 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-5 md:col-start-2 md:row-start-1 md:w-full md:pb-6">
        <header className="workspace-mobile-header sticky top-0 z-(--layer-sticky) -mx-4 flex min-h-12 items-center justify-between border-b border-border-light bg-background/85 px-4 backdrop-blur-md sm:-mx-5 sm:px-5 lg:hidden">
          <button
            type="button"
            aria-label={t("nav.more")}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-controls="shell-more-nav"
            onClick={openMore}
            className="grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring md:hidden"
          >
            {me ? (
              <UserAvatar name={me.name} image={me.image} size="sm"
                className={cn("size-8", drawerActive && "ring-2 ring-primary ring-offset-2 ring-offset-background")} />
            ) : <UserRound aria-hidden="true" className="size-5" />}
          </button>
          <Link
            to="/"
            className="inline-flex min-h-11 min-w-0 items-center rounded-full px-1 text-lg text-foreground transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:hidden"
          >
            <BrandWordmark />
          </Link>
          <div className="ml-auto flex items-center gap-1 [&_button]:min-h-11 [&_button]:min-w-11">
            {!phone && <button
              type="button"
              aria-label={t("design.commandPalette")}
              aria-keyshortcuts="Control+K Meta+K"
              onClick={() => setPaletteOpen(true)}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <Command className="size-5" aria-hidden="true" />
              <kbd className="hidden rounded-md border border-border bg-secondary px-1.5 py-0.5 font-sans text-xs font-semibold lg:inline">
                Ctrl K
              </kbd>
            </button>}
            <FeedbackDialog compact />
            <ModeToggle />
          </div>
        </header>
        <main id="main-content" lang={lang} className={cn("mx-auto w-full min-w-0", wideMain ? "max-w-none" : "max-w-[51.25rem]")} tabIndex={-1}>
          <OfflineConnectionBanner />
          {NativePolicyIntro&&myId&&nativeGroupEnabled()&&nativeIntroPath(location.pathname)&&
            !shouldRedirectToOnboarding({pathname:location.pathname,state:getOnboardingState(myId),interests:interestsQuery.data?.slugs})&&
            <Suspense fallback={null}><NativePolicyIntro ownerId={myId}/></Suspense>}
          {children}
        </main>
      </div>

      {(showRail || railVisited) && <RightRail visible={showRail} />}

      {moreOpen && (
        <OverlayPortal>
        <div
          className="fixed inset-0 z-(--layer-overlay) flex bg-black/50 md:items-center md:justify-center md:p-4"
          role="presentation"
          onClick={() => setMoreOpen(false)}
        >
          <div
            ref={moreRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("design.moreNavigation")}
            className="profile-drawer v3-enter w-full max-w-md overflow-y-auto overscroll-contain border-border bg-popover p-3 shadow-(--shadow-card) md:max-h-[calc(100dvh-2rem)] md:rounded-xl md:border"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="flex items-center justify-between pl-3">
              {phone && me ? (
                <Link {...profileLink} onClick={() => setMoreOpen(false)}
                  className="flex min-w-0 flex-1 items-center gap-3 py-5">
                  <UserAvatar name={me.name} image={me.image} />
                  <span className="min-w-0">
                    <strong className="block truncate text-lg">{me.name}</strong>
                    {me.username && <span className="block truncate text-sm text-muted-foreground">@{me.username}</span>}
                  </span>
                </Link>
              ) : <h2 className="text-lg font-semibold">{t("nav.more")}</h2>}
              <button type="button" aria-label={t("common.close")} onClick={() => setMoreOpen(false)}
                className="grid size-11 cursor-pointer place-items-center rounded-full hover:bg-muted">
                <X className="size-5" aria-hidden="true" />
              </button>
            </header>
            <form
              className="relative my-2"
              onSubmit={event => {
                event.preventDefault();
                if (moreMatches.length !== 1) return;
                setMoreOpen(false);
                const match = moreMatches[0]!;
                void navigate(match.page === "profile" ? profileLink : { to: match.to });
              }}
            >
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <input
                type="search"
                value={moreQuery}
                maxLength={80}
                placeholder={t("nav.search")}
                aria-label={t("service.find")}
                aria-controls="shell-more-nav"
                onChange={event => setMoreQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
                    event.preventDefault();
                  }
                }}
                className="min-h-11 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring md:text-sm"
              />
            </form>
            <nav id="shell-more-nav" aria-label={t("design.moreNavigation")} className="divide-y divide-border">
              {moreTerm ? (
                moreMatches.length ? (
                  <ul className="grid gap-0.5">
                    {moreMatches.map(({ page, to, label, icon: Icon }) => (
                      <li key={page}>
                        <Link {...(page === "profile" ? profileLink : { to })} aria-current={page === activePage ? "page" : undefined}
                          onClick={() => setMoreOpen(false)}
                          className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm [overflow-wrap:anywhere] hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-primary-text">
                          <Icon className="size-4 shrink-0" aria-hidden="true" />
                          {t(label)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <p role="status" className="px-3 py-3 text-sm text-muted-foreground">{t("chat.noResults")}</p>
              ) : (
                <>
                  {phone && <section className="grid gap-1 border-t border-border py-3">
                    {mobileExtras.map(({ page, to, label, icon: Icon }) => (
                      <Link key={page} {...(page === "profile" ? profileLink : { to })} aria-current={page === activePage ? "page" : undefined}
                        onClick={() => setMoreOpen(false)}
                        className="flex min-h-12 items-center gap-4 rounded-lg px-3 font-semibold hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-primary-text">
                        <Icon className="size-5" aria-hidden="true" />
                        {t(label)}
                      </Link>
                    ))}
                  </section>}
                  {moreGroups.map(({ title, icon: Icon, pages }) => {
                    const links = visibleMoreDestinations.filter(d => pages.some(page => page === d.page));
                    if (!links.length) return null;
                    const expanded = expandedGroup === title;
                    return (
                      <section key={title} className="py-1">
                        <button type="button" aria-expanded={expanded}
                          onClick={() => setExpandedGroup(expanded ? null : title)}
                          className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm font-semibold hover:bg-muted">
                          <Icon className="size-5" strokeWidth={1.7} aria-hidden="true" />
                          {t(title)}
                          <ChevronDown className={cn("shell-chevron ml-auto size-4", expanded && "rotate-180")} aria-hidden="true" />
                        </button>
                        {expanded && links.map(({ page, to, label, icon: ItemIcon }) => (
                          <Link key={page} to={to} aria-current={page === activePage ? "page" : undefined}
                            onClick={() => setMoreOpen(false)}
                            className="flex min-h-11 items-center gap-3 rounded-lg pr-3 pl-11 text-sm hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-primary-text">
                            <ItemIcon className="size-4 shrink-0" aria-hidden="true" />
                            {t(label)}
                          </Link>
                        ))}
                      </section>
                    );
                  })}
                </>
              )}
            </nav>
            {phone && !moreTerm && <button type="button" onClick={() => { setMoreOpen(false); setPaletteOpen(true); }}
              className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground hover:bg-muted">
              <Command className="size-5" aria-hidden="true" />
              {t("design.commandPalette")}
            </button>}
            <button type="button" onClick={() => { setMoreOpen(false); setShortcutsOpen(true); }}
              className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground hover:bg-muted">
              <CircleHelp className="size-5" aria-hidden="true" />
              {t("nav.shortcutsShort")}
            </button>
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
            className="v3-enter flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-[14px] border border-border bg-popover shadow-(--shadow-card)"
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
    </>
  );
}
