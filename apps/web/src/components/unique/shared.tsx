import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Bell, Search, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { EmptyBox, ErrorLine, LoadingLine, inputCls, labelCls, useInvalidate, type PersonUser } from "@/components/extras/shared";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { usePickerSearch } from "@/lib/picker-search";
import { trpc } from "@/utils/trpc";

export type UniquePerson = PersonUser & { bio?: string | null };

export function PersonLine({ user }: { user: UniquePerson | null | undefined }) {
  const { t } = useI18n();
  if (!user) return <span className="text-sm text-muted-foreground">{t("unique.askAnonymous")}</span>;
  return (
    <Link
      to="/users/$userId"
      params={{ userId: user.id }}
      className="inline-flex min-h-11 items-center gap-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <UserAvatar name={user.name} image={user.image} />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{user.name}</span>
        {user.username && (
          <span className="block truncate text-sm text-muted-foreground">@{user.username}</span>
        )}
      </span>
    </Link>
  );
}

const NOTIF_KEYS: Record<string, MessageKey> = {
  capsule_opened: "unique.notifCapsuleOpened",
  ask_received: "unique.notifAskReceived",
  ask_answered: "unique.notifAskAnswered",
  proposal_reviewed: "unique.notifProposalReviewed",
  project_application: "unique.notifProjectApplication",
  project_accepted: "unique.notifProjectAccepted",
  goal_joined: "unique.notifGoalJoined",
  story_countdown_ended: "beta1.notifCountdownEnded",
};

function notifLink(kind: string, payload: any): { to: string; search?: Record<string, string> } {
  switch (kind) {
    case "capsule_opened":
      return { to: "/time-capsule" };
    case "ask_received":
    case "ask_answered":
      return { to: "/ask" };
    case "proposal_reviewed":
      return { to: "/daily" };
    case "project_application":
    case "project_accepted":
      return payload?.projectId
        ? { to: "/projects", search: { project: String(payload.projectId) } }
        : { to: "/projects" };
    case "goal_joined":
      return { to: "/common-ground" };
    case "story_countdown_ended":
      return { to: "/home" };
    default:
      return { to: "/home" };
  }
}

/** Etap 4 notifications strip (own table; see docs/unique.md). */
export function UniqueNotifications() {
  const { t } = useI18n();
  const invalidate = useInvalidate();
  const query = useQuery(trpc.unique.notifications.queryOptions());
  const markRead = useMutation(
    trpc.unique.markNotificationsRead.mutationOptions({ onSuccess: () => void invalidate() }),
  );
  const items = query.data?.items ?? [];
  if (!items.length) return null;
  return (
    <div className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
          <Bell className="size-5 text-primary-text" aria-hidden="true" />
          {t("unique.notifTitle")}
          {(query.data?.unreadCount ?? 0) > 0 && (
            <span className="text-sm font-medium text-primary-text">({query.data!.unreadCount})</span>
          )}
        </h2>
        {(query.data?.unreadCount ?? 0) > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-11 rounded-full font-semibold"
            disabled={markRead.isPending}
            onClick={() => markRead.mutate()}
          >
            {t("unique.notifMarkRead")}
          </Button>
        )}
      </div>
      <ul className="mt-3 divide-y divide-border">
        {items.slice(0, 8).map((item) => {
          const link = notifLink(item.kind, item.payload);
          return (
            <li key={item.id}>
              <Link
                to={link.to as never}
                search={link.search as never}
                className={`flex min-h-11 items-center gap-2 py-2 text-sm focus-visible:outline-2 focus-visible:outline-ring ${item.readAt ? "text-muted-foreground" : "font-medium"}`}
              >
                {item.actor && <UserAvatar name={item.actor.name} image={item.actor.image} />}
                <span>{t(NOTIF_KEYS[item.kind] ?? "unique.notifTitle")}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Search-and-pick people (capsule recipients, ask target). */
export function UserPicker({
  label,
  hideVisibleLabel = false,
  placeholder,
  selected,
  onChange,
  max = 20,
  excludeIds = [],
}: {
  label: string;
  hideVisibleLabel?: boolean;
  placeholder: string;
  selected: UniquePerson[];
  onChange: (people: UniquePerson[]) => void;
  max?: number;
  excludeIds?: string[];
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const search = usePickerSearch(query);
  const results = useQuery({
    ...trpc.user.search.queryOptions({ query: search.query, sort: "popular" }),
    enabled: search.enabled && selected.length < max,
  });
  const selectedIds = new Set(selected.map((p) => p.id));
  const candidates = ((search.enabled && results.isSuccess ? results.data ?? [] : []) as UniquePerson[]).filter(
    (p) => !selectedIds.has(p.id) && !excludeIds.includes(p.id),
  );
  return (
    <div>
      <label htmlFor={inputId} className={labelCls}>
        <span className={hideVisibleLabel ? "sr-only" : undefined}>{label}</span>
      </label>
      <div className="workspace-picker-search">
        <Search className="size-4" aria-hidden="true"/>
        <input
          id={inputId}
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={placeholder}
          className={inputCls.replace("px-3", "ps-10 pe-11")}
          maxLength={60}
          disabled={selected.length >= max}
        />
        {query && <button type="button" className="workspace-picker-clear" aria-label={t("common.clear")} onClick={() => {setQuery(""); inputRef.current?.focus();}}><X className="size-4" aria-hidden="true"/></button>}
      </div>
      {selected.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {selected.map((person) => (
            <li key={person.id} className="min-w-0 max-w-full">
              <button
                type="button"
                onClick={() => onChange(selected.filter((p) => p.id !== person.id))}
                className="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 rounded-full border border-primary bg-primary/10 font-semibold text-primary-text px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-pressed="true"
              >
                <UserAvatar name={person.name} image={person.image} />
                <span className="min-w-0 truncate">{person.name}</span>
                <span aria-hidden="true" className="shrink-0">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim().length >= 2 && selected.length < max && (
        <div className="workspace-picker-results">
        {search.waiting || results.isPending ? <LoadingLine/> : results.isError ? <><ErrorLine/><Button type="button" variant="ghost" onClick={() => void results.refetch()}>{t("common.tryAgain")}</Button></> : !candidates.length ? <EmptyBox>{t("extras.discoverEmpty")}</EmptyBox> : <ul>
          {candidates.slice(0, 8).map((person) => (
            <li key={person.id}>
              <button
                type="button"
                disabled={selected.length >= max}
                onClick={() => {
                  onChange([...selected, person].slice(0, max));
                  setQuery("");
                  inputRef.current?.focus();
                }}
                className="workspace-picker-result text-sm"
              >
                <UserAvatar name={person.name} image={person.image} />
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{person.name}</span>
                  {person.username && (
                    <span className="block truncate text-muted-foreground">@{person.username}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>}
        </div>
      )}
    </div>
  );
}
