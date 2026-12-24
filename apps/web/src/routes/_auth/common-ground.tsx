import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, Hash, SlidersHorizontal, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EventCard, type EventItem } from "@/components/extras/event-card";
import { GoalsSection } from "@/components/unique/goals-section";
import { InterestPicker2 } from "@/components/unique/interest-picker2";
import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  MessageButton,
  PersonRow,
  SharedLine,
  panelCls,
  useInterestName,
  useInvalidate,
  type PersonUser,
} from "@/components/extras/shared";
import { DiscoveryHeading, DeskModes } from "@/components/discovery/desk";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { translate, useI18n, type MessageKey } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/common-ground")({
  component: CommonGroundPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.commonGround") }] }),
});

type GroupItem = {
  conversationId: string;
  type: string;
  name: string | null;
  description: string | null;
  imageUrl: string | null;
  memberCount: number;
  shared: string[];
};

function GroupRow({ group }: { group: GroupItem }) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const [subscribed, setSubscribed] = useState(false);
  const subscribe = useMutation(
    trpc.chat.subscribe.mutationOptions({
      onSuccess: async () => {
        setSubscribed(true);
        toast.success(t("extras.cgSubscribed"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const isChannel = group.type === "channel";
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <UserAvatar name={group.name ?? t(isChannel ? "extras.cgChannel" : "extras.cgGroup")} image={group.imageUrl} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{group.name}</span>
        {group.description && (
          <span className="block truncate text-sm text-muted-foreground">{group.description}</span>
        )}
        <SharedLine shared={group.shared} />
        <span className="block text-xs text-muted-foreground">
          {t(isChannel ? "extras.cgChannel" : "extras.cgGroup")} ·{" "}
          {t("extras.cgMembers", { count: group.memberCount })}
        </span>
      </span>
      {isChannel ? (
        <Button
          type="button"
          size="sm"
          variant={subscribed ? "outline" : "default"}
          className="min-h-11 shrink-0 rounded-full font-semibold"
          aria-pressed={subscribed}
          disabled={subscribed || subscribe.isPending}
          onClick={() => subscribe.mutate({ conversationId: group.conversationId })}
        >
          {subscribed ? t("extras.cgSubscribed") : t("extras.cgSubscribe")}
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 shrink-0 rounded-full font-semibold"
          render={<Link to="/messages" />}
        >
          {t("extras.open")}
        </Button>
      )}
    </li>
  );
}

function SectionTitle({ children }: { children: string }) {
  return <h2 className="mt-8 text-[17px] leading-6 font-semibold">{children}</h2>;
}

type Ground2Person = {
  user: PersonUser;
  shared: string[];
  sharedCustom: string[];
  score: number;
  starters: Array<{ key: string; slug?: string; label?: string }>;
};

function CommonGround2Row({ person }: { person: Ground2Person }) {
  const { t } = useI18n();
  const interestName = useInterestName();
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 px-4 py-3">
      <UserAvatar name={person.user.name} image={person.user.image} />
      <span className="min-w-0 flex-1">
        <Link
          to="/users/$userId"
          params={{ userId: person.user.id }}
          className="block truncate text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring"
        >
          {person.user.name}
        </Link>
        {person.user.username && (
          <span className="block truncate text-sm text-muted-foreground">@{person.user.username}</span>
        )}
        <SharedLine shared={person.shared} />
        {person.sharedCustom.length > 0 && (
          <span className="block text-xs font-medium text-primary-text [overflow-wrap:anywhere]">
            {t("unique.cg2SharedCustom", { list: person.sharedCustom.join(", ") })}
          </span>
        )}
        {person.starters.length > 0 && (
          <span className="mt-1 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {t("unique.cg2Starters")}:{" "}
            {person.starters
              .map((starter) =>
                t(starter.key as MessageKey, {
                  interest: starter.slug ? interestName(starter.slug) : (starter.label ?? ""),
                }),
              )
              .join(" ")}
          </span>
        )}
      </span>
      <span className="rounded-md bg-accent px-1.5 py-0.5 text-xs font-semibold tabular-nums text-primary-text">{person.score}%</span>
      <div className="col-span-2 col-start-2"><MessageButton userId={person.user.id} /></div>
    </li>
  );
}

function CommonGroundPage() {
  const { t } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const [view, setView] = useState<"people" | "groups" | "events" | "discussions" | "goals">("people");
  const [visitedGoals, setVisitedGoals] = useState(false);
  const [interestEditorOpen, setInterestEditorOpen] = useState<boolean | null>(null);
  const ground = useQuery(trpc.extras.commonGround.queryOptions());
  const discover = useQuery({ ...trpc.extras.discoverPeople.queryOptions({ limit: 12 }), enabled: view === "people" });
  const ground2 = useQuery({ ...trpc.unique.commonGround2.queryOptions(), enabled: view === "people" });
  const data = ground.data as
    | {
        people: Array<{ user: PersonUser; shared: string[]; score: number }>;
        groups: GroupItem[];
        events: Array<{ event: EventItem; shared: string[] }>;
        discussions: Array<{ tag: string; postCount: number; shared: string[] }>;
        needsInterests: boolean;
      }
    | undefined;
  const showInterestEditor = interestEditorOpen ?? Boolean(data?.needsInterests);

  return (
    <SocialAppShell activePage="explore">
      <section className="discovery-desk">
        <DiscoveryHeading icon={Users} title={t("extras.commonGroundTitle")} subtitle={t("extras.commonGroundSubtitle")}>
          <DeskModes label={t("extras.commonGroundTitle")} value={view} onChange={(next) => {
            if (next === "goals") setVisitedGoals(true);
            setView(next);
          }} options={[
            {key:"people", label:"extras.cgPeople"},
            {key:"groups", label:"extras.cgGroups"},
            {key:"events", label:"extras.cgEvents"},
            {key:"discussions", label:"extras.cgDiscussions"},
            {key:"goals", label:"unique.goalsTitle"},
          ]} />
        </DiscoveryHeading>

        <section className={`${panelCls} mt-5`}>
          <h2>
            <button type="button" aria-expanded={showInterestEditor} aria-controls="ground-interest-editor"
              onClick={() => setInterestEditorOpen(!showInterestEditor)}
              className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg text-start text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
              <SlidersHorizontal className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
              <span className="min-w-0 flex-1">{t("extras.interestsTitle")}</span>
              <ChevronDown className={`size-4 shrink-0 text-muted-foreground ${showInterestEditor ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
          </h2>
          <div id="ground-interest-editor" hidden={!showInterestEditor}>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("extras.interestsBody")}</p>
            {(showInterestEditor || interestEditorOpen !== null) && <div className="mt-4"><InterestPicker2 /></div>}
          </div>
        </section>

        {view !== "goals" && (ground.isPending ? (
          <LoadingLine />
        ) : ground.isError ? (
          <div className="mt-6">
            <ErrorLine />
          </div>
        ) : data?.needsInterests ? (
          <div className="mt-6">
            <EmptyBox>{t("extras.cgNeedsInterests")}</EmptyBox>
          </div>
        ) : (
          data && (
            <>
              {view === "people" && <>
              <SectionTitle>{t("extras.cgPeople")}</SectionTitle>
              {data.people.length ? (
                <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                  {data.people.map((person) => (
                    <PersonRow key={person.user.id} user={person.user} shared={person.shared} score={person.score} />
                  ))}
                </ul>
              ) : (
                <div className="mt-3">
                  <EmptyBox>{t("extras.cgNoPeople")}</EmptyBox>
                </div>
              )}

              </>}
              {view === "groups" && <>
              <SectionTitle>{t("extras.cgGroups")}</SectionTitle>
              {data.groups.length ? (
                <>
                  <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                    {data.groups.map((group) => (
                      <GroupRow key={group.conversationId} group={group} />
                    ))}
                  </ul>
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Users className="size-3.5" aria-hidden="true" /> {t("extras.cgGroupNote")}
                  </p>
                </>
              ) : (
                <div className="mt-3">
                  <EmptyBox>{t("extras.cgNoGroups")}</EmptyBox>
                </div>
              )}

              </>}
              {view === "events" && <>
              <SectionTitle>{t("extras.cgEvents")}</SectionTitle>
              {data.events.length ? (
                <div className="mt-3 space-y-3">
                  {data.events.map(({ event, shared }) => (
                    <EventCard key={event.id} event={event} currentUserId={user.id} shared={shared} />
                  ))}
                </div>
              ) : (
                <div className="mt-3">
                  <EmptyBox>{t("extras.cgNoEvents")}</EmptyBox>
                </div>
              )}

              </>}
              {view === "discussions" && <>
              <SectionTitle>{t("extras.cgDiscussions")}</SectionTitle>
              {data.discussions.length ? (
                <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                  {data.discussions.map((discussion) => (
                    <li key={discussion.tag}>
                      <Link
                        to="/tags/$tag"
                        params={{ tag: discussion.tag }}
                        className="flex min-h-11 items-center gap-2 px-4 py-2 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                      >
                        <Hash className="size-4 text-primary-text" aria-hidden="true" />
                        <span className="flex-1 truncate font-medium">{discussion.tag}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {t("count.posts", { count: discussion.postCount })}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-3">
                  <EmptyBox>{t("extras.cgNoDiscussions")}</EmptyBox>
                </div>
              )}
              </>}
            </>
          )
        ))}

        {view === "people" && <>
        <SectionTitle>{t("unique.cg2People")}</SectionTitle>
        {ground2.data?.hiddenFromMatches && (
          <p className="mt-1 text-sm text-muted-foreground">{t("unique.cg2HiddenNote")}</p>
        )}
        {ground2.isPending ? (
          <LoadingLine />
        ) : ground2.isError ? (
          <div className="mt-3">
            <ErrorLine />
          </div>
        ) : !ground2.data?.people.length ? (
          <div className="mt-3">
            <EmptyBox>{t("extras.cgNoPeople")}</EmptyBox>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
            {ground2.data.people.map((person) => (
              <CommonGround2Row key={person.user.id} person={person} />
            ))}
          </ul>
        )}

        </>}
        {visitedGoals && <div hidden={view !== "goals"}><GoalsSection /></div>}

        {view === "people" && <>
        <SectionTitle>{t("extras.discoverTitle")}</SectionTitle>
        <p className="mt-1 text-sm text-muted-foreground">{t("extras.discoverSubtitle")}</p>
        {discover.isPending ? (
          <LoadingLine />
        ) : discover.isError ? (
          <div className="mt-3">
            <ErrorLine />
          </div>
        ) : discover.data?.people.length ? (
          <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
            {(discover.data.people as Array<{ user: PersonUser; shared: string[]; score: number }>).map(
              (person) => (
                <PersonRow key={person.user.id} user={person.user} shared={person.shared} score={person.score} />
              ),
            )}
          </ul>
        ) : (
          <div className="mt-3">
            <EmptyBox>{t("extras.discoverEmpty")}</EmptyBox>
          </div>
        )}
        </>}
      </section>
    </SocialAppShell>
  );
}
