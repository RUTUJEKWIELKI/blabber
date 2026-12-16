import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Orbit, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  PageHeader,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
  type PersonUser,
} from "@/components/extras/shared";
import { CreateDisclosure } from "@/components/create-disclosure";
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
type SpaceChannel = {
  id: string;
  name: string | null;
  type: string;
  description: string | null;
  imageUrl: string | null;
  memberCount: number;
  joined?: boolean;
  isPublic: boolean;
};

function SpaceDetail({ spaceId, onBack }: { spaceId: string; onBack: () => void }) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  // A membership may have ended since this detail was last opened.
  const query = useQuery({
    ...trpc.extras.getSpace.queryOptions({ id: spaceId }),
    refetchOnMount: "always",
  });
  const conversations = useQuery({
    ...trpc.chat.listConversations.queryOptions(undefined),
    enabled: Boolean(query.data?.space.mine),
  });
  const add = useMutation(
    trpc.extras.addConversationToSpace.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.spaceAdded"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  if (query.isPending || !query.isFetchedAfterMount) return <LoadingLine />;
  if (query.isError || !query.data) return <ErrorLine />;
  const { space } = query.data;
  const channels = query.data.channels as SpaceChannel[];
  const channelIds = new Set(channels.map((channel) => channel.id));
  const mine = ((conversations.data?.items ?? []) as Array<{ id: string; type: string; name: string | null }>)
    .filter((item) => item.type !== "dm" && !channelIds.has(item.id));

  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("extras.spaceBack")}
      </button>
      <h2 className="mt-2 text-[21px] leading-7 font-[650] tracking-[-0.01em]">{space.name}</h2>
      {space.description && <p className="mt-1 text-sm text-muted-foreground">{space.description}</p>}
      <p className="mt-1 text-xs text-muted-foreground">
        {t("extras.spaceOwner", { name: space.owner.name })} ·{" "}
        {t("extras.spaceChannels", { count: space.channelCount })}
        {space.mine ? ` · ${t("extras.spaceMine")}` : ""}
      </p>

      {channels.length ? (
        <ul className="mt-5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
          {channels.map((channel) => (
            <li key={channel.id}>
              <Link
                to="/messages/$conversationId"
                params={{ conversationId: channel.id }}
                className="flex min-h-11 items-center gap-3 px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <UserAvatar
                  name={channel.name ?? t(channel.type === "channel" ? "extras.cgChannel" : "extras.cgGroup")}
                  image={channel.imageUrl}
                />
                <span className="min-w-0 flex-1">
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
    </div>
  );
}

function SpacesPage() {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [openSpaceId, setOpenSpaceId] = useState<string | null>(null);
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
      <section className="py-6 sm:py-8">
        <PageHeader title={t("extras.spacesTitle")} subtitle={t("extras.spacesSubtitle")} />
        {openSpaceId ? (
          <SpaceDetail spaceId={openSpaceId} onBack={() => setOpenSpaceId(null)} />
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
                <ul className="grid gap-3 sm:grid-cols-2">
                  {(spaces.data.items as Space[]).map((space) => (
                    <li key={space.id} className={panelCls}>
                      <span className="block truncate text-[17px] leading-6 font-semibold">{space.name}</span>
                      {space.description && (
                        <span className="block truncate text-sm text-muted-foreground">{space.description}</span>
                      )}
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {t("extras.spaceOwner", { name: space.owner.name })} ·{" "}
                        {t("extras.spaceChannels", { count: space.channelCount })}
                        {space.mine ? ` · ${t("extras.spaceMine")}` : ""}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-3 min-h-11 rounded-full font-semibold"
                        onClick={() => setOpenSpaceId(space.id)}
                      >
                        {t("extras.open")}
                      </Button>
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
