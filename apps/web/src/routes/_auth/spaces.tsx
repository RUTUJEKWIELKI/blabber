import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, Orbit, Pin, Plus, Shapes } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
  type PersonUser,
} from "@/components/extras/shared";
import { CreateDisclosure } from "@/components/create-disclosure";
import { DeleteSpaceControl } from "@/components/spaces/delete-space-control";
import { RoomHeading } from "@/components/room-heading";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/spaces")({
  component: SpacesPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.spaces") }] }),
});

type Space = {
  id: string;
  name: string;
  description: string | null;
  owner: PersonUser;
  channelCount: number;
  mine: boolean;
};

function SpaceDetail({ spaceId, onBack }: { spaceId: string; onBack: () => void }) {
  const { t } = useI18n();
  const invalidate = useInvalidate();
  const [draft, setDraft] = useState<string | null>(null);
  // A membership may have ended since this detail was last opened.
  const query = useQuery({
    ...trpc.extras.getSpace.queryOptions({ id: spaceId }),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 30_000,
  });
  const guide = useMutation(
    trpc.extras.updateSpaceGuide.mutationOptions({
      onSuccess: async (_, action) => {
        if (action.action === "rules") setDraft(null);
        await query.refetch();
        toast.success(t("extras.spaceUpdated"));
      },
      onError: () => toast.error(t("extras.spaceUpdateError")),
    }),
  );
  const conversations = useQuery({
    ...trpc.chat.listConversations.queryOptions(undefined),
    enabled: Boolean(query.data?.space.mine),
    refetchOnMount: "always",
  });
  const add = useMutation(
    trpc.extras.addConversationToSpace.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.spaceAdded"));
        await invalidate();
      },
      onError: () => toast.error(t("extras.spaceUpdateError")),
    }),
  );

  if (query.isPending || !query.isFetchedAfterMount) return <LoadingLine />;
  if (query.isError || !query.data) return (
    <section className="mt-6">
      <Button type="button" variant="outline" onClick={onBack}>
        <ArrowLeft aria-hidden="true" /> {t("extras.spaceBack")}
      </Button>
      <ErrorLine />
    </section>
  );
  const { space } = query.data;
  const channels = [...query.data.channels].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const mine = (conversations.data?.items ?? []).filter((item) =>
    (item.type === "channel" || item.type === "group") && item.spaceId == null &&
    item.myStatus === "active" && (item.myRole === "owner" || item.myRole === "admin"),
  );

  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("extras.spaceBack")}
      </button>
      <h2 dir="auto" className="mt-2 [overflow-wrap:anywhere] text-[21px] leading-7 font-[650] tracking-[-0.01em]">{space.name}</h2>
      {space.description && <p dir="auto" className="mt-1 whitespace-pre-line text-sm text-muted-foreground [overflow-wrap:anywhere]">{space.description}</p>}
      <p className="mt-1 text-xs text-muted-foreground">
        {t("extras.spaceOwner", { name: space.owner.name })} ·{" "}
        {t("extras.spaceChannels", { count: space.channelCount })}
        {space.mine ? ` · ${t("extras.spaceMine")}` : ""}
      </p>

      {(space.rules || space.mine) && (
        <section className={`${panelCls} mt-5`} aria-labelledby="space-rules">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="space-rules" className="text-[17px] font-semibold">{t("extras.spaceRules")}</h3>
            {space.mine && draft === null && (
              <Button
                variant="outline"
                className="min-h-11 rounded-full"
                disabled={guide.isPending}
                onClick={() => setDraft(space.rules ?? "")}
              >
                {t("extras.spaceEditRules")}
              </Button>
            )}
          </div>
          {space.mine && draft !== null ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (!guide.isPending) guide.mutate({ action: "rules", spaceId, rules: draft.trim() });
              }}
            >
              <p id="space-rules-help" className="mt-1 text-sm text-muted-foreground">{t("extras.spaceRulesHint")}</p>
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={2000}
                rows={5}
                dir="auto"
                disabled={guide.isPending}
                className={`${inputCls} py-2`}
                aria-labelledby="space-rules"
                aria-describedby="space-rules-help"
              />
              <div className="mt-2 flex flex-wrap justify-end gap-2">
                <Button type="button" className="min-h-11 rounded-full" variant="outline"
                  disabled={guide.isPending} onClick={() => setDraft(null)}>
                  {t("common.cancel")}
                </Button>
                <Button type="submit" className="min-h-11 rounded-full"
                  disabled={guide.isPending || draft.trim() === (space.rules ?? "")}>
                  {t("common.save")}
                </Button>
              </div>
            </form>
          ) : space.rules ? (
            <p dir="auto" className="mt-2 whitespace-pre-wrap text-sm leading-6 [overflow-wrap:anywhere]">{space.rules}</p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">{t("extras.spaceRulesHint")}</p>
          )}
        </section>
      )}

      {channels.length ? (
        <ul className="mt-5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
          {channels.map((channel) => (
            <li key={channel.id} className="flex flex-wrap items-center">
              <Link
                to="/messages/$conversationId"
                params={{ conversationId: channel.id }}
                className="flex min-h-11 min-w-0 flex-[1_1_14rem] items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <UserAvatar
                  name={channel.name ?? t(channel.type === "channel" ? "extras.cgChannel" : "extras.cgGroup")}
                  image={channel.imageUrl}
                />
                <span className="min-w-0 flex-1">
                  {channel.pinned && (
                    <span className="flex items-center gap-1 text-xs font-medium text-primary-text">
                      <Pin className="size-3 shrink-0" aria-hidden="true" /> {t("extras.spacePinned")}
                    </span>
                  )}
                  <span className="block truncate text-sm font-semibold">{channel.name}</span>
                  {channel.description && (
                    <span className="block truncate text-sm text-muted-foreground">{channel.description}</span>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {t(channel.type === "channel" ? "extras.cgChannel" : "extras.cgGroup")} ·{" "}
                    {t("extras.cgMembers", { count: channel.memberCount })}
                    {channel.joined === true && <> · {t("extras.spaceJoined")}</>}
                    {channel.joined === false && channel.type === "channel" && channel.isPublic && (
                      <> · {t("extras.spacePreview")}</>
                    )}
                  </span>
                </span>
              </Link>
              {space.mine && channel.canPin && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mx-4 my-2 min-h-11 rounded-full"
                  aria-label={t(channel.pinned ? "extras.spaceUnpinName" : "extras.spacePinName", { name: channel.name ?? "" })}
                  disabled={guide.isPending}
                  onClick={() => guide.mutate({ action: "pin", spaceId, conversationId: channel.pinned ? null : channel.id })}
                >
                  {t(channel.pinned ? "extras.spaceUnpin" : "extras.spacePin")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mt-5">
          <EmptyBox>{t("extras.spaceNoChannels")}</EmptyBox>
        </div>
      )}

      {space.mine && (
        <div className={`${panelCls} mt-6`}>
          <h3 className="text-[17px] leading-6 font-semibold">{t("extras.spaceAddConversation")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t("extras.spaceChooseConversation")}</p>
          {conversations.isPending ? (
            <LoadingLine />
          ) : conversations.isError ? (
            <ErrorLine />
          ) : !mine.length ? (
            <p className="mt-3 text-sm text-muted-foreground">{t("extras.spaceNoOwnConversations")}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {mine.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(item.type === "channel" ? "extras.cgChannel" : "extras.cgGroup")}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11 rounded-full font-semibold"
                    disabled={add.isPending}
                    onClick={() => add.mutate({ spaceId, conversationId: item.id })}
                  >
                    <Plus className="size-4" aria-hidden="true" /> {t("extras.spaceAddConversation")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {space.mine && <DeleteSpaceControl key={space.id} spaceId={space.id} name={space.name} onExit={onBack} />}
    </div>
  );
}

function SpacesPage() {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [openSpaceId, setOpenSpaceId] = useState<string | null>(null);
  const listSection = useRef<HTMLElement>(null);
  const focusListOnReturn = useRef(false);
  useEffect(() => {
    if (!openSpaceId && focusListOnReturn.current) {
      focusListOnReturn.current = false;
      listSection.current?.focus();
    }
  }, [openSpaceId]);
  const spaces = useQuery(trpc.extras.listSpaces.queryOptions());
  const create = useMutation(
    trpc.extras.createSpace.mutationOptions({
      onSuccess: async (space) => {
        toast.success(t("extras.spaceCreated"));
        setName("");
        setDescription("");
        setOpenSpaceId(space.id);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <SocialAppShell activePage="messages">
      <section ref={listSection} tabIndex={-1} aria-label={t("extras.spacesTitle")} className="py-6 outline-none sm:py-8">
        <RoomHeading title={t("extras.spacesTitle")} subtitle={t("extras.spacesSubtitle")} icon={Shapes} />
        {openSpaceId ? (
          <SpaceDetail key={openSpaceId} spaceId={openSpaceId} onBack={() => {
            focusListOnReturn.current = true;
            setOpenSpaceId((current) => current === openSpaceId ? null : current);
          }} />
        ) : (
          <>
            <CreateDisclosure label={t("extras.spaceCreate")} className="mt-6" panelClassName="mt-4">
            <form
              className={`${panelCls} space-y-4`}
              onSubmit={(event) => {
                event.preventDefault();
                if (!name.trim() || create.isPending) return;
                create.mutate({ name: name.trim(), description: description.trim() || undefined });
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelCls}>
                  {t("extras.spaceName")}
                  <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={inputCls} />
                </label>
                <label className={labelCls}>
                  {t("extras.spaceDescription")}
                  <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} className={inputCls} />
                </label>
              </div>
              <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!name.trim() || create.isPending}>
                <Orbit className="size-4" aria-hidden="true" /> {t("extras.spaceCreate")}
              </Button>
            </form>
            </CreateDisclosure>

            <div className="mt-8">
              {spaces.isPending ? (
                <LoadingLine />
              ) : spaces.isError ? (
                <ErrorLine />
              ) : !spaces.data.items.length ? (
                <EmptyBox>{t("extras.spaceEmpty")}</EmptyBox>
              ) : (
                <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr))]">
                  {(spaces.data.items as Space[]).map((space) => (
                    <li key={space.id} className="min-w-0">
                      <button
                        type="button"
                        aria-labelledby={`space-open-${space.id} space-name-${space.id}`}
                        className="group flex h-full w-full cursor-pointer flex-col gap-3 rounded-2xl border border-border bg-card p-4 text-start shadow-(--shadow-card) transition-colors hover:border-primary/45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
                        onClick={() => setOpenSpaceId(space.id)}
                      >
                        <span className="flex w-full items-start gap-3">
                          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-primary-text">
                            <Orbit className="size-5" aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span id={`space-name-${space.id}`} dir="auto" className="block text-base font-semibold leading-snug [overflow-wrap:anywhere]">{space.name}</span>
                            <span className="mt-1 block text-xs text-muted-foreground [overflow-wrap:anywhere]">{t("extras.spaceOwner", { name: space.owner.name })}</span>
                          </span>
                          <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground group-hover:text-primary-text rtl:rotate-180" aria-hidden="true" />
                        </span>
                        {space.description && (
                          <span dir="auto" className="line-clamp-2 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">{space.description}</span>
                        )}
                        <span className="mt-auto flex w-full flex-wrap gap-x-2 gap-y-1 border-t border-border pt-2.5 text-xs text-muted-foreground">
                          <span>{t("extras.spaceChannels", { count: space.channelCount })}</span>
                          {space.mine && <span className="font-medium text-primary-text">{t("extras.spaceMine")}</span>}
                        </span>
                        <span className="sr-only" id={`space-open-${space.id}`}>{t("extras.open")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </SocialAppShell>
  );
}
