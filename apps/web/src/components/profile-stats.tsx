import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { FollowButton } from "@/components/follow-button";
import type { Profile } from "@/components/profile-header";
import { RichText } from "@/components/rich-text";
import { PeopleSkeleton } from "@/components/skeletons";
import { UserAvatar } from "@/components/user-avatar";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

type PeopleList = "followers" | "following";

function PeoplePanel({
  profile,
  list,
  previewAsOther,
  id,
}: {
  profile: Profile;
  list: PeopleList;
  previewAsOther: boolean;
  id: string;
}) {
  const { t } = useI18n();
  const [offset, setOffset] = useState(0);
  const input = { userId: profile.id, limit: 20, offset, previewAsOther: previewAsOther || undefined };
  const followers = useQuery({
    ...trpc.user.followers.queryOptions(input),
    enabled: list === "followers",
  });
  const following = useQuery({
    ...trpc.user.following.queryOptions(input),
    enabled: list === "following",
  });
  const query = list === "followers" ? followers : following;
  const title = list === "followers" ? t("profile.followersTitle") : t("profile.followingTitle");

  return (
    <section id={id} aria-label={title} className="border-t border-border p-3 sm:p-4">
      <h3 className="px-2 pb-2 text-base font-semibold">{title}</h3>
      {query.isPending ? (
        <PeopleSkeleton />
      ) : query.isError ? (
        <p className="px-2 py-3 text-sm text-destructive" role="alert">
          {t("profile.couldNotLoadList")}
          <Button type="button" variant="ghost" size="sm" onClick={() => void query.refetch()}>
            {t("common.tryAgain")}
          </Button>
        </p>
      ) : query.data.items.length === 0 && query.data.nextOffset === null && offset === 0 ? (
        <p className="px-2 py-3 text-sm text-muted-foreground">
          {list === "followers"
            ? t("profile.noFollowers")
            : profile.isSelf
              ? t("profile.noFollowingSelf")
              : t("profile.notFollowingAnyone", { name: profile.name })}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border-light">
            {query.data.items.map((person) => (
              <li key={person.id} className="flex min-w-0 flex-wrap items-center gap-2 px-2 py-2.5">
                <Link
                  to="/users/$userId"
                  params={{ userId: person.id }}
                  className="flex min-h-11 min-w-0 flex-1 basis-32 items-center gap-3 rounded-xl hover:text-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <UserAvatar name={person.name} image={person.image} className="size-10 text-sm" />
                  <span className="min-w-0">
                    <strong className="block truncate text-body leading-5 font-semibold">{person.name}</strong>
                    {person.username && (
                      <span className="block truncate text-sm text-muted-foreground">@{person.username}</span>
                    )}
                    {person.bio && (
                      <span className="mt-0.5 block truncate text-sm text-muted-foreground"><RichText content={person.bio} mode="snippet" /></span>
                    )}
                  </span>
                </Link>
                {!person.isSelf && (
                  <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
                )}
              </li>
            ))}
          </ul>
          {(query.data.nextOffset !== null || offset > 0) && (
            <footer className="mt-2 flex flex-wrap justify-center gap-2">
              {offset > 0 && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setOffset(0)}>
                  {t("profile.backToStart")}
                </Button>
              )}
              {query.data.nextOffset !== null && (
                <Button type="button" variant="outline" size="sm" onClick={() => setOffset(query.data.nextOffset ?? 0)}>
                  {t("profile.showMorePeople")}
                </Button>
              )}
            </footer>
          )}
        </>
      )}
    </section>
  );
}

export function ProfileStats({ profile, previewAsOther }: { profile: Profile; previewAsOther: boolean }) {
  const { t, formatNumber } = useI18n();
  const [selection, setSelection] = useState<PeopleList | null>(null);
  const panelId = useId();
  // Redacting either count must also remove its cached list from the UI.
  const active = (selection === "followers" && profile.followerCount === null)
    || (selection === "following" && profile.followingCount === null) ? null : selection;
  const lists = [
    { id: "followers", label: t("profile.followersTitle"), count: profile.followerCount },
    { id: "following", label: t("profile.followingTitle"), count: profile.followingCount },
  ] as const;

  if (profile.postCount === null && lists.every(({ count }) => count === null)) return null;

  return (
    <>
      <ul className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 px-2 pb-2 @lg:gap-x-4 @lg:px-4">
        {profile.postCount != null && (
          <li className="flex min-h-11 min-w-0 max-w-full items-center gap-1 px-1.5 py-1 text-sm @md:gap-1.5 @md:px-2">
            <strong className="font-semibold tabular-nums">{formatNumber(profile.postCount)}</strong>
            <small className="text-sm text-muted-foreground">{t("profile.tabsPosts")}</small>
          </li>
        )}
        {lists.map(({ id, label, count }) => count !== null && (
          <li key={id} className="min-w-0 max-w-full">
            <button
              type="button"
              aria-expanded={active === id}
              aria-controls={active === id ? panelId : undefined}
              onClick={() => setSelection(active === id ? null : id)}
              className="group flex min-h-11 min-w-11 max-w-full cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1 @md:gap-1.5 @md:px-2 text-start text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-expanded:bg-accent aria-expanded:text-primary-text motion-reduce:transition-none"
            >
              <strong className="font-semibold tabular-nums">{formatNumber(count)}</strong>
              <small className="min-w-0 wrap-anywhere text-sm text-muted-foreground group-aria-expanded:text-primary-text">{label}</small>
              <ChevronDown className="profile-chevron size-3.5 shrink-0 text-muted-foreground group-aria-expanded:rotate-180 group-aria-expanded:text-primary-text" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {active && <PeoplePanel key={active} id={panelId} profile={profile} list={active} previewAsOther={previewAsOther} />}
    </>
  );
}
