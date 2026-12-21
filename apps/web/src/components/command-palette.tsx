import { useQuery } from "@tanstack/react-query";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useNavigate } from "@tanstack/react-router";
import {
  Activity,
  Bell,
  Bookmark,
  CalendarDays,
  CalendarRange,
  CircleHelp,
  Clapperboard,
  CodeXml,
  Compass,
  FileText,
  FolderKanban,
  Hash,
  Home,
  Hourglass,
  Image,
  LayoutGrid,
  MapPin,
  MessageCircle,
  MessagesSquare,
  Palette,
  PenLine,
  Radio,
  Rss,
  Search,
  Settings,
  Shield,
  Sparkles,
  Sprout,
  UserRound,
  Users,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { UserAvatar } from "@/components/user-avatar";
import { groupCommands, moveCommandSelection, type CommandItem } from "@/lib/design-v3";
import { useI18n } from "@/lib/i18n";
import { SHORTCUT_DESTINATIONS } from "@/lib/shortcuts";
import type { PersonSummary } from "@/lib/person";
import { useModal } from "@/lib/use-modal";
import { trpc } from "@/utils/trpc";

type PaletteItem = CommandItem & {
  icon: LucideIcon;
  run: () => void;
  hint?: string;
  avatar?: { name: string; image: string | null };
};

/** Icon per registry destination id (lib/shortcuts is the index). */
const DESTINATION_ICONS: Record<string, LucideIcon> = {
  home: Home,
  explore: Compass,
  search: Search,
  notifications: Bell,
  messages: MessageCircle,
  bookmarks: Bookmark,
  drafts: FileText,
  profile: UserRound,
  live: Radio,
  daily: CalendarDays,
  projects: FolderKanban,
  friends: Users,
  spaces: MessagesSquare,
  boards: LayoutGrid,
  studio: Clapperboard,
  feeds: Rss,
  events: CalendarRange,
  local: MapPin,
  ask: CircleHelp,
  "time-capsule": Hourglass,
  "common-ground": Sprout,
  common: UsersRound,
  media: Image,
  status: Activity,
  personalize: Palette,
  settings: Settings,
};

/**
 * Command palette (Ctrl/Cmd+K): pages, actions and people
 * (via the existing user.search API). Full keyboard support —
 * ArrowUp/ArrowDown, Enter, Escape — with combobox/listbox semantics.
 * The admin destination only appears for staff (admin.me in the shell).
 */
export function CommandPalette({
  open,
  onClose,
  isAdmin = false,
}: {
  open: boolean;
  onClose: () => void;
  isAdmin?: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useModal(open, onClose);
  const deferredQuery = useDeferredValue(query.trim());

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelected(0);
      // Focus after paint so the dialog is in the accessibility tree.
      const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(timer);
    }
  }, [open ]);

  const peopleQuery = useQuery({
    ...trpc.user.search.queryOptions({ query: deferredQuery, sort: "popular" }),
    enabled: open && deferredQuery.length >= 2,
    staleTime: 30_000,
  });

  const items = useMemo<PaletteItem[]>(() => {
    const go = (to: string) => () => {
      onClose();
      void navigate({ to: to as never });
    };

    // Full page index from the shared registry (A24): every section
    // in the navigation is findable here exactly once — the old
    // hand-written list missed most "More" destinations and listed
    // Settings as an action, duplicating the Actions header.
    const pages: PaletteItem[] = SHORTCUT_DESTINATIONS.map((destination) => ({
      id: destination.id,
      label: t(destination.labelKey),
      group: "pages",
      icon: DESTINATION_ICONS[destination.id] ?? Hash,
      keywords: destination.keywords,
      run: go(destination.path),
    }));
    // Destinations without a go-to shortcut still belong in the index.
    pages.push(
      {
        id: "apps",
        label: t("botOAuth.title"),
        group: "pages",
        icon: CodeXml,
        keywords: "oauth-apps-client-registration",
        run: go("/apps"),
      },
      {
        id: "developers",
        label: t("nav.developers"),
        group: "pages",
        icon: CodeXml,
        keywords: "developer-bot-api-tokens",
        run: go("/developers"),
      },
      {
        id: "stories",
        label: t("extras.storiesTitle"),
        group: "pages",
        icon: Sparkles,
        keywords: "story",
        run: go("/home"),
      },
      {
        id: "groups",
        label: t("extras.cgGroups"),
        group: "pages",
        icon: UsersRound,
        keywords: "group-channel-chat",
        run: go("/messages"),
      },
    );
    if (isAdmin) {
      pages.push({
        id: "admin",
        label: t("nav.admin"),
        group: "pages",
        icon: Shield,
        run: go("/admin"),
      });
    }

    const actions: PaletteItem[] = [
      {
        id: "action-new-post",
        label: t("design.newPost"),
        group: "actions",
        icon: PenLine,
        keywords: "write-compose",
        run: () => {
          onClose();
          void navigate({ to: "/home" }).then(() => {
            window.setTimeout(() => {
              document
                .querySelector<HTMLTextAreaElement>("[data-post-composer]")
                ?.focus();
            }, 60);
          });
        },
      },
    ];

    const people: PaletteItem[] = ((peopleQuery.data ?? []) as unknown as PersonSummary[]).map((person) => ({
      id: `person-${person.id}`,
      label: person.name,
      keywords: person.username ?? undefined,
      group: "people",
      icon: UserRound,
      hint: person.username ? `@${person.username}` : undefined,
      avatar: { name: person.name, image: person.image },
      run: () => {
        onClose();
        void navigate({ to: "/users/$userId", params: { userId: person.id } });
      },
    }));
    return [...actions, ...pages, ...people];
  }, [t, navigate, onClose, isAdmin, peopleQuery.data]);

  // Grouped for display: one header per group, score order inside.
  const sections = useMemo(() => groupCommands(query, items), [query, items]);
  const visible = useMemo(() => sections.flatMap((section) => section.items), [sections]);


  useEffect(() => {
    setSelected((current) =>
      visible.length === 0 ? -1 : Math.min(Math.max(current, 0), visible.length - 1),
    );
  }, [visible.length]);

  // Keep the keyboard selection visible while arrowing through the
  // (scrollable) full index.
  useEffect(() => {
    if (!open || selected < 0) return;
    document
      .getElementById(`command-option-${visible[selected]?.id}`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, selected, visible]);

  if (!open) return null;

  const groupLabel = (group: PaletteItem["group"]) =>
    group === "pages"
      ? t("design.commandPages")
      : group === "actions"
        ? t("design.commandActions")
        : t("design.commandPeople");

  function onKeyDown(event: React.KeyboardEvent) {
    // IME composition owns Enter/arrows until the candidate commits.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) =>
        moveCommandSelection(current, visible.length, event.key === "ArrowDown" ? 1 : -1),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      visible[selected]?.run();
    }
    // Escape / Tab trap / scroll lock / focus restore: useModal.
  }

  return (
    <OverlayPortal>
    <div
      className="fixed inset-0 z-(--layer-overlay) flex items-start justify-center bg-black/40 p-4 pt-[min(10dvh,4rem)]"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("design.commandPalette")}
        className="v3-enter flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-(--shadow-dialog)"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-4">
          <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={t("design.commandPlaceholder")}
            aria-label={t("design.commandPalette")}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            aria-activedescendant={
              selected >= 0 && visible[selected]
                ? `command-option-${visible[selected].id}`
                : undefined
            }
            className="min-h-14 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={onClose}
            className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div id="command-palette-list" role="listbox" aria-label={t("design.commandPalette")} className="max-h-[min(55dvh,32rem)] min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {visible.length === 0 ? (
            <p className="px-3 py-8 text-center text-[15px] text-muted-foreground" role="status">
              {peopleQuery.isFetching
                ? t("design.commandSearching")
                : t("design.commandEmpty", { query: query.trim() })}
            </p>
          ) : (
            sections.map((section) => (
              <div key={section.group} role="group" aria-label={groupLabel(section.group)}>
                <p aria-hidden="true" className="px-3 pt-3 pb-1 text-[13px] font-semibold text-muted-foreground">
                  {groupLabel(section.group)}
                </p>
                {section.items.map((item) => {
                  const index = visible.indexOf(item);
                  const Icon = item.icon;
                  const active = index === selected;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      id={`command-option-${item.id}`}
                      role="option"
                      aria-selected={active}
                      onMouseEnter={() => setSelected(index)}
                      onClick={() => item.run()}
                      className={`flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl px-3 text-left text-[15px] focus-visible:outline-2 focus-visible:outline-ring ${
                        active ? "bg-accent font-semibold text-foreground" : "text-foreground"
                      }`}
                    >
                      {item.avatar ? (
                        <UserAvatar name={item.avatar.name} image={item.avatar.image} size="sm" />
                      ) : (
                        <Icon className="size-5 shrink-0 text-foreground" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.hint && (
                        <span className="shrink-0 text-[13px] text-muted-foreground">{item.hint}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <p className="shrink-0 border-t border-border px-4 py-2 text-[13px] text-muted-foreground">
          {t("design.commandHint")}
        </p>
      </div>
    </div>
    </OverlayPortal>
  );
}
