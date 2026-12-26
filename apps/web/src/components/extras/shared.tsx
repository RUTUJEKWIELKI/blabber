import "@/components/workspace-states.css";
import { beginPrivateConversation, nativeRequiredCreationInput } from "@/lib/e2ee/private-entry";
import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertCircle, Inbox, MessageCircle, Search, X } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { usePickerSearch } from "@/lib/picker-search";
import { trpc } from "@/utils/trpc";

export const inputCls =
  "mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus-visible:border-primary focus-visible:ring-[3px] focus-visible:ring-primary/15 focus-visible:outline-none";
export const labelCls = "block text-sm font-medium";
export const panelCls = "rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4 sm:p-5";
export const chipCls =
  "inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export type PersonUser = {
  id: string;
  name: string;
  username: string | null;
  image: string | null;
  bio?: string | null;
  followerCount?: number | null;
  isSelf?: boolean;
  isFollowing?: boolean;
};

export function PageHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <header className="room-section-heading">
      <h1>{title}</h1>
      <p className="room-section-description">{subtitle}</p>
    </header>
  );
}

export function EmptyBox({ children }: { children: ReactNode }) {
  return <div className="workspace-list-state"><span className="workspace-state-symbol"><Inbox aria-hidden="true"/></span><span>{children}</span></div>;
}

export function LoadingLine() {
  const { t } = useI18n();
  return <div className="workspace-list-loading" role="status" aria-busy="true"><span className="workspace-load-status">{t("common.loading")}</span>{[0,1].map(row=><div key={row} className="workspace-load-row" aria-hidden="true"><i/><span><b/><b/></span></div>)}</div>;
}

export function ErrorLine() {
  const { t } = useI18n();
  return <div className="workspace-list-error" role="alert"><AlertCircle aria-hidden="true"/><span>{t("extras.loadError")}</span></div>;
}

/** Translated interest name; unknown slugs fall back to the slug itself. */
export function useInterestName() {
  const { t } = useI18n();
  return (slug: string) => {
    const key = `interest.${slug}` as MessageKey;
    const label = t(key);
    return label === key ? slug : label;
  };
}

export function SharedLine({ shared }: { shared?: string[] }) {
  const { t, language } = useI18n();
  const interestName = useInterestName();
  if (!shared?.length) return null;
  return (
    <span className="block text-xs font-medium text-primary-text">
      {t("extras.cgShared", { list: new Intl.ListFormat(language).format(shared.map(interestName)) })}
    </span>
  );
}

export function MessageButton({ userId }: { userId: string }) {
  const { t, tError } = useI18n();
  const navigate = useNavigate();
  const createDm = useMutation(
    trpc.chat.createDm.mutationOptions({
      onSuccess: async (result) => {
        await navigate({ to: "/messages/$conversationId", params: { conversationId: result.conversationId } });
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="min-h-11 shrink-0 rounded-full font-semibold"
      disabled={createDm.isPending}
      onClick={() => beginPrivateConversation(() => createDm.mutate({ userId, ...nativeRequiredCreationInput() }))}
    >
      <MessageCircle className="size-4" aria-hidden="true" /> {t("extras.cgMessage")}
    </Button>
  );
}

/** One person row: avatar, name, shared interests, follow + message actions. */
export function PersonRow({
  user,
  shared,
  score,
}: {
  user: PersonUser;
  shared?: string[];
  score?: number;
}) {
  const { t, formatNumber } = useI18n();
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <Link
        to="/users/$userId"
        params={{ userId: user.id }}
        className="flex min-h-11 min-w-0 flex-[1_1_12rem] items-center gap-3 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <UserAvatar name={user.name} image={user.image} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{user.name}</span>
          {user.username && (
            <span className="block truncate text-sm text-muted-foreground">@{user.username}</span>
          )}
          {user.bio && <span className="block truncate text-sm text-muted-foreground"><RichText content={user.bio} mode="snippet" /></span>}
          <SharedLine shared={shared} />
          <span className="block text-xs text-muted-foreground">
            {[
              user.followerCount != null ? t("count.followers", { count: user.followerCount }) : null,
              typeof score === "number" && score > 0 ? t("extras.cgMatch", { count: formatNumber(score) }) : null,
            ].filter(Boolean).join(" · ")}
          </span>
        </span>
      </Link>
      {!user.isSelf && (
        <span className="flex max-w-full flex-wrap gap-2">
          <MessageButton userId={user.id} />
          <FollowButton userId={user.id} name={user.name} isFollowing={Boolean(user.isFollowing)} />
        </span>
      )}
    </li>
  );
}

/** Search people by name/username and pick one (authors, co-authors). */
export function UserSearchPicker({
  label,
  placeholder,
  excludeIds = [],
  onPick,
}: {
  label: string;
  placeholder: string;
  excludeIds?: string[];
  onPick: (user: PersonUser) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const settled = usePickerSearch(query);
  const results = useQuery({ ...trpc.user.search.queryOptions({ query: settled.query }), enabled: settled.enabled });
  const people = settled.enabled && results.isSuccess ? ((results.data ?? []) as PersonUser[]).filter(person => !excludeIds.includes(person.id)) : [];
  const visible = query.trim().length >= 2;
  const pick = (person: PersonUser) => {
    if (!settled.enabled || !results.isSuccess) return;
    onPick(person); setQuery(""); inputRef.current?.focus();
  };
  return <div className="min-w-0">
    <label htmlFor={id} className={labelCls}>{label}</label>
    <div className="workspace-picker-search"><Search className="size-4" aria-hidden="true"/>
      <input id={id} ref={inputRef} value={query} maxLength={60} autoComplete="off" onChange={event => setQuery(event.target.value)} placeholder={placeholder} className={inputCls.replace("px-3", "ps-10 pe-11")} aria-controls={visible ? id+"-results" : undefined} onKeyDown={event => {
        if (event.key === "ArrowDown" && people.length) { event.preventDefault(); listRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }
        if (event.key === "Enter" && visible) { event.preventDefault(); if (people.length === 1) pick(people[0]!); }
      }}/>
      {query && <button type="button" className="workspace-picker-clear" aria-label={t("common.clear")} onClick={() => {setQuery(""); inputRef.current?.focus();}}><X size={17} aria-hidden="true"/></button>}
    </div>
    {visible && <div id={id+"-results"} ref={listRef} className="workspace-picker-results" aria-busy={settled.waiting || results.isPending}>
      {settled.waiting || results.isPending ? <LoadingLine/> : results.isError ? <><ErrorLine/><Button type="button" variant="ghost" className="min-h-11 m-2" onClick={()=>void results.refetch()}>{t("common.tryAgain")}</Button></> : !people.length ? <EmptyBox>{t("extras.discoverEmpty")}</EmptyBox> : <ul>{people.map(person => <li key={person.id}><button type="button" className="workspace-picker-result" onClick={() => pick(person)}><UserAvatar name={person.name} image={person.image} size="sm"/><span><span className="block truncate text-sm font-semibold">{person.name}</span>{person.username && <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>}</span></button></li>)}</ul>}
    </div>}
  </div>;
}

/** Copy a link and toast the result; clipboard failures stay honest. */
export function useCopyLink() {
  const { t } = useI18n();
  return async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("extras.linkCopied"));
    } catch {
      toast.error(t("extras.loadError"));
    }
  };
}

export function useInvalidate() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries();
  };
}
