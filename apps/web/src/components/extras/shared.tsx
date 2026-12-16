import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { MessageCircle, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { FollowButton } from "@/components/follow-button";
import { RichText } from "@/components/rich-text";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n, type MessageKey } from "@/lib/i18n";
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
    <div className="sticky top-0 z-(--layer-sticky) -mx-1 bg-background/90 px-1 py-3 backdrop-blur-sm">
      <h1 className="text-[21px] leading-7 font-[650] tracking-[-0.01em]">{title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

export function EmptyBox({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-8 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function LoadingLine() {
  const { t } = useI18n();
  return (
    <p className="px-4 py-8 text-sm text-muted-foreground" role="status">
      {t("common.loading")}
    </p>
  );
}

export function ErrorLine() {
  const { t } = useI18n();
  return (
    <p className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
      {t("extras.loadError")}
    </p>
  );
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
      onClick={() => createDm.mutate({ userId })}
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
        className="flex min-w-0 flex-1 items-center gap-3 focus-visible:outline-2 focus-visible:outline-ring"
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
        <span className="flex shrink-0 flex-wrap gap-2">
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
  const results = useQuery({
    ...trpc.user.search.queryOptions({ query: query.trim() }),
    enabled: query.trim().length >= 2,
  });
  const people = ((results.data ?? []) as PersonUser[]).filter((person) => !excludeIds.includes(person.id));
  return (
    <div>
      <label className={labelCls}>
        {label}
        <span className="relative block">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            value={query}
            maxLength={60}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={placeholder}
            className={`${inputCls} pl-10`}
          />
        </span>
      </label>
      {query.trim().length >= 2 && (
        <div className="mt-2 overflow-hidden rounded-2xl border border-border">
          {results.isPending ? (
            <LoadingLine />
          ) : !people.length ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">{t("extras.discoverEmpty")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {people.map((person) => (
                <li key={person.id}>
                  <button
                    type="button"
                    className="flex min-h-11 w-full cursor-pointer items-center gap-3 px-4 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    onClick={() => {
                      onPick(person);
                      setQuery("");
                    }}
                  >
                    <UserAvatar name={person.name} image={person.image} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">{person.name}</span>
                      {person.username && (
                        <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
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
