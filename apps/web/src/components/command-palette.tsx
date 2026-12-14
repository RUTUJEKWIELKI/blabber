import { useQuery } from "@tanstack/react-query";
import { OverlayPortal } from "@blabber/ui/components/overlay";
import { useNavigate } from "@tanstack/react-router";
import {
  Bell,
  Bookmark,
  CalendarDays,
  Compass,
  FileText,
  FolderKanban,
  Hash,
  Home,
  MessageCircle,
  PenLine,
  Radio,
  Search,
  Settings,
  Shield,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";

import { UserAvatar } from "@/components/user-avatar";
import { moveCommandSelection, rankCommands, type CommandItem } from "@/lib/design-v3";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { PersonSummary } from "@/lib/person";
import { useModal } from "@/lib/use-modal";
import { trpc } from "@/utils/trpc";

type PaletteItem = CommandItem & {
  icon: LucideIcon;
  run: () => void;
  hint?: string;
  avatar?: { name: string; image: string | null };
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
    const page = (
      id: string,
      labelKey: MessageKey,
      to: string,
      icon: LucideIcon,
      keywords?: string,
    ): PaletteItem => ({ id, label: t(labelKey), group: "pages", icon, keywords, run: go(to) });

    const base: PaletteItem[] = [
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
      page("home", "nav.homeShort", "/home", Home),
      page("explore", "nav.explore", "/explore", Compass),
      page("search", "nav.search", "/search", Search),
      page("notifications", "nav.notifications", "/notifications", Bell),
      page("messages", "nav.messages", "/messages", MessageCircle, "chat-dm"),
      page("live", "nav.live", "/live", Radio),
      page("daily", "nav.daily", "/daily", CalendarDays),
      page("projects", "nav.projects", "/projects", FolderKanban),
      page("friends", "nav.friends", "/friends", Users),
      page("bookmarks", "nav.bookmarks", "/bookmarks", Bookmark),
      page("drafts", "nav.drafts", "/drafts", FileText),
      page("common-ground", "extras.commonGroundTitle", "/common-ground", Hash, "interests"),
      page("profile", "nav.profile", "/profile", UserRound),
      {
        id: "action-settings",
        label: t("nav.settings"),
        group: "actions",
        icon: Settings,
        run: go("/settings"),
      },
    ];
    if (isAdmin) base.push(page("admin", "nav.admin", "/admin", Shield));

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
    return [...base, ...people];
  }, [t, navigate, onClose, isAdmin, peopleQuery.data]);

  const visible = useMemo(() => rankCommands(query, items), [query, items]);

  useEffect(() => {
    setSelected((current) =>
      visible.length === 0 ? -1 : Math.min(Math.max(current, 0), visible.length - 1),
    );
  }, [visible.length]);

  if (!open) return null;

  const groupLabel = (group: PaletteItem["group"]) =>
    group === "pages"
      ? t("design.commandPages")
      : group === "actions"
        ? t("design.commandActions")
        : t("design.commandPeople");

  function onKeyDown(event: React.KeyboardEvent) {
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

  let lastGroup: PaletteItem["group"] | null = null;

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
        className="v3-enter w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-popover shadow-(--shadow-dialog)"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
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

        <div id="command-palette-list" role="listbox" aria-label={t("design.commandPalette")} className="max-h-[min(55dvh,32rem)] overflow-y-auto overscroll-contain p-2">
          {visible.length === 0 ? (
            <p className="px-3 py-8 text-center text-[15px] text-muted-foreground" role="status">
              {peopleQuery.isFetching ? t("design.commandSearching") : t("design.commandEmpty")}
            </p>
          ) : (
            visible.map((item, index) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              const Icon = item.icon;
              const active = index === selected;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <p className="px-3 pt-3 pb-1 text-[13px] font-semibold text-muted-foreground">
                      {groupLabel(item.group)}
                    </p>
                  )}
                  <button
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
                      <span className="shrink-0 text-[15px] text-muted-foreground">{item.hint}</span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <p className="border-t border-border px-4 py-2 text-[13px] text-muted-foreground">
          {t("design.commandHint")}
        </p>
      </div>
    </div>
    </OverlayPortal>
  );
}
