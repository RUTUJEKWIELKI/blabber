import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, LayoutGrid, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  EmptyBox,
  ErrorLine,
  LoadingLine,
  PageHeader,
  chipCls,
  inputCls,
  labelCls,
  panelCls,
  useInvalidate,
} from "@/components/extras/shared";
import { PostCard, type FeedPost } from "@/components/post-card";
import { BookmarkPostPicker, type PickablePost } from "@/components/bookmark-post-picker";
import { CreateDisclosure } from "@/components/create-disclosure";
import SocialAppShell from "@/components/social-app-shell";
import { translate, useI18n } from "@/lib/i18n";
import { getLanguage } from "@/lib/preferences";
import { trpc } from "@/utils/trpc";

export const Route = createFileRoute("/_auth/boards")({
  component: BoardsPage,
  head: () => ({ meta: [{ title: translate(getLanguage(), "title.boards") }] }),
});

type Board = {
  id: string;
  name: string;
  description: string | null;
  kind: string;
  itemCount: number;
};
type BoardItem = {
  id: string;
  post: FeedPost | null;
  imageUrl: string | null;
  note: string | null;
};

function BoardDetail({
  boardId,
  currentUserId,
  onBack,
}: {
  boardId: string;
  currentUserId: string;
  onBack: () => void;
}) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const [imageUrl, setImageUrl] = useState("");
  const [note, setNote] = useState("");
  const [selectedPost, setSelectedPost] = useState<PickablePost | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const query = useQuery(trpc.extras.getBoard.queryOptions({ id: boardId }));
  const add = useMutation(
    trpc.extras.addBoardItem.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.boardItemAdded"));
        setImageUrl("");
        setNote("");
        setSelectedPost(null);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const removeItem = useMutation(
    trpc.extras.removeBoardItem.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.boardItemRemoved"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  if (query.isPending) return <LoadingLine />;
  if (query.isError || !query.data) return <ErrorLine />;
  const { board } = query.data;
  const items = query.data.items as unknown as BoardItem[];
  const canAdd = Boolean(imageUrl.trim() || note.trim() || selectedPost);

  return (
    <div className="mt-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> {t("extras.boardBack")}
      </button>
      <h2 className="mt-2 text-[21px] leading-7 font-[650] tracking-[-0.01em]">{board.name}</h2>
      {board.description && <p className="mt-1 text-sm text-muted-foreground">{board.description}</p>}
      <p className="mt-1 text-xs text-muted-foreground">
        {t(board.kind === "moment" ? "extras.boardKindMoment" : "extras.boardKindBoard")} ·{" "}
        {t("extras.boardItems", { count: board.itemCount })}
      </p>

      <CreateDisclosure label={t("extras.boardAddItem")} open={addOpen} onOpenChange={setAddOpen} className="mt-5" panelClassName="mt-4">
      <form
        className={`${panelCls} space-y-4`}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canAdd) return;
          add.mutate({
            boardId,
            imageUrl: imageUrl.trim() || undefined,
            note: note.trim() || undefined,
            postId: selectedPost?.id,
          });
        }}
      >
        <label className={labelCls}>
          {t("extras.boardItemImageUrl")}
          <input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://example.com" className={inputCls} />
        </label>
        <BookmarkPostPicker selected={selectedPost} onSelect={setSelectedPost} bookmarkedOnly={false} enabled={addOpen} />
        <label className={labelCls}>
          {t("extras.boardItemNote")}
          <textarea
            value={note}
            maxLength={500}
            rows={2}
            onChange={(e) => setNote(e.target.value)}
            className={`${inputCls} min-h-16 resize-none py-2`}
          />
        </label>
        <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!canAdd || add.isPending}>
          <Plus className="size-4" aria-hidden="true" /> {t("extras.boardAddItem")}
        </Button>
      </form>
      </CreateDisclosure>

      <div className="mt-6">
        {!items.length ? (
          <EmptyBox>{t("extras.boardNoItems")}</EmptyBox>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {items.map((item) => (
              <li key={item.id} className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-(--shadow-card)">
                <button
                  type="button"
                  aria-label={t("extras.boardRemoveItem")}
                  disabled={removeItem.isPending}
                  onClick={() => removeItem.mutate({ itemId: item.id })}
                  className="absolute top-2 right-2 z-10 flex size-11 cursor-pointer items-center justify-center rounded-full bg-card/90 text-muted-foreground shadow-(--shadow-card) hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
                {item.post ? (
                  <div className="py-2">
                    <PostCard post={item.post} currentUserId={currentUserId} />
                  </div>
                ) : item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt={item.note ?? t("extras.boardImageAlt")}
                    className="aspect-[16/10] max-h-72 w-full object-cover"
                    loading="lazy"
                  />
                ) : null}
                {item.note && !item.post && (
                  <p className="px-4 py-3 text-sm leading-6 break-words whitespace-pre-wrap">{item.note}</p>
                )}
                {item.note && item.post && (
                  <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground break-words">
                    {item.note}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function BoardsPage() {
  const { t, tError } = useI18n();
  const { session } = Route.useRouteContext();
  const user = session.data!.user;
  const invalidate = useInvalidate();
  const [kind, setKind] = useState<"all" | "board" | "moment">("all");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [newKind, setNewKind] = useState<"board" | "moment">("board");
  const [openBoardId, setOpenBoardId] = useState<string | null>(null);

  const boards = useQuery(
    trpc.extras.listBoards.queryOptions(kind === "all" ? undefined : { kind }),
  );
  const create = useMutation(
    trpc.extras.createBoard.mutationOptions({
      onSuccess: async (board) => {
        toast.success(t("extras.boardCreated"));
        setName("");
        setDescription("");
        setOpenBoardId(board.id);
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  const remove = useMutation(
    trpc.extras.deleteBoard.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.boardDeleted"));
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  const FILTERS = [
    { id: "all", label: "extras.boardAll" },
    { id: "board", label: "extras.boardKindBoard" },
    { id: "moment", label: "extras.boardKindMoment" },
  ] as const;

  return (
    <SocialAppShell activePage="bookmarks">
      <section className="py-6 sm:py-8">
        <PageHeader title={t("extras.boardsTitle")} subtitle={t("extras.boardsSubtitle")} />
        {openBoardId ? (
          <BoardDetail boardId={openBoardId} currentUserId={user.id} onBack={() => setOpenBoardId(null)} />
        ) : (
          <>
            <CreateDisclosure label={t("extras.boardCreate")} className="mt-6" panelClassName="mt-4">
            <form
              className={`${panelCls} space-y-4`}
              onSubmit={(event) => {
                event.preventDefault();
                if (!name.trim()) return;
                create.mutate({
                  name: name.trim(),
                  description: description.trim() || undefined,
                  kind: newKind,
                });
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <label className={labelCls}>
                  {t("extras.boardName")}
                  <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={inputCls} />
                </label>
                <label className={labelCls}>
                  {t("extras.boardDescription")}
                  <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} className={inputCls} />
                </label>
              </div>
              <div>
                <span className="text-sm font-medium">{t("extras.boardKind")}</span>
                <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("extras.boardKind")}>
                  {(["board", "moment"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={newKind === value}
                      onClick={() => setNewKind(value)}
                      className={`${chipCls} ${newKind === value ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
                    >
                      {t(value === "moment" ? "extras.boardKindMoment" : "extras.boardKindBoard")}
                    </button>
                  ))}
                </div>
              </div>
              <Button type="submit" className="min-h-11 rounded-full font-semibold" disabled={!name.trim() || create.isPending}>
                <LayoutGrid className="size-4" aria-hidden="true" /> {t("extras.boardCreate")}
              </Button>
            </form>
            </CreateDisclosure>

            <div className="mt-8 flex flex-wrap gap-2" role="group" aria-label={t("extras.boardsTitle")}>
              {FILTERS.map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={kind === filter.id}
                  onClick={() => setKind(filter.id)}
                  className={`${chipCls} ${kind === filter.id ? "border-primary bg-primary/10 font-semibold text-primary-text" : "border-border bg-card text-muted-foreground hover:text-foreground"}`}
                >
                  {t(filter.label)}
                </button>
              ))}
            </div>

            <div className="mt-4">
              {boards.isPending ? (
                <LoadingLine />
              ) : boards.isError ? (
                <ErrorLine />
              ) : !boards.data.items.length ? (
                <EmptyBox>{t("extras.boardEmpty")}</EmptyBox>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {(boards.data.items as Board[]).map((board) => (
                    <li key={board.id} className={panelCls}>
                      <div className="flex items-start gap-2">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[17px] leading-6 font-semibold">{board.name}</span>
                          {board.description && (
                            <span className="block truncate text-sm text-muted-foreground">{board.description}</span>
                          )}
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {t(board.kind === "moment" ? "extras.boardKindMoment" : "extras.boardKindBoard")} ·{" "}
                            {t("extras.boardItems", { count: board.itemCount })}
                          </span>
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive rounded-full font-semibold"
                          aria-label={t("extras.boardDelete")}
                          disabled={remove.isPending}
                          onClick={() => remove.mutate({ id: board.id })}
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                        </Button>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-3 min-h-11 rounded-full font-semibold"
                        onClick={() => setOpenBoardId(board.id)}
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
