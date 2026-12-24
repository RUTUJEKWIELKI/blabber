import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight, BookOpen, Check, ChevronRight, Compass, Hash, Layers3, Orbit, Pin, Plus, Search, Settings2, Shapes, Users, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
import { SpaceArt, SpaceHubControls, SpaceInvitations } from "@/components/spaces/space-hub";
import { spaceHubCopy } from "@/lib/i18n/space-hub-copy";
import { authClient } from "@/lib/auth-client";
import { SpaceMark } from "@/components/spaces/space-mark";
import "@/components/spaces/spaces-directory.css";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { translate, useI18n } from "@/lib/i18n";
import { spaceDirectoryCopy } from "@/lib/i18n/space-directory-copy";
import { foldLocalSearch } from "@/lib/draft-search";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/spaces")({
  validateSearch: (search: Record<string, unknown>): { space?: string } => {
    const id = search.space;
    return typeof id === "string" && id.length > 0 && id.length <= 128 && !id.includes("\0") ? { space: id } : {};
  },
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
  joined?: boolean;
  hasAvatar?: boolean;
};

function SpaceDetail({ spaceId, viewerId, onBack }: { spaceId: string; viewerId: string; onBack: () => void }) {
  const { t } = useI18n();
  const invalidate = useInvalidate();
  const [draft, setDraft] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const focusHeading = useCallback((node: HTMLHeadingElement | null) => node?.focus(), []);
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
    enabled: manage && Boolean(query.data?.space.mine),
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

  const back = <button type="button" className="space-back" onClick={onBack}>
    <ArrowLeft aria-hidden="true" size={16} className="rtl:rotate-180" /> {t("extras.spaceBack")}
  </button>;
  if (query.isPending || !query.isFetchedAfterMount) return <>{back}<LoadingLine /></>;
  if (query.isError || !query.data) return (
    <section className="mt-6">
      {back}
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
    <div className="spaces-detail">
      {back}
      <header className="space-cover">
        {space.hasAvatar || space.hasBanner ? <SpaceArt spaceId={space.id} viewerId={viewerId} /> : <SpaceMark seed={space.id} large />}
        <div className="min-w-0">
          <p className="space-kicker"><Shapes size={14} aria-hidden="true" />{t("extras.spacesTitle")}</p>
          <h1 ref={focusHeading} tabIndex={-1} dir="auto" className="space-title">{space.name}</h1>
          {space.description && <p dir="auto" className="space-blurb">{space.description}</p>}
          <div className="space-meta"><span>{t("extras.spaceOwner", { name: space.owner.name })}</span>
            <span><Hash size={13} aria-hidden="true" />{t("extras.spaceChannels", { count: space.channelCount })}</span>
            {space.mine && <span className="space-mine">{t("extras.spaceMine")}</span>}
          </div>
        </div>
      </header>
      {(space.mine || space.myRole === "moderator") && <button type="button" className="space-manage" aria-expanded={manage}
        onClick={() => setManage(open => !open)}>
        <Settings2 size={16} aria-hidden="true" /> {t("post.menuManage")}
      </button>}

      {viewerId && <SpaceHubControls target={{viewerId,spaceId}} role={space.myRole} announcement={space.announcement} present={{avatar:space.hasAvatar,banner:space.hasBanner}} manage={manage}/>}
      <section className="space-discussions" aria-labelledby="space-discussions-title">
        <h2 id="space-discussions-title" className="space-section-title"><Layers3 size={17} aria-hidden="true" />{t("extras.cgDiscussions")}</h2>
        {channels.length ? <ul className="space-channel-list">
          {channels.map(channel => {
            const type = t(channel.type === "channel" ? "extras.cgChannel" : "extras.cgGroup");
            const name = channel.name?.trim() || type;
            return <li key={channel.id} className={channel.pinned ? "is-pinned" : undefined}>
              <Link to="/messages/$conversationId" params={{ conversationId: channel.id }} className="space-channel">
                <UserAvatar name={name} image={channel.imageUrl} className="rounded-xl" />
                <span className="min-w-0 flex-1">
                  {channel.pinned && <span className="space-pin"><Pin size={12} aria-hidden="true" />{t("extras.spacePinned")}</span>}
                  <span dir="auto" className="space-channel-name">{name}</span>
                  {channel.description && <span dir="auto" className="space-channel-description">{channel.description}</span>}
                  <span className="space-meta"><span>{type}</span>
                    <span><Users size={12} aria-hidden="true" />{t("extras.cgMembers", { count: channel.memberCount })}</span>
                    {channel.joined === true && <span className="space-join-state"><Check size={12} aria-hidden="true" />{t("extras.spaceJoined")}</span>}
                    {channel.joined === false && channel.type === "channel" && channel.isPublic && <span>{t("extras.spacePreview")}</span>}
                  </span>
                </span>
                <ArrowUpRight size={16} className="shrink-0 text-muted-foreground rtl:-rotate-90" aria-hidden="true" />
              </Link>
              {space.mine && manage && channel.canPin && <Button type="button" variant="outline" size="sm"
                className="space-pin-action min-h-11" disabled={guide.isPending}
                aria-label={t(channel.pinned ? "extras.spaceUnpinName" : "extras.spacePinName", { name })}
                onClick={() => guide.mutate({ action: "pin", spaceId, conversationId: channel.pinned ? null : channel.id })}>
                {t(channel.pinned ? "extras.spaceUnpin" : "extras.spacePin")}
              </Button>}
            </li>;
          })}
        </ul> : <EmptyBox>{t("extras.spaceNoChannels")}</EmptyBox>}
      </section>

      {(space.rules || (space.mine && manage)) && (
        <section className="space-rules" aria-labelledby="space-rules">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="space-rules" className="space-section-title"><BookOpen size={16} aria-hidden="true" />{t("extras.spaceRules")}</h2>
            {space.mine && manage && draft === null && (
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
          {space.mine && manage && draft !== null ? (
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
                <Button type="submit" className="space-primary min-h-11 rounded-full"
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

      {space.mine && <section id="space-management" hidden={!manage}>
        {manage && <>
        <div className="space-management-panel">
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
        <DeleteSpaceControl key={space.id} spaceId={space.id} name={space.name} onExit={onBack} />
        </>}
      </section>}
    </div>
  );
}

function SpacesPage() {
  const { t, tError, language } = useI18n();
  const copy = spaceDirectoryCopy(language), hub = spaceHubCopy(language);
  const viewerId = authClient.useSession().data?.user.id ?? "";
  const [delayed,setDelayed] = useState("");
  const [cursors,setCursors] = useState<{at:string;id:string}[]>([]);
  const invalidate = useInvalidate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const { space: openSpaceId } = Route.useSearch();
  const router = useRouter();
  const navigate = Route.useNavigate();
  const [term, setTerm] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const listSection = useRef<HTMLElement>(null);
  const fromList = useRef<string | null>(null);
  const previouslyOpen = useRef<string | undefined>(openSpaceId);
  const returnFocus = useRef<string | null>(null);
  useEffect(() => {
    const timer=setTimeout(()=>{setDelayed(term.trim());setCursors([]);},220);
    return ()=>clearTimeout(timer);
  },[term]);
  const input = delayed || onlyMine || cursors.length ? {query:delayed || undefined,yours:onlyMine||undefined,cursor:cursors.at(-1)} : undefined;
  const spaces = useQuery({ ...trpc.extras.listSpaces.queryOptions(input), enabled: !openSpaceId });
  const items = (spaces.data?.items ?? []) as Space[];
  const terms = foldLocalSearch(term).trim().split(/\s+/u).filter(Boolean);
  const visible = items.filter(space => {
    if (onlyMine && !space.mine && !space.joined) return false;
    const searchable = foldLocalSearch([space.name, space.description, space.owner.name, space.owner.username].filter(Boolean).join(" "));
    return terms.every(part => searchable.includes(part));
  });
  useLayoutEffect(() => {
    const previous = previouslyOpen.current;
    previouslyOpen.current = openSpaceId;
    if (openSpaceId) {
      returnFocus.current = null;
      return;
    }
    if (previous) {
      returnFocus.current = previous;
      fromList.current = null;
    }
    const target = returnFocus.current;
    if (!target) return;

    // A debounced search may finish while the detail is open. On Back its
    // query can be pending even though the previous directory had this card.
    // Keep the intended return target until the actual filtered page settles.
    const waiting = delayed !== term.trim() || spaces.isPending || spaces.isFetching;
    if (previous && waiting) listSection.current?.focus({ preventScroll: true });

    // Do not steal focus if the user interacts with anything while waiting.
    const cancel = () => { returnFocus.current = null; };
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    // Defer final focus until the directory commit and history traversal have
    // finished; no reliance on browsers focusing a link on pointer activation.
    const frame = waiting ? undefined : requestAnimationFrame(() => {
      if (returnFocus.current !== target) return;
      returnFocus.current = null;
      const card = document.getElementById(`open-space-${target}`);
      (card ?? listSection.current)?.focus();
    });
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
    };
  }, [openSpaceId, delayed, term, spaces.isPending, spaces.isFetching, spaces.data]);
  const create = useMutation(
    trpc.extras.createSpace.mutationOptions({
      onSuccess: async (space) => {
        toast.success(t("extras.spaceCreated"));
        setName("");
        setDescription("");
        fromList.current = space.id;
        await navigate({ search: { space: space.id } });
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  return (
    <SocialAppShell activePage="messages">
      <section ref={listSection} tabIndex={-1} aria-label={t("extras.spacesTitle")} className="spaces-workspace">
        {openSpaceId ? (
          <SpaceDetail key={viewerId+":"+openSpaceId} viewerId={viewerId} spaceId={openSpaceId} onBack={() => {
            if (fromList.current === openSpaceId && router.history.canGoBack()) router.history.back();
            else void navigate({ search: {}, replace: true });
          }} />
        ) : (
          <>
            <header className="spaces-intro">
              <SpaceMark large />
              <div className="min-w-0">
                <h1 className="space-title">{t("extras.spacesTitle")}</h1>
                <p className="space-blurb">{t("extras.spacesSubtitle")}</p>
              </div>
            </header>
            {viewerId && <SpaceInvitations key={viewerId} viewerId={viewerId}/>}
            <CreateDisclosure label={t("extras.spaceCreate")} className="spaces-create" panelClassName="mt-3">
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
              <Button type="submit" className="space-primary min-h-11 rounded-full font-semibold" disabled={!name.trim() || create.isPending}>
                <Orbit className="size-4" aria-hidden="true" /> {t("extras.spaceCreate")}
              </Button>
            </form>
            </CreateDisclosure>

            {(items.length > 0 || term || onlyMine || cursors.length > 0) && <div className="spaces-toolbar">
              <div className="spaces-search">
                <Search size={16} aria-hidden="true" />
                <input ref={search} type="search" dir="auto" maxLength={200} aria-label={copy.search}
                  placeholder={copy.search} value={term} onChange={event => setTerm(event.target.value)} />
                {term && <button type="button" aria-label={t("search.clear")}
                  onClick={() => { setTerm(""); search.current?.focus(); }}><X size={15} aria-hidden="true" /></button>}
              </div>
              <div role="group" aria-label={t("extras.spacesTitle")} className="spaces-filter">
                <button type="button" aria-pressed={!onlyMine} onClick={() => {setOnlyMine(false);setCursors([]);}}>{t("common.all")}</button>
                <button type="button" aria-pressed={onlyMine} onClick={() => {setOnlyMine(true);setCursors([]);}}>{copy.yours}</button>
              </div>
            </div>}
            <div className="spaces-directory">
              {spaces.isPending ? <LoadingLine /> : spaces.isError ? <ErrorLine /> : !items.length && !term && !onlyMine && !cursors.length ? (
                <EmptyBox>{t("extras.spaceEmpty")}</EmptyBox>
              ) : !visible.length ? (
                <div role="status" className="space-no-results">
                  <Compass size={23} aria-hidden="true" />
                  <p>{t("beta5.searchNoResults")}</p>
                  <button type="button" onClick={() => { setTerm(""); setOnlyMine(false); search.current?.focus(); }}>{copy.clear}</button>
                </div>
              ) : <ul className="space-grid">
                {visible.map(space => <li key={space.id}>
                  <Link id={`open-space-${space.id}`} to="/spaces" search={{ space: space.id }}
                    className="space-tile" aria-labelledby={`space-open-${space.id} space-name-${space.id}`}
                    onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) fromList.current = space.id; }}>
                    <span className="space-tile-head">{viewerId && space.hasAvatar ? <SpaceArt thumbnail viewerId={viewerId} spaceId={space.id}/> : <SpaceMark seed={space.id} />}
                      {space.mine && <span className="space-mine">{t("extras.spaceMine")}</span>}
                      <ChevronRight className="space-tile-arrow rtl:rotate-180" size={17} aria-hidden="true" />
                    </span>
                    <span id={`space-name-${space.id}`} dir="auto" className="space-tile-title">{space.name}</span>
                    {space.description && <span dir="auto" className="space-tile-desc">{space.description}</span>}
                    <span className="space-meta"><span>{t("extras.spaceOwner", { name: space.owner.name })}</span>
                      <span><Hash size={13} aria-hidden="true" />{t("extras.spaceChannels", { count: space.channelCount })}</span>
                    </span>
                    <span className="sr-only" id={`space-open-${space.id}`}>{t("extras.open")}</span>
                  </Link>
                </li>)}
              </ul>}
            </div>
            {(cursors.length>0 || spaces.data?.nextCursor) && <nav className="space-hub-pagination" aria-label={copy.search}>
              {cursors.length>0 && <Button variant="outline" className="min-h-11" onClick={()=>setCursors(c=>c.slice(0,-1))}>{hub.prev}</Button>}
              {spaces.data?.nextCursor && <Button variant="outline" className="min-h-11" onClick={()=>setCursors(c=>[...c,spaces.data!.nextCursor!])}>{hub.next}</Button>}
            </nav>}
          </>
        )}
      </section>
    </SocialAppShell>
  );
}
