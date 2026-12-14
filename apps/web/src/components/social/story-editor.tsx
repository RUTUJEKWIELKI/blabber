import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eraser, ImagePlus, Pencil, Trash2, Type, Video } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { UserSearchPicker, inputCls, labelCls, type PersonUser } from "@/components/extras/shared";
import { SimpleDialog } from "@/components/post-extras";
import { useI18n } from "@/lib/i18n";
import { uploadErrorKey, uploadImage } from "@/lib/upload";
import { trpc, trpcClient } from "@/utils/trpc";

import { StoryElements } from "./story-elements";
import { STORY_BACKGROUND_CLASSES, STORY_DRAW_COLORS, type SocialStory, type StoryElement } from "./types";

const STICKERS = ["❤️", "🔥", "😂", "👏", "🎉", "☕", "🌿", "⭐", "👀", "💯"];
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;

let elementSeq = 0;
const nextId = () => `el-${Date.now().toString(36)}-${elementSeq++}`;

/** Presigned upload for story video (mp4/webm), mirroring lib/upload. */
async function uploadStoryVideo(file: File): Promise<string> {
  if (!["video/mp4", "video/webm"].includes(file.type) || file.size > MAX_VIDEO_BYTES || file.size <= 0) {
    throw new Error("upload.unsupportedType");
  }
  const { uploadUrl, publicUrl } = await trpcClient.upload.createPresignedUpload.mutate({
    contentType: file.type,
    size: file.size,
    purpose: "story",
  });
  const response = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type, "Cache-Control": "public, max-age=31536000, immutable" },
    body: file,
  });
  if (!response.ok) throw new Error("upload.failed");
  return publicUrl;
}

/**
 * Stories 2.0 editor: canvas preview with solid backgrounds, photo/video,
 * text and sticker elements (position sliders), freehand drawing,
 * poll/quiz/question/countdown widgets, audience + co-author pickers.
 */
export function StoryEditorDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, tError } = useI18n();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [background, setBackground] = useState("green");
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<"image" | "video" | "text">("text");
  const [uploading, setUploading] = useState(false);
  const [elements, setElements] = useState<StoryElement[]>([]);
  const [audience, setAudience] = useState<"everyone" | "closeFriends" | "custom">("everyone");
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [coAuthors, setCoAuthors] = useState<PersonUser[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [drawColor, setDrawColor] = useState<string>(STORY_DRAW_COLORS[0]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const currentStroke = useRef<Array<[number, number]> | null>(null);
  const [, forceStroke] = useState(0);

  const overview = useQuery({ ...trpc.social.friendsOverview.queryOptions(), enabled: open });
  const friends = overview.data?.friends ?? [];

  const create = useMutation(
    trpc.social.createStory2.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.storyPublished"));
        setText("");
        setMediaUrl(null);
        setMediaType("text");
        setElements([]);
        setCustomIds([]);
        setCoAuthors([]);
        onClose();
        await queryClient.invalidateQueries();
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  async function handleFile(file: File) {
    setUploading(true);
    try {
      if (file.type.startsWith("video/")) {
        setMediaUrl(await uploadStoryVideo(file));
        setMediaType("video");
      } else {
        setMediaUrl(await uploadImage(file, "story"));
        setMediaType("image");
      }
    } catch (error) {
      const key = uploadErrorKey(error);
      toast.error(key ? t(key) : tError(error));
    } finally {
      setUploading(false);
    }
  }

  function canvasPoint(event: React.PointerEvent): [number, number] {
    const rect = canvasRef.current!.getBoundingClientRect();
    return [
      Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
      Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
    ];
  }

  const previewStory: SocialStory = {
    id: "preview",
    userId: "me",
    mediaUrl,
    text: text || null,
    background,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    seen: true,
    mine: true,
    audience,
    customAudience: customIds,
    archived: false,
    highlightId: null,
    mediaType,
    elements,
    coAuthors: [],
    myCoAuthorStatus: null,
  };

  const addElement = (element: StoryElement) => setElements((rows) => [...rows.slice(-29), element]);
  const updateElement = (id: string, patch: Partial<StoryElement>) =>
    setElements((rows) => rows.map((row) => (row.id === id ? ({ ...row, ...patch } as StoryElement) : row)));
  const removeElement = (id: string) => setElements((rows) => rows.filter((row) => row.id !== id));

  return (
    <SimpleDialog open={open} title={t("extras.addStory")} onClose={onClose} footer={(
      <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm font-medium hover:bg-muted">
            <ImagePlus className="size-4" aria-hidden="true" />
            {uploading ? t("upload.uploading") : t("extras.storyAddPhoto")}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
                event.target.value = "";
              }}
            />
          </label>
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-border px-3 text-sm font-medium hover:bg-muted">
            <Video className="size-4" aria-hidden="true" />
            {t("social.storyAddVideo")}
            <input
              type="file"
              accept="video/mp4,video/webm"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
                event.target.value = "";
              }}
            />
          </label>
          {mediaUrl && (
            <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full font-semibold" onClick={() => { setMediaUrl(null); setMediaType("text"); }}>
                {t("common.clear")}
              </Button>
            )}
        <span className="flex-1" />
        <Button
          type="button"
          className="min-h-11 shrink-0 rounded-full px-5 font-semibold"
          disabled={(!text.trim() && !mediaUrl && elements.length === 0) || uploading || create.isPending}
          onClick={() =>
            create.mutate({
              mediaUrl: mediaUrl ?? undefined,
              text: text.trim() || undefined,
              background: mediaUrl ? undefined : background,
              mediaType,
              audience,
              customAudienceIds: audience === "custom" ? customIds : undefined,
              coAuthorIds: coAuthors.map((person) => person.id),
              elements: elements as unknown as Array<Record<string, unknown>>,
            })
          }
        >
          {create.isPending ? t("common.saving") : t("extras.storyPublish")}
        </Button>
      </div>
    )}>
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t("extras.storyHint")}</p>

        <div
          ref={canvasRef}
          className={`relative mx-auto flex aspect-[4/5] max-h-[40dvh] w-full max-w-[20rem] touch-none items-center justify-center overflow-hidden rounded-2xl ${
            mediaUrl ? "bg-muted" : (STORY_BACKGROUND_CLASSES[background] ?? STORY_BACKGROUND_CLASSES.green)
          }`}
          onPointerDown={(event) => {
            if (!drawing) return;
            (event.target as HTMLElement).setPointerCapture(event.pointerId);
            currentStroke.current = [canvasPoint(event)];
            forceStroke((n) => n + 1);
          }}
          onPointerMove={(event) => {
            if (!drawing || !currentStroke.current) return;
            currentStroke.current = [...currentStroke.current.slice(-599), canvasPoint(event)];
            forceStroke((n) => n + 1);
          }}
          onPointerUp={() => {
            if (!drawing || !currentStroke.current) return;
            if (currentStroke.current.length >= 2) {
              addElement({ id: nextId(), type: "drawing", color: drawColor, width: 4, points: currentStroke.current });
            }
            currentStroke.current = null;
            forceStroke((n) => n + 1);
          }}
        >
          {mediaUrl && mediaType === "video" ? (
            <video src={mediaUrl} className="absolute inset-0 h-full w-full object-cover" muted loop autoPlay playsInline />
          ) : mediaUrl ? (
            <img src={mediaUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <p className="p-6 text-center text-2xl font-semibold break-words whitespace-pre-wrap">
              {text || t("extras.storyTextPlaceholder")}
            </p>
          )}
          <StoryElements story={previewStory} interactive={false} />
          {currentStroke.current && currentStroke.current.length >= 2 && (
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polyline
                points={currentStroke.current.map(([x, y]) => `${x},${y}`).join(" ")}
                fill="none"
                stroke={drawColor}
                strokeWidth={1}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
        </div>

        <label className={labelCls}>
          {t("extras.yourStory")}
          <textarea
            value={text}
            maxLength={280}
            rows={2}
            onChange={(event) => setText(event.target.value)}
            placeholder={t("extras.storyTextPlaceholder")}
            className={`${inputCls} min-h-16 resize-none py-2`}
          />
        </label>

        <div>
          <span className="text-sm font-medium">{t("extras.storyBackground")}</span>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("extras.storyBackground")}>
            {Object.entries(STORY_BACKGROUND_CLASSES).map(([key, cls]) => (
              <button
                key={key}
                type="button"
                aria-pressed={background === key}
                aria-label={key}
                onClick={() => setBackground(key)}
                className={`h-11 w-14 cursor-pointer rounded-xl border ${cls} ${background === key ? "border-primary ring-2 ring-ring" : "border-border"}`}
              />
            ))}
          </div>
        </div>


        <fieldset className="rounded-2xl border border-border p-3">
          <legend className="px-1 text-sm font-semibold">{t("social.storyElements")}</legend>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => addElement({ id: nextId(), type: "text", text: t("social.storyTextElement"), x: 50, y: 30, size: 28 })}>
              <Type className="size-4" aria-hidden="true" /> {t("social.storyAddText")}
            </Button>
            <Button type="button" size="sm" variant={drawing ? "default" : "outline"} className="min-h-11 rounded-full font-semibold" aria-pressed={drawing} onClick={() => setDrawing((v) => !v)}>
              <Pencil className="size-4" aria-hidden="true" /> {t("social.storyDraw")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => addElement({ id: nextId(), type: "poll", question: t("social.storyPollQuestion"), options: [t("social.storyYes"), t("social.storyNo")], x: 50, y: 65 })}>
              {t("social.storyAddPoll")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => addElement({ id: nextId(), type: "quiz", question: t("social.storyQuizQuestion"), options: ["", ""], correctIndex: 0, x: 50, y: 65 })}>
              {t("social.storyAddQuiz")}
            </Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => addElement({ id: nextId(), type: "question", prompt: t("social.storyQuestionPrompt"), x: 50, y: 65 })}>
              {t("social.storyAddQuestion")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-11 rounded-full font-semibold"
              onClick={() =>
                addElement({
                  id: nextId(),
                  type: "countdown",
                  label: t("social.storyCountdownLabel"),
                  endsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
                  x: 50,
                  y: 65,
                })
              }
            >
              {t("social.storyAddCountdown")}
            </Button>
          </div>
          <div className="mt-3">
            <span className="text-sm font-medium">{t("social.storyStickers")}</span>
            <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={t("social.storyStickers")}>
              {STICKERS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  className="min-h-11 min-w-11 cursor-pointer rounded-full text-2xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => addElement({ id: nextId(), type: "sticker", emoji, x: 50, y: 45, size: 44 })}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
          {drawing && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{t("social.storyDrawColor")}</span>
              {STORY_DRAW_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={color}
                  aria-pressed={drawColor === color}
                  onClick={() => setDrawColor(color)}
                  className={`size-11 cursor-pointer rounded-full border ${drawColor === color ? "ring-2 ring-ring" : "border-border"}`}
                  style={{ backgroundColor: color }}
                />
              ))}
              <span className="text-xs text-muted-foreground">{t("social.storyDrawHint")}</span>
            </div>
          )}
          {elements.length > 0 && (
            <ul className="mt-3 space-y-3">
              {elements.map((element) => (
                <li key={element.id} className="rounded-xl border border-border p-3">
                  <ElementEditor element={element} onChange={(patch) => updateElement(element.id, patch)} onRemove={() => removeElement(element.id)} />
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <label className={labelCls}>
          {t("social.storyAudience")}
          <Select value={audience} onChange={(event) => setAudience(event.target.value as typeof audience)} className={inputCls}>
            <option value="everyone">{t("social.audienceEveryone")}</option>
            <option value="closeFriends">{t("social.audienceCloseFriends")}</option>
            <option value="custom">{t("social.audienceCustom")}</option>
          </Select>
        </label>
        {audience === "custom" && (
          <fieldset>
            <legend className="text-sm font-medium">{t("social.audiencePickPeople")}</legend>
            {friends.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">{t("social.noFriendsYet")}</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {friends.map((friend: any) => (
                  <li key={friend.user.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={customIds.includes(friend.user.id)}
                        onChange={(event) =>
                          setCustomIds((ids) =>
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
          </fieldset>
        )}

        <div>
          <span className="text-sm font-medium">{t("social.storyCoAuthors")}</span>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("social.storyCoAuthorsHint")}</p>
          {coAuthors.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {coAuthors.map((person) => (
                <li key={person.id} className="inline-flex items-center gap-1 rounded-xl bg-accent px-2 py-1 text-sm">
                  {person.name}
                  <button
                    type="button"
                    aria-label={t("common.delete")}
                    className="min-h-11 min-w-11 cursor-pointer"
                    onClick={() => setCoAuthors((rows) => rows.filter((row) => row.id !== person.id))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          {coAuthors.length < 5 && (
            <div className="mt-2">
              <UserSearchPicker
                label={t("social.storyAddCoAuthor")}
                placeholder={t("social.searchPeople")}
                excludeIds={coAuthors.map((person) => person.id)}
                onPick={(person) => setCoAuthors((rows) => [...rows, person])}
              />
            </div>
          )}
        </div>

      </div>
    </SimpleDialog>
  );
}

function ElementEditor({
  element,
  onChange,
  onRemove,
}: {
  element: StoryElement;
  onChange: (patch: Partial<StoryElement>) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const position = "x" in element && (
    <div className="mt-2 grid grid-cols-2 gap-3">
      <label className="text-xs font-medium text-muted-foreground">
        {t("social.storyPositionX")}
        <input type="range" min={5} max={95} value={element.x} onChange={(e) => onChange({ x: Number(e.target.value) })} className="min-h-11 w-full" />
      </label>
      <label className="text-xs font-medium text-muted-foreground">
        {t("social.storyPositionY")}
        <input type="range" min={5} max={95} value={element.y} onChange={(e) => onChange({ y: Number(e.target.value) })} className="min-h-11 w-full" />
      </label>
    </div>
  );
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{t(`social.storyElement.${element.type}` as never)}</span>
        <Button type="button" size="sm" variant="ghost" className="min-h-11 text-muted-foreground hover:text-destructive rounded-full font-semibold" aria-label={t("common.delete")} onClick={onRemove}>
          {element.type === "drawing" ? <Eraser className="size-4" aria-hidden="true" /> : <Trash2 className="size-4" aria-hidden="true" />}
        </Button>
      </div>
      {element.type === "text" && (
        <input value={element.text} maxLength={200} onChange={(e) => onChange({ text: e.target.value })} className={inputCls} aria-label={t("social.storyAddText")} />
      )}
      {(element.type === "poll" || element.type === "quiz") && (
        <div className="space-y-2">
          <input value={element.question} maxLength={140} onChange={(e) => onChange({ question: e.target.value })} className={inputCls} aria-label={t("social.storyPollQuestion")} />
          {element.options.map((option, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                value={option}
                maxLength={60}
                onChange={(e) => onChange({ options: element.options.map((o, i) => (i === index ? e.target.value : o)) })}
                className={inputCls}
                aria-label={t("composer.optionN", { count: index + 1 })}
              />
              {element.type === "quiz" && (
                <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-1 text-xs">
                  <input
                    type="radio"
                    name={`quiz-correct-${element.id}`}
                    checked={element.correctIndex === index}
                    onChange={() => onChange({ correctIndex: index })}
                    className="size-5 accent-primary"
                  />
                  {t("social.storyQuizCorrectOption")}
                </label>
              )}
            </div>
          ))}
          {element.options.length < 4 && (
            <Button type="button" size="sm" variant="outline" className="min-h-11 rounded-full font-semibold" onClick={() => onChange({ options: [...element.options, ""] })}>
              {t("composer.addOption")}
            </Button>
          )}
        </div>
      )}
      {element.type === "question" && (
        <input value={element.prompt} maxLength={140} onChange={(e) => onChange({ prompt: e.target.value })} className={inputCls} aria-label={t("social.storyQuestionPrompt")} />
      )}
      {element.type === "countdown" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <input value={element.label} maxLength={80} onChange={(e) => onChange({ label: e.target.value })} className={inputCls} aria-label={t("social.storyCountdownLabel")} />
          <input
            type="datetime-local"
            value={element.endsAt.slice(0, 16)}
            onChange={(e) => e.target.value && onChange({ endsAt: new Date(e.target.value).toISOString() })}
            className={inputCls}
            aria-label={t("social.storyCountdownEnds")}
          />
        </div>
      )}
      {position}
    </div>
  );
}
