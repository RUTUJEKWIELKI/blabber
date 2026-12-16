import { Button } from "@blabber/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { trendingTags } from "@/lib/feed-ui";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { FollowButton } from "./follow-button";
import { UserAvatar } from "./user-avatar";

// A disclosure, not a second feed. Opening it never follows an account,
// alters the selected stream, or inserts an item into Following.
export function FollowingStarter() {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);

  return (
    <section className="min-w-0 max-w-full">
      <Button
        type="button"
        variant="outline"
        className="min-h-11 max-w-full rounded-full px-4 whitespace-normal"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {t("home.previewSuggestions")}
        <ChevronDown aria-hidden="true" className={open ? "size-4 rotate-180" : "size-4"} />
      </Button>
      <section id={id} hidden={!open} className="mt-4 max-w-sm rounded-2xl border border-border p-4 text-left">
        {open && <StarterContent />}
      </section>
    </section>
  );
}

function StarterContent() {
  const { t } = useI18n();
  // Recheck on each open, even when the desktop rail already has data.
  // Never render stale results while revalidating an old permission set.
  const people = useQuery(trpc.user.suggestions.queryOptions({ limit: 5 }, { refetchOnMount: "always" }));
  const topics = useQuery(trpc.post.trendingHashtags.queryOptions({ limit: 8 }, { refetchOnMount: "always" }));

  if (people.isError || topics.isError || people.isPaused || topics.isPaused) {
    return (
      <>
        <p className="text-sm" role="alert">{t("error.generic")}</p>
        <Button type="button" className="mt-2 min-h-11" variant="outline"
          onClick={() => { void people.refetch(); void topics.refetch(); }}>
          {t("common.tryAgain")}
        </Button>
      </>
    );
  }
  if (people.isPending || topics.isPending || people.isFetching || topics.isFetching) {
    return <p className="text-sm text-muted-foreground" role="status">{t("common.loading")}</p>;
  }

  const tags = trendingTags(topics.data).slice(0, 4);
  const accounts = people.data.filter(person => !person.isSelf && !person.isFollowing).slice(0, 3);

  if (!accounts.length && !tags.length) {
    return <p className="text-sm text-muted-foreground" role="status">{t("shell.noSuggestions")}</p>;
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">{t("home.previewSuggestionsHint")}</p>
      {accounts.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">{t("nav.peopleToFollow")}</h3>
          <ul className="mt-1 divide-y divide-border">
            {accounts.map(person => (
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <Link to="/users/$userId" params={{ userId: person.id }}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg text-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                  <UserAvatar name={person.name} image={person.image} size="sm" />
                  <strong className="min-w-0 truncate">{person.name}</strong>
                </Link>
                <FollowButton userId={person.id} name={person.name} isFollowing={person.isFollowing} />
              </li>
            ))}
          </ul>
        </>
      )}
      {tags.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">{t("explore.trendingHashtags")}</h3>
          <ul className="mt-1 flex flex-wrap gap-2">
            {tags.map(({ tag }) => (
              <li key={tag} className="min-w-0 max-w-full">
                <Link to="/tags/$tag" params={{ tag }}
                  className="flex min-h-11 items-center rounded-full bg-accent px-3 text-sm text-primary-text wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                  #{tag}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
