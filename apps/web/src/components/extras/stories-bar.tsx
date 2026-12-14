import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ImageUploadButton } from "@/components/image-upload-button";
import { SimpleDialog } from "@/components/post-extras";
import { UserAvatar } from "@/components/user-avatar";
import { formatRelativeTime } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { trpc } from "@/utils/trpc";

import { inputCls, labelCls, useInvalidate, type PersonUser } from "./shared";

type Story = {
  id: string;
  mediaUrl: string | null;
  text: string | null;
  background: string | null;
  createdAt: string;
  seen: boolean;
  mine: boolean;
};
type StoryGroup = { user: PersonUser; stories: Story[] };

const BACKGROUNDS: Record<string, string> = {
  green: "bg-primary text-primary-foreground",
  clay: "bg-[#9A3B1E] text-white",
  ink: "bg-foreground text-background",
  paper: "bg-accent text-foreground",
};

function AddStoryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, tError } = useI18n();
  const invalidate = useInvalidate();
  const [text, setText] = useState("");
  const [background, setBackground] = useState("green");
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const create = useMutation(
    trpc.extras.createStory.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.storyPublished"));
        setText("");
        setMediaUrl(null);
        onClose();
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );
  async function handleFile(file: File) {
    setUploading(true);
    try {
      setMediaUrl(await uploadImage(file, "story"));
    } catch (error) {
      const key = uploadErrorKey(error);
      toast.error(key ? t(key) : tError(error));
    } finally {
      setUploading(false);
    }
  }
  return (
    <SimpleDialog open={open} title={t("extras.addStory")} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("extras.storyHint")}</p>
        <div
          className={`flex min-h-40 items-center justify-center rounded-panel p-5 text-center ${mediaUrl ? "bg-muted" : (BACKGROUNDS[background] ?? BACKGROUNDS.green)}`}
        >
          {mediaUrl ? (
            <img src={mediaUrl} alt="" className="max-h-64 w-full rounded-control object-cover" />
          ) : (
            <p className="font-display text-xl font-semibold break-words whitespace-pre-wrap">
              {text || t("extras.storyTextPlaceholder")}
            </p>
          )}
        </div>
        <label className={labelCls}>
          {t("extras.yourStory")}
          <textarea
            value={text}
            maxLength={280}
            rows={3}
            onChange={(event) => setText(event.target.value)}
            placeholder={t("extras.storyTextPlaceholder")}
            className={`${inputCls} min-h-20 resize-none py-2`}
          />
        </label>
        <div>
          <span className="text-sm font-medium">{t("extras.storyBackground")}</span>
          <div className="mt-2 flex gap-2" role="group" aria-label={t("extras.storyBackground")}>
            {Object.entries(BACKGROUNDS).map(([key, cls]) => (
              <button
                key={key}
                type="button"
                aria-pressed={background === key}
                aria-label={key}
                onClick={() => setBackground(key)}
                className={`h-11 w-14 cursor-pointer rounded-control border ${cls} ${background === key ? "border-primary ring-2 ring-ring" : "border-border"}`}
              />
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ImageUploadButton
            label={t("extras.storyAddPhoto")}
            uploading={uploading}
            disabled={create.isPending}
            onFile={(file) => void handleFile(file)}
          />
          {mediaUrl && (
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setMediaUrl(null)}>
              {t("common.clear")}
            </Button>
          )}
        </div>
        <Button
          type="button"
          className="min-h-11"
          disabled={(!text.trim() && !mediaUrl) || uploading || create.isPending}
          onClick={() =>
            create.mutate({
              mediaUrl: mediaUrl ?? undefined,
              text: text.trim() || undefined,
              background: mediaUrl ? undefined : background,
            })
          }
        >
          {create.isPending ? t("common.saving") : t("extras.storyPublish")}
        </Button>
      </div>
    </SimpleDialog>
  );
}

function StoryViewer({
  groups,
  groupIndex,
  onClose,
  onGroupChange,
}: {
  groups: StoryGroup[];
  groupIndex: number;
  onClose: () => void;
  onGroupChange: (index: number) => void;
}) {
  const { t, tError, language } = useI18n();
  const invalidate = useInvalidate();
  const [storyIndex, setStoryIndex] = useState(0);
  const group = groups[groupIndex];
  const story = group?.stories[Math.min(storyIndex, (group?.stories.length ?? 1) - 1)];

  const view = useMutation(trpc.extras.viewStory.mutationOptions({ onSuccess: invalidate }));
  const remove = useMutation(
    trpc.extras.deleteStory.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.storyDeleted"));
        onClose();
        await invalidate();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  useEffect(() => {
    setStoryIndex(0);
  }, [groupIndex]);

  useEffect(() => {
    if (story && !story.mine && !story.seen) view.mutate({ storyId: story.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") next();
      if (event.key === "ArrowLeft") previous();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  if (!group || !story) return null;

  function next() {
    if (storyIndex < group!.stories.length - 1) setStoryIndex(storyIndex + 1);
    else if (groupIndex < groups.length - 1) onGroupChange(groupIndex + 1);
    else onClose();
  }
  function previous() {
    if (storyIndex > 0) setStoryIndex(storyIndex - 1);
    else if (groupIndex > 0) onGroupChange(groupIndex - 1);
  }

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-foreground/60 p-4" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("extras.viewStory", { name: group.user.name })}
        className="w-full max-w-md overflow-hidden rounded-panel border border-border bg-card shadow-lg"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex gap-1 px-4 pt-4" aria-hidden="true">
          {group.stories.map((item, index) => (
            <span
              key={item.id}
              className={`h-1 flex-1 rounded-full ${index <= storyIndex ? "bg-primary" : "bg-muted"}`}
            />
          ))}
        </div>
        <p className="sr-only" role="status">
          {t("extras.storyProgress", { current: storyIndex + 1, total: group.stories.length })}
        </p>
        <div className="flex items-center gap-3 px-4 py-3">
          <UserAvatar name={group.user.name} image={group.user.image} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{group.user.name}</span>
            <span className="block text-xs text-muted-foreground">
              {formatRelativeTime(story.createdAt, language)}
            </span>
          </span>
          {story.mine && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="min-h-11 min-w-11 text-muted-foreground hover:text-destructive"
              aria-label={t("extras.deleteStory")}
              disabled={remove.isPending}
              onClick={() => remove.mutate({ storyId: story.id })}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="min-h-11 min-w-11"
            aria-label={t("common.closeDialog")}
            onClick={onClose}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
        <div
          className={`flex min-h-80 items-center justify-center ${story.mediaUrl ? "bg-muted" : (BACKGROUNDS[story.background ?? "green"] ?? BACKGROUNDS.green)}`}
        >
          {story.mediaUrl ? (
            <img
              src={story.mediaUrl}
              alt={t("extras.storyPhotoAlt", { name: group.user.name })}
              className="max-h-[60svh] w-full object-cover"
            />
          ) : (
            <p className="p-6 text-center font-display text-2xl font-semibold break-words whitespace-pre-wrap">
              {story.text}
            </p>
          )}
        </div>
        {story.mediaUrl && story.text && (
          <p className="px-4 py-3 text-sm break-words whitespace-pre-wrap">{story.text}</p>
        )}
        <div className="flex items-center justify-between px-2 py-2">
          <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={previous}>
            <ChevronLeft className="size-4" aria-hidden="true" /> {t("extras.storyPrevious")}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={next}>
            {t("extras.storyNext")} <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  );
}

export function StoriesBar({ currentUser }: { currentUser: { id: string; name: string; image?: string | null } }) {
  const { t } = useI18n();
  const query = useQuery(trpc.extras.listStories.queryOptions());
  const [viewerGroup, setViewerGroup] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const groups = (query.data?.items ?? []) as StoryGroup[];
  const mineIndex = groups.findIndex((group) => group.user.id === currentUser.id);
  const others = groups.filter((group) => group.user.id !== currentUser.id);

  return (
    <section aria-label={t("extras.storiesTitle")} className="mt-6">
      <h2 className="sr-only">{t("extras.storiesTitle")}</h2>
      <ul className="flex gap-4 overflow-x-auto pb-2">
        <li className="flex w-16 shrink-0 flex-col items-center gap-1">
          <span className="relative">
            <button
              type="button"
              className="cursor-pointer rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              aria-label={mineIndex >= 0 ? t("extras.viewStory", { name: currentUser.name }) : t("extras.addStory")}
              onClick={() => (mineIndex >= 0 ? setViewerGroup(mineIndex) : setAdding(true))}
            >
              <span
                className={`block rounded-avatar p-0.5 ${mineIndex >= 0 ? "bg-primary" : "border-2 border-dashed border-control-border"}`}
              >
                <UserAvatar name={currentUser.name} image={currentUser.image} size="lg" />
              </span>
            </button>
            <button
              type="button"
              aria-label={t("extras.addStory")}
              onClick={() => setAdding(true)}
              className="absolute -right-1 -bottom-1 flex size-6 cursor-pointer items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </button>
          </span>
          <span className="w-full truncate text-center text-xs text-muted-foreground">{t("extras.yourStory")}</span>
        </li>
        {others.map((group) => {
          const unseen = group.stories.some((story) => !story.seen);
          const index = groups.indexOf(group);
          return (
            <li key={group.user.id} className="flex w-16 shrink-0 flex-col items-center gap-1">
              <button
                type="button"
                className="cursor-pointer rounded-avatar focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label={`${t("extras.viewStory", { name: group.user.name })}${unseen ? ` (${t("extras.storyUnseen")})` : ""}`}
                onClick={() => setViewerGroup(index)}
              >
                <span className={`block rounded-avatar p-0.5 ${unseen ? "bg-primary" : "bg-muted"}`}>
                  <UserAvatar name={group.user.name} image={group.user.image} size="lg" />
                </span>
              </button>
              <span className="w-full truncate text-center text-xs text-muted-foreground">{group.user.name}</span>
            </li>
          );
        })}
      </ul>
      {viewerGroup !== null && groups[viewerGroup] && (
        <StoryViewer
          groups={groups}
          groupIndex={viewerGroup}
          onClose={() => setViewerGroup(null)}
          onGroupChange={setViewerGroup}
        />
      )}
      <AddStoryDialog open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
