import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Cake, Check, Ellipsis, History, ListPlus, Pencil, Star, Trash2, UserMinus, Users, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyBox, ErrorLine, LoadingLine, UserSearchPicker, inputCls, labelCls } from "@/components/extras/shared";
import { SimpleDialog } from "@/components/post-extras";
import { DiscoveryHeading, DeskModes } from "@/components/discovery/desk";
import SocialAppShell from "@/components/social-app-shell";
import { UserAvatar } from "@/components/user-avatar";
import { formatDate, formatDateTime } from "@/lib/format";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";
import { RichText } from "@/components/rich-text";

export const Route = createFileRoute("/_auth/friends")({
  component: FriendsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "social.titleFriends") }] }),
});

type FriendRow = {
  user: { id: string; name: string; username: string | null; image: string | null };
  status: string;
  requestedByMe: boolean;
  closeFriend: boolean;
  markedMeClose: boolean;
  since: string | null;
  years: number;
  daysUntilAnniversary: number | null;
};

function FriendsPage() {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const overview = useQuery(trpc.social.friendsOverview.queryOptions());
  const [view, setView] = useState<"people" | "dates" | "lists">("people");
  const [newListName, setNewListName] = useState("");
  const [editingList, setEditingList] = useState<string | null>(null);
  const [removing, setRemoving] = useState<FriendRow | null>(null);
  const [memoriesFor, setMemoriesFor] = useState<FriendRow | null>(null);

  const invalidate = async () => {
    await queryClient.invalidateQueries();
  };
  const onError = (error: unknown) => toast.error(tError(error));
  const request = useMutation(
    trpc.social.requestFriend.mutationOptions({
      onSuccess: async () => {
        toast.success(t("social.friendRequestSent"));
        await invalidate();
      },
      onError,
    }),
  );
  const respond = useMutation(trpc.social.respondFriend.mutationOptions({ onSuccess: invalidate, onError }));
  const remove = useMutation(trpc.social.removeFriend.mutationOptions({ onSuccess: invalidate, onError }));
  const close = useMutation(trpc.social.setCloseFriend.mutationOptions({ onSuccess: invalidate, onError }));
  const createList = useMutation(
    trpc.social.createFriendList.mutationOptions({
      onSuccess: async () => {
        setNewListName("");
        await invalidate();
      },
      onError,
    }),
  );
  const renameList = useMutation(trpc.social.renameFriendList.mutationOptions({ onSuccess: invalidate, onError }));
  const deleteList = useMutation(trpc.social.deleteFriendList.mutationOptions({ onSuccess: invalidate, onError }));
  const setMembers = useMutation(trpc.social.setFriendListMembers.mutationOptions({ onSuccess: invalidate, onError }));
  const birthdayPrefs = useMutation(trpc.social.setBirthdayReminders.mutationOptions({ onSuccess: invalidate, onError }));

  const data = overview.data;
  const anniversaries = (data?.friends ?? []).filter(
    (friend: FriendRow) => friend.daysUntilAnniversary !== null && friend.daysUntilAnniversary <= 30 && friend.years >= 0,
  );

  return (
    <SocialAppShell activePage="profile">
      <section className="discovery-desk">
        <DiscoveryHeading icon={Users} title={t("social.friendsTitle")} subtitle={t("social.friendsSubtitle")}>
          <DeskModes label={t("social.friendsTitle")} value={view} onChange={setView} options={[
            {key: "people", label: "social.friendsTitle", count: data?.friends.length},
            {key: "dates", label: "social.birthdays"},
            {key: "lists", label: "social.friendLists", count: data?.lists.length},
          ]} />
        </DiscoveryHeading>

        {view === "people" && <>
        <div className="mt-6 rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4 sm:p-5">
          <UserSearchPicker
            label={t("social.addFriendTitle")}
            placeholder={t("social.searchPeople")}
            excludeIds={(data?.friends ?? []).map((friend: FriendRow) => friend.user.id)}
            onPick={(person) => request.mutate({ userId: person.id })}
          />
        </div>

        </>}
        {overview.isPending ? (
          <div className="mt-6">
            <LoadingLine />
          </div>
        ) : overview.isError || !data ? (
          <div className="mt-6">
            <ErrorLine />
          </div>
        ) : (
          <>
            {view === "people" && <>
            {data.incoming.length > 0 && (
              <section aria-label={t("social.incomingRequests")} className="mt-8">
                <h2 className="text-[17px] leading-6 font-semibold">{t("social.incomingRequests")}</h2>
                <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                  {data.incoming.map((row: any) => (
                    <li key={row.user.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <PersonLink row={row} />
                      <span className="flex max-w-full flex-wrap gap-2">
                        <Button type="button" size="sm" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ userId: row.user.id, accept: true })}>
                          <Check className="size-4" aria-hidden="true" /> {t("social.acceptFriend")}
                        </Button>
                        <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" disabled={respond.isPending} onClick={() => respond.mutate({ userId: row.user.id, accept: false })}>
                          {t("social.declineFriend")}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {data.outgoing.length > 0 && (
              <section aria-label={t("social.outgoingRequests")} className="mt-8">
                <h2 className="text-[17px] leading-6 font-semibold">{t("social.outgoingRequests")}</h2>
                <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                  {data.outgoing.map((row: any) => (
                    <li key={row.user.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                      <PersonLink row={row} />
                      <Button type="button" size="sm" variant="outline" className="min-h-11 shrink-0 rounded-full font-semibold" disabled={remove.isPending} onClick={() => remove.mutate({ userId: row.user.id })}>
                        <X className="size-4" aria-hidden="true" /> {t("social.cancelRequest")}
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-label={t("social.friendsTitle")} className="mt-8">
              <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
                <Users className="size-5 text-primary-text" aria-hidden="true" />
                {t("social.friendsCount", { count: data.friends.length })}
              </h2>
              {data.friends.length === 0 ? (
                <div className="mt-3">
                  <EmptyBox>{t("social.noFriendsYet")}</EmptyBox>
                </div>
              ) : (
                <ul className="mt-3 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                  {data.friends.map((row: any) => (
                    <li key={row.user.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <PersonLink row={row} />
                        <details className="discovery-person-actions">
                          <summary aria-label={`${t("common.more")} · ${row.user.name}`}>
                            <Ellipsis className="size-5" aria-hidden="true" />
                          </summary>
                          <div className="mt-1 flex flex-wrap gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant={row.closeFriend ? "default" : "outline"}
                            className="min-h-11 rounded-full font-semibold"
                            aria-pressed={row.closeFriend}
                            disabled={close.isPending}
                            onClick={() => close.mutate({ userId: row.user.id, close: !row.closeFriend })}
                          >
                            <Star className={`size-4 ${row.closeFriend ? "fill-current" : ""}`} aria-hidden="true" />
                            {t("social.closeFriend")}
                          </Button>
                          <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => setMemoriesFor(row)}>
                            <History className="size-4" aria-hidden="true" /> {t("social.memories")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="min-h-11 text-muted-foreground rounded-full font-semibold"
                            disabled={remove.isPending}
                            onClick={() => setRemoving(row)}
                          >
                            <UserMinus className="size-4" aria-hidden="true" /> {t("social.removeFriend")}
                          </Button>
                        </div>
                        </details>
                      </div>
                      {row.since && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("social.friendsSince", { date: formatDate(row.since, language) })}
                          {row.years > 0 ? ` · ${t("social.friendshipYears", { count: row.years })}` : ""}
                          {row.markedMeClose ? ` · ${t("social.markedYouClose")}` : ""}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            </>}
            {view === "dates" && <>
            {anniversaries.length > 0 && (
              <section aria-label={t("social.anniversaries")} className="mt-8">
                <h2 className="text-[17px] leading-6 font-semibold">{t("social.anniversaries")}</h2>
                <ul className="mt-3 space-y-2">
                  {anniversaries.map((row: any) => (
                    <li key={row.user.id} className="rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-3 text-sm">
                      {row.daysUntilAnniversary === 0
                        ? t("social.anniversaryToday", { name: row.user.name, count: row.years + 1 })
                        : t("social.anniversaryInDays", {
                            name: row.user.name,
                            count: row.daysUntilAnniversary ?? 0,
                            years: row.years + 1,
                          })}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section aria-label={t("social.birthdays")} className="mt-8">
              <h2 className="flex items-center gap-2 text-[17px] leading-6 font-semibold">
                <Cake className="size-5 text-primary-text" aria-hidden="true" /> {t("social.birthdays")}
              </h2>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-3">
                <span className="text-sm">
                  <span className="font-medium">{t("social.birthdayReminders")}</span>
                  <span className="block text-muted-foreground">{t("social.birthdayRemindersHint")}</span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={data.birthdayReminders ? "default" : "outline"}
                  className="min-h-11 rounded-full font-semibold"
                  aria-pressed={data.birthdayReminders}
                  disabled={birthdayPrefs.isPending}
                  onClick={() => birthdayPrefs.mutate({ enabled: !data.birthdayReminders })}
                >
                  {data.birthdayReminders ? t("common.on") : t("common.off")}
                </Button>
              </div>
              {data.birthdayReminders &&
                (data.upcomingBirthdays.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">{t("social.noUpcomingBirthdays")}</p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {data.upcomingBirthdays.map((row: any) => (
                      <li key={row.userId} className="flex items-center gap-3 rounded-2xl border border-border bg-card shadow-(--shadow-card) px-4 py-3 text-sm">
                        <UserAvatar name={row.user.name} image={row.user.image} size="sm" />
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {row.daysUntil === 0
                            ? t("social.birthdayToday", { name: row.user.name })
                            : t("social.birthdayInDays", { name: row.user.name, count: row.daysUntil })}
                        </span>
                        <span className="text-muted-foreground">{formatDate(row.date, language)}</span>
                      </li>
                    ))}
                  </ul>
                ))}
            </section>

            </>}
            {view === "lists" && <>
            <section aria-label={t("social.friendLists")} className="mt-8">
              <h2 className="text-[17px] leading-6 font-semibold">{t("social.friendLists")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("social.friendListsHint")}</p>
              <form
                className="mt-3 grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (newListName.trim()) createList.mutate({ name: newListName.trim() });
                }}
              >
                <label className={`${labelCls} min-w-0`}>
                  {t("social.newListName")}
                  <input value={newListName} maxLength={60} onChange={(event) => setNewListName(event.target.value)} className={inputCls} />
                </label>
                <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!newListName.trim() || createList.isPending}>
                  <ListPlus className="size-4" aria-hidden="true" /> {t("social.createList")}
                </Button>
              </form>
              {data.lists.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">{t("social.noListsYet")}</p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {data.lists.map((list: any) => (
                    <li key={list.id} className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="min-w-0 flex-[1_1_12rem] text-base font-semibold [overflow-wrap:anywhere]">{list.name}</h3>
                        <span className="text-xs text-muted-foreground">{t("social.listMembersCount", { count: list.members.length })}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="min-h-11 rounded-full font-semibold"
                          aria-expanded={editingList === list.id}
                          onClick={() => setEditingList(editingList === list.id ? null : list.id)}
                        >
                          <Pencil className="size-4" aria-hidden="true" /> {t("social.editListMembers")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="min-h-11 text-muted-foreground hover:text-destructive rounded-full font-semibold"
                          disabled={deleteList.isPending}
                          onClick={() => deleteList.mutate({ listId: list.id })}
                        >
                          <Trash2 className="size-4" aria-hidden="true" /> {t("common.delete")}
                        </Button>
                      </div>
                      {list.members.length > 0 && (
                        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{list.members.map((member: any) => member.name).join(", ")}</p>
                      )}
                      {editingList === list.id && (
                        <ListMembersEditor
                          listName={list.name}
                          friends={data.friends}
                          memberIds={list.members.map((member: any) => member.id)}
                          saving={setMembers.isPending || renameList.isPending}
                          onSave={async (name, userIds) => {
                            try {
                              if (name.trim() && name.trim() !== list.name) {
                                await renameList.mutateAsync({ listId: list.id, name: name.trim() });
                              }
                              await setMembers.mutateAsync({ listId: list.id, userIds });
                              setEditingList(null);
                            } catch {
                              // Error toast comes from the mutation; keep the
                              // editor open so the selection is not lost.
                            }
                          }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            </>}
          </>
        )}
      </section>

      <SimpleDialog open={Boolean(removing)} title={t("social.removeFriend")} onClose={() => setRemoving(null)}>
        <p dir="auto" className="wrap-anywhere font-semibold">{removing?.user.name}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={remove.isPending} onClick={() => setRemoving(null)}>{t("common.cancel")}</Button>
          <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => {
            if (removing) remove.mutate({ userId: removing.user.id }, { onSuccess: () => setRemoving(null) });
          }}>{t("social.removeFriend")}</Button>
        </div>
      </SimpleDialog>
      <MemoriesDialog friend={memoriesFor} onClose={() => setMemoriesFor(null)} />
    </SocialAppShell>
  );
}

function PersonLink({ row }: { row: FriendRow }) {
  return (
    <Link
      to="/users/$userId"
      params={{ userId: row.user.id }}
      className="flex min-h-11 min-w-0 flex-[1_1_12rem] items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-ring"
    >
      <UserAvatar name={row.user.name} image={row.user.image} />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold">{row.user.name}</span>
        {row.user.username && <span className="block truncate text-sm text-muted-foreground">@{row.user.username}</span>}
      </span>
    </Link>
  );
}

function ListMembersEditor({
  listName,
  friends,
  memberIds,
  saving,
  onSave,
}: {
  listName: string;
  friends: FriendRow[];
  memberIds: string[];
  saving: boolean;
  onSave: (name: string, userIds: string[]) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(listName);
  const [selected, setSelected] = useState<string[]>(memberIds);
  return (
    <div className="mt-3 border-t border-border pt-3">
      <label className={labelCls}>
        {t("social.listName")}
        <input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} className={inputCls} />
      </label>
      {friends.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("social.noFriendsYet")}</p>
      ) : (
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">
          {friends.map((friend) => (
            <li key={friend.user.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(friend.user.id)}
                  onChange={(event) =>
                    setSelected((ids) =>
                      event.target.checked ? [...ids, friend.user.id] : ids.filter((id) => id !== friend.user.id),
                    )
                  }
                  className="size-5 accent-primary"
                />
                {friend.user.name}
              </label>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" size="sm" className="mt-3 min-h-11 rounded-full font-semibold" disabled={saving} onClick={() => void onSave(name, selected)}>
        {t("common.save")}
      </Button>
    </div>
  );
}

function MemoriesDialog({ friend, onClose }: { friend: FriendRow | null; onClose: () => void }) {
  const { t, language } = useI18n();
  const query = useQuery({
    ...trpc.social.memories.queryOptions({ userId: friend?.user.id ?? "", limit: 20 }),
    enabled: Boolean(friend),
  });
  return (
    <SimpleDialog
      open={Boolean(friend)}
      title={friend ? t("social.memoriesWith", { name: friend.user.name }) : t("social.memories")}
      onClose={onClose}
    >
      {query.isPending ? (
        <LoadingLine />
      ) : !query.data?.items.length ? (
        <p className="text-sm text-muted-foreground">{t("social.memoriesEmpty")}</p>
      ) : (
        <ul className="space-y-3">
          {query.data.items.map((post: any) => (
            <li key={post.id} className="rounded-2xl border border-border p-3">
              <p className="text-xs text-muted-foreground">
                {post.author.name} · {formatDateTime(post.createdAt, language)}
              </p>
              <div className="mt-1 text-sm leading-6 break-words"><RichText content={post.content} /></div>
              {post.imageUrl && <img src={post.imageUrl} alt="" className="mt-2 aspect-[16/10] max-h-64 w-full rounded-xl object-cover" loading="lazy" decoding="async" />}
              <Link
                to="/posts/$postId"
                params={{ postId: post.id }}
                className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary-text underline-offset-4 hover:underline"
              >
                {t("common.openPost")}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </SimpleDialog>
  );
}
