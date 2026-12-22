import { Button } from "@blabber/ui/components/button";
import { Select } from "@blabber/ui/components/select";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Eraser, Focus, ImagePlus, Pencil, Smile, Trash2, Type, Undo2, Video } from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";
import { toast } from "sonner";

import { ContentSwatches } from "@/components/content-swatches";
import { UserSearchPicker, inputCls, labelCls, type PersonUser } from "@/components/extras/shared";
import { SimpleDialog } from "@/components/post-extras";
import { useI18n } from "@/lib/i18n";
import { storyQolCopy } from "@/lib/i18n/story-qol";
import { deleteAbandonedUpload, uploadToStorage, uploadErrorKey, uploadImage } from "@/lib/upload";
import { trpc } from "@/utils/trpc";

import { completeStoryLayer, emptyLayers, layerReducer, STORY_LAYER_LIMIT, toLocalDateInput } from "./story-layer-state";
import { StoryElements } from "./story-elements";
import { STORY_BACKGROUNDS, STORY_BACKGROUND_CLASSES, STORY_DRAW_COLORS, type SocialStory, type StoryElement } from "./types";

const STICKERS = ["❤️", "🔥", "😂", "👏", "🎉", "☕", "🌿", "⭐", "👀", "💯", "✨", "🫶", "🎵", "🌙", "🪩", "🎮", "📸", "🌈", "🍕", "🐢"];
const MAX_VIDEO_BYTES = 8 * 1024 * 1024;

let elementSeq = 0;
const nextId = () => `el-${Date.now().toString(36)}-${elementSeq++}`;

/** Presigned upload for story video (mp4/webm), mirroring lib/upload. */
async function uploadStoryVideo(file: File): Promise<string> {
  if (!["video/mp4", "video/webm"].includes(file.type) || file.size > MAX_VIDEO_BYTES || file.size <= 0) {
    throw new Error("upload.unsupportedType");
  }
  const { publicUrl } = await uploadToStorage(file, "story", file.type);
  return publicUrl;
}

/**
 * Stories 2.0 editor: canvas preview with solid backgrounds, photo/video,
 * directly movable text and sticker layers, freehand drawing,
 * poll/quiz/question/countdown widgets, audience + co-author pickers.
 */
export function StoryEditorDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, tError, language } = useI18n();
  const copy = storyQolCopy(language);
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [background, setBackground] = useState("green");
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<"image" | "video" | "text">("text");
  const [uploading, setUploading] = useState(false);
  const [layers, dispatch] = useReducer(layerReducer, emptyLayers);
  const elements = layers.rows;
  const selected = elements.find((element) => element.id === layers.selectedId);
  const atLimit = elements.length >= STORY_LAYER_LIMIT;
  const invalid = elements.find((element) => !completeStoryLayer(element));
  const [tool, setTool] = useState<"stickers" | "widgets" | "background" | "draw" | null>(null);
  const uploadVersion = useRef(0);
  const [audience, setAudience] = useState<"everyone" | "closeFriends" | "custom">("everyone");
  const [customIds, setCustomIds] = useState<string[]>([]);
  const [coAuthors, setCoAuthors] = useState<PersonUser[]>([]);
  const drawing = tool === "draw" && !atLimit;
  const [drawColor, setDrawColor] = useState<string>(STORY_DRAW_COLORS[0].color);
  const canvasRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const focusNewLayer = useRef<string | null>(null);
  const focusInspector = useRef(false);
  const currentStroke = useRef<Array<[number, number]> | null>(null);
  const strokePointer = useRef<number | null>(null);
  const [, forceStroke] = useState(0);
  useEffect(() => () => { uploadVersion.current++; }, []);
  useEffect(() => {
    if (!open) {
      uploadVersion.current++;
      setUploading(false);
      currentStroke.current = null;
      strokePointer.current = null;
      setTool(null);
    }
  }, [open]);

  useEffect(() => {
    if (!selected || selected.id !== focusNewLayer.current) return;
    focusNewLayer.current = null;
    // The palette entry has disappeared: keep keyboard focus inside the editor.
    // On small screens this also brings the new layer or its first field into view.
    if (selected.type === "sticker") {
      canvasRef.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus();
    } else {
      const field = inspectorRef.current?.querySelector<HTMLInputElement>("input");
      field?.focus();
      if (field?.type === "text") field.select();
    }
  }, [selected]);

  useEffect(() => {
    if (!focusInspector.current) return;
    focusInspector.current = false;
    // Deleting a layer unmounts the clicked button and reordering to an
    // edge disables it; keep focus inside the editor instead of on body.
    const target = inspectorRef.current?.querySelector<HTMLElement>("select, input, button:not([disabled])")
      ?? canvasRef.current?.querySelector<HTMLElement>("button");
    target?.focus();
  }, [elements, layers.selectedId]);

  const overview = useQuery({ ...trpc.social.friendsOverview.queryOptions(), enabled: open });
  const friends = overview.data?.friends ?? [];

  const create = useMutation(
    trpc.social.createStory2.mutationOptions({
      onSuccess: async () => {
        toast.success(t("extras.storyPublished"));
        setText("");
        setMediaUrl(null);
        setMediaType("text");
        dispatch({ type: "reset" });
        setTool(null);
        setCustomIds([]);
        // Reset with the list: reopening must not inherit a custom
        // audience with nobody picked and a silently disabled Publish.
        setAudience("everyone");
        setCoAuthors([]);
        onClose();
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: trpc.social.listStories2.queryKey() }),
          queryClient.invalidateQueries({ queryKey: trpc.social.myStoryArchive.queryKey() }),
        ]);
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  async function handleFile(file: File) {
    const request = ++uploadVersion.current;
    const replaced = mediaUrl;
    setUploading(true);
    try {
      const video = file.type.startsWith("video/");
      const url = await (video ? uploadStoryVideo(file) : uploadImage(file, "story"));
      if (request === uploadVersion.current) {
        setMediaUrl(url);
        setMediaType(video ? "video" : "image");
        // The previous draft media is abandoned now; queue its cleanup
        // (the server keeps anything still referenced by content).
        if (replaced && replaced !== url) void deleteAbandonedUpload(replaced);
      } else {
        // The editor closed or a newer upload superseded this one while
        // the bytes were in flight: the object landed in storage but no
        // draft will ever reference it, so queue its deletion instead
        // of orphaning it.
        void deleteAbandonedUpload(url);
      }
    } catch (error) {
      if (request !== uploadVersion.current) return;
      const key = uploadErrorKey(error);
      toast.error(key ? t(key) : tError(error));
    } finally {
      if (request === uploadVersion.current) setUploading(false);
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

  const addElement = (element: StoryElement) => {
    if (atLimit) return;
    dispatch({ type: "add", element });
    if (element.type !== "drawing") {
      focusNewLayer.current = element.id;
      setTool(null);
    }
  };
  const cancelStroke = () => {
    currentStroke.current = null;
    strokePointer.current = null;
    forceStroke((n) => n + 1);
  };
  const toggleTool = (next: NonNullable<typeof tool>) => {
    cancelStroke();
    setTool(current => current === next ? null : next);
  };
  const pickLayer = (id: string) => {
    setTool(null);
    dispatch({ type: "select", id });
  };
  const isAudienceMissing = audience === "custom" && customIds.length === 0;
  const canPublish = Boolean(text.trim() || mediaUrl || elements.length) && !invalid && !isAudienceMissing && !uploading && !create.isPending;
  const toolButton = "min-h-11 rounded-xl font-semibold";

  return (
    <SimpleDialog open={open} title={t("extras.addStory")} onClose={() => { if (!create.isPending) { uploadVersion.current++; onClose(); } }} footer={(
      <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex min-h-11 min-w-11 justify-center cursor-pointer focus-within:ring-2 focus-within:ring-ring items-center gap-2 rounded-full border border-border px-3 text-sm font-medium hover:bg-muted">
            <ImagePlus className="size-4" aria-hidden="true" />
            <span className="max-[450px]:sr-only">{uploading ? t("upload.uploading") : t("extras.storyAddPhoto")}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              className="sr-only"
              disabled={uploading || create.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
                event.target.value = "";
              }}
            />
          </label>
          <label className="inline-flex min-h-11 min-w-11 justify-center cursor-pointer focus-within:ring-2 focus-within:ring-ring items-center gap-2 rounded-full border border-border px-3 text-sm font-medium hover:bg-muted">
            <Video className="size-4" aria-hidden="true" />
            <span className="max-[450px]:sr-only">{t("social.storyAddVideo")}</span>
            <input
              type="file"
              accept="video/mp4,video/webm"
              className="sr-only"
              disabled={uploading || create.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
                event.target.value = "";
              }}
            />
          </label>
          {mediaUrl && (
            <Button type="button" variant="outline" size="sm" className="min-h-11 rounded-full font-semibold" disabled={uploading || create.isPending} onClick={() => { void deleteAbandonedUpload(mediaUrl); setMediaUrl(null); setMediaType("text"); }}>
                {t("common.clear")}
              </Button>
            )}
        <span className="flex-1" />
        <Button
          type="button"
          className="min-h-11 shrink-0 rounded-full px-5 font-semibold"
          disabled={!canPublish}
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
      <div className="space-y-4" inert={create.isPending}>
        <p className="text-sm text-muted-foreground">{t("extras.storyHint")}</p>

        <div
          ref={canvasRef}
          className={`relative mx-auto flex aspect-[4/5] w-[min(100%,20rem,36dvh)] select-none items-center justify-center overflow-hidden rounded-2xl ${drawing ? "touch-none cursor-crosshair" : "touch-pan-y"} ${
            mediaUrl ? "bg-muted" : (STORY_BACKGROUND_CLASSES[background] ?? STORY_BACKGROUND_CLASSES.green)
          }`}
          onPointerDown={(event) => {
            if (!drawing || !event.isPrimary || event.button !== 0 || strokePointer.current !== null) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            strokePointer.current = event.pointerId;
            currentStroke.current = [canvasPoint(event)];
            forceStroke((n) => n + 1);
          }}
          onPointerMove={(event) => {
            if (!drawing || strokePointer.current !== event.pointerId || !currentStroke.current) return;
            const points = currentStroke.current;
            // Keep the entire stroke shape at the API's 600-point ceiling, not just its tail.
            if (points.length >= 600) currentStroke.current = points.filter((_, i) => i % 2 === 0);
            currentStroke.current!.push(canvasPoint(event));
            forceStroke((n) => n + 1);
          }}
          onPointerUp={(event) => {
            if (!drawing || strokePointer.current !== event.pointerId || !currentStroke.current) return;
            const end = canvasPoint(event);
            const points = currentStroke.current;
            if (points.length === 1 && (points[0][0] !== end[0] || points[0][1] !== end[1])) points.push(end);
            if (points.length >= 2) {
              addElement({ id: nextId(), type: "drawing", color: drawColor, width: 4, points });
            }
            cancelStroke();
          }}
          onPointerCancel={(event) => { if (strokePointer.current === event.pointerId) cancelStroke(); }}
          onLostPointerCapture={(event) => { if (strokePointer.current === event.pointerId) cancelStroke(); }}
        >
          {mediaUrl && mediaType === "video" ? (
            <video src={mediaUrl} className="absolute inset-0 h-full w-full object-cover" muted loop autoPlay playsInline />
          ) : mediaUrl ? (
            <img src={mediaUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <p className="p-6 text-center text-2xl font-semibold break-words whitespace-pre-wrap">
              {text || (!elements.length && !currentStroke.current && t("extras.storyTextPlaceholder"))}
            </p>
          )}
          <StoryElements story={previewStory} interactive={false} editor={drawing ? undefined : {
            selectedId: layers.selectedId,
            onSelect: pickLayer,
            onMove: (id, x, y) => dispatch({ type: "move", id, x, y }),
          }} />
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

        <fieldset className="min-w-0 rounded-2xl border border-border p-3">
          <legend className="px-1 text-sm font-semibold">{t("social.storyElements")}</legend>
          <div className="flex flex-wrap gap-1">
            <Button type="button" size="sm" variant="outline" className={toolButton} disabled={atLimit} onClick={() => addElement({ id: nextId(), type: "text", text: t("social.storyTextElement"), x: 50, y: 30, size: 28 })}>
              <Type className="size-4" aria-hidden="true" /> {t("social.storyAddText")}
            </Button>
            <Button type="button" size="sm" variant={tool === "stickers" ? "default" : "outline"} className={toolButton} disabled={atLimit} aria-expanded={tool === "stickers"} onClick={() => toggleTool("stickers")}>
              <Smile className="size-4" aria-hidden="true" /> {t("social.storyStickers")}
            </Button>
            <Button type="button" size="sm" variant={drawing ? "default" : "outline"} className={toolButton} disabled={atLimit} aria-pressed={drawing} onClick={() => toggleTool("draw")}>
              <Pencil className="size-4" aria-hidden="true" /> {t("social.storyDraw")}
            </Button>
            <Button type="button" size="sm" variant={tool === "widgets" ? "default" : "outline"} className={toolButton} disabled={atLimit} aria-expanded={tool === "widgets"} onClick={() => toggleTool("widgets")}>
              {t("common.more")}
            </Button>
            {!mediaUrl && <Button type="button" size="sm" variant={tool === "background" ? "default" : "outline"} className={toolButton} aria-expanded={tool === "background"} onClick={() => toggleTool("background")}>
              {t("extras.storyBackground")}
            </Button>}
            <Button type="button" size="sm" variant="ghost" className={toolButton} disabled={!layers.history.length} aria-label={copy.undoLayer} title={copy.undoLayer} onClick={() => { cancelStroke(); setTool(null); dispatch({ type: "undo" }); }}>
              <Undo2 className="size-4" aria-hidden="true" /> {t("format.undo")}
            </Button>
          </div>
          {atLimit && <p role="status" className="mt-2 text-sm text-muted-foreground">{copy.layerLimit}</p>}
          {tool === "background" && !mediaUrl && <div className="mt-3"><ContentSwatches label={t("extras.storyBackground")} options={STORY_BACKGROUNDS} value={background} swatches={STORY_BACKGROUND_CLASSES} onChange={setBackground} /></div>}
          {tool === "widgets" && !atLimit && <div className="mt-3 flex flex-wrap gap-2">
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
          </div>}
          {tool === "stickers" && !atLimit && <div className="mt-3">
            <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={t("social.storyStickers")}>
              {STICKERS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={t("contentUi.addSticker", { sticker: emoji })}
                  className="min-h-11 min-w-11 cursor-pointer rounded-full text-2xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => addElement({ id: nextId(), type: "sticker", emoji, x: 50, y: 45, size: 44 })}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>}
          {drawing && (
            <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label={t("social.storyDrawColor")}>
              <span className="text-sm font-medium">{t("social.storyDrawColor")}</span>
              {STORY_DRAW_COLORS.map(({ color, label }) => (
                <button
                  key={color}
                  type="button"
                  aria-label={t(label)}
                  title={t(label)}
                  aria-pressed={drawColor === color}
                  onClick={() => setDrawColor(color)}
                  className={`size-11 cursor-pointer rounded-full border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${drawColor === color ? "ring-2 ring-ring ring-offset-2 ring-offset-card" : "border-border"}`}
                  style={{ backgroundColor: color }}
                />
              ))}
              <span className="text-xs text-muted-foreground">{t("social.storyDrawHint")}</span>
            </div>
          )}
          {selected && !drawing && (
            <div ref={inspectorRef} className="mt-3 space-y-3 border-t border-border pt-3">
              <label className={labelCls}>
                {t("social.storyElements")}
                <Select aria-label={t("social.storyElements")} value={selected.id} className={inputCls} onChange={(event) => pickLayer(event.target.value)}>
                  {elements.map((row, i) => <option value={row.id} key={row.id}>
                    {copy.layerNumber(i + 1)} · {row.type === "sticker" ? row.emoji : t(`social.storyElement.${row.type}` as const)}
                  </option>)}
                </Select>
              </label>
              <ElementEditor key={selected.id} element={selected}
                position={elements.indexOf(selected)} total={elements.length}
                onReorder={(step) => { focusInspector.current = true; dispatch({ type: "reorder", id: selected.id, step }); }}
                onFinishEdit={() => dispatch({ type: "finishEdit" })}
                onChange={(patch, field) => dispatch({ type: "edit", id: selected.id, patch, field })}
                onCenter={() => dispatch({ type: "move", id: selected.id, x: 50, y: 50 })}
                onRemove={() => { focusInspector.current = true; dispatch({ type: "remove", id: selected.id }); }} />
              {"x" in selected && <p className="text-xs text-muted-foreground">{copy.moveHint}</p>}
            </div>
          )}
          {invalid && <button type="button" onClick={() => pickLayer(invalid.id)} className="mt-2 min-h-11 text-start text-sm font-medium underline">
            {copy.layerNumber(elements.indexOf(invalid) + 1)}: {copy.finishLayer}
          </button>}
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
                        disabled={customIds.length >= 200 && !customIds.includes(friend.user.id)}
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

        {isAudienceMissing && (
          <p role="status" className="text-sm text-muted-foreground">{t("social.audiencePickAtLeastOne")}</p>
        )}

        <details className="rounded-xl border border-border px-3">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">{t("social.storyCoAuthors")}{coAuthors.length > 0 && ` (${coAuthors.length})`}</summary>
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
            <div className="my-2">
              <UserSearchPicker
                label={t("social.storyAddCoAuthor")}
                placeholder={t("social.searchPeople")}
                excludeIds={coAuthors.map((person) => person.id)}
                onPick={(person) => setCoAuthors((rows) => [...rows, person])}
              />
            </div>
          )}
        </details>

      </div>
    </SimpleDialog>
  );
}

function ElementEditor({
  element,
  onChange,
  onRemove, onCenter, onFinishEdit, onReorder, position, total,
}: {
  element: StoryElement;
  onChange: (patch: Partial<StoryElement>, field?: string) => void;
  onReorder: (step: -1 | 1) => void;
  position: number;
  total: number;
  onCenter: () => void;
  onFinishEdit: () => void;
  onRemove: () => void;
}) {
  const { t, language } = useI18n();
  const copy = storyQolCopy(language);
  return (
    <div onBlur={onFinishEdit}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold">{t(`social.storyElement.${element.type}` as never)}</span>
        <div className="flex flex-wrap justify-end">
          {total > 1 && <>
            <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11" disabled={position === total - 1} aria-label={t("beta5.persMoveUp", { name: copy.layerNumber(position + 1) })} title={t("beta5.persMoveUp", { name: copy.layerNumber(position + 1) })} onClick={() => onReorder(1)}><ArrowUp className="size-4" aria-hidden="true" /></Button>
            <Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11" disabled={position === 0} aria-label={t("beta5.persMoveDown", { name: copy.layerNumber(position + 1) })} title={t("beta5.persMoveDown", { name: copy.layerNumber(position + 1) })} onClick={() => onReorder(-1)}><ArrowDown className="size-4" aria-hidden="true" /></Button>
          </>}
          {"x" in element && <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11" disabled={element.x === 50 && element.y === 50} aria-label={copy.center} title={copy.center} onClick={onCenter}><Focus className="size-4" aria-hidden="true" /></Button>}
        <Button type="button" size="sm" variant="ghost" className="min-h-11 text-muted-foreground hover:text-destructive rounded-full font-semibold" aria-label={t("common.delete")} onClick={onRemove}>
          {element.type === "drawing" ? <Eraser className="size-4" aria-hidden="true" /> : <Trash2 className="size-4" aria-hidden="true" />}
        </Button></div>
      </div>
      {element.type === "text" && (
        <input value={element.text} maxLength={200} onChange={(e) => onChange({ text: e.target.value }, "text")} className={inputCls} aria-label={t("social.storyAddText")} />
      )}
      {(element.type === "text" || element.type === "sticker") && (
        <fieldset className="mt-2 flex flex-wrap gap-1">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">{t("monitoring.colSize")}</legend>
          {(["S", "M", "L"] as const).map((token, i) => {
            const size = element.type === "text" ? [20, 28, 40][i] : [32, 44, 64][i];
            return <Button key={token} type="button" size="sm" className="min-h-11 min-w-11" variant={element.size === size ? "default" : "outline"} aria-pressed={element.size === size} onClick={() => { if (element.size !== size) onChange({ size }); }}>
              {t(`settings.textSize${token}` as const)}
            </Button>;
          })}
        </fieldset>
      )}
      {(element.type === "poll" || element.type === "quiz") && (
        <div className="space-y-2">
          <input value={element.question} maxLength={140} onChange={(e) => onChange({ question: e.target.value }, "question")} className={inputCls} aria-label={t("social.storyPollQuestion")} />
          {element.options.map((option, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                value={option}
                maxLength={60}
                onChange={(e) => onChange({ options: element.options.map((o, i) => (i === index ? e.target.value : o)) }, `option-${index}`)}
                className={inputCls}
                aria-label={t("composer.optionN", { count: index + 1 })}
              />
              {element.options.length > 2 && (
                <Button
                  type="button" size="sm" variant="ghost"
                  className="min-h-11 min-w-11 shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={`${t("common.delete")} ${t("composer.optionN", { count: index + 1 })}`}
                  onClick={() => onChange({
                    options: element.options.filter((_, i) => i !== index),
                    ...(element.type === "quiz"
                      ? { correctIndex: index < element.correctIndex
                          ? element.correctIndex - 1
                          : index === element.correctIndex ? 0 : element.correctIndex }
                      : {}),
                  })}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              )}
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
        <input value={element.prompt} maxLength={140} onChange={(e) => onChange({ prompt: e.target.value }, "prompt")} className={inputCls} aria-label={t("social.storyQuestionPrompt")} />
      )}
      {element.type === "countdown" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <input value={element.label} maxLength={80} onChange={(e) => onChange({ label: e.target.value }, "label")} className={inputCls} aria-label={t("social.storyCountdownLabel")} />
          <input
            type="datetime-local"
            value={toLocalDateInput(element.endsAt)}
            onChange={(e) => {
              const date = new Date(e.target.value);
              onChange({ endsAt: Number.isFinite(date.getTime()) ? date.toISOString() : "" }, "endsAt");
            }}
            className={inputCls}
            aria-label={t("social.storyCountdownEnds")}
          />
        </div>
      )}
    </div>
  );
}
