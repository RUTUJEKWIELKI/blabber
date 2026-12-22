import { Button } from "@blabber/ui/components/button";
import { registerOverlay } from "@blabber/ui/components/overlay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { formatPercent } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import { draggedPoint, nudgedPoint, pointOnCanvas, type LayerPoint } from "./story-position";
import type { SocialStory, StoryElement } from "./types";

const MOVE_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];
const MOVE_SHORTCUTS = [...MOVE_KEYS, ...MOVE_KEYS.map((key) => `Shift+${key}`)].join(" ");

type PositionedElement = Exclude<StoryElement, { type: "drawing" }>;
export type StoryCanvasEditor = {
  selectedId: string | null;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
};

/**
 * Story 2.0 element overlay: text, stickers and drawings are positioned
 * by percentage coordinates; poll/quiz/question/countdown are live
 * widgets backed by social.interactStory. Rendered inside a relative
 * canvas by the story viewer.
 */
export function StoryElements({ story, interactive = true, editor }: { story: SocialStory; interactive?: boolean; editor?: StoryCanvasEditor }) {
  const { t } = useI18n();
  const interactions = useQuery({
    ...trpc.social.storyInteractions.queryOptions({ storyId: story.id }),
    enabled: !editor && interactive && story.elements.some((el) => ["poll", "quiz", "question", "countdown"].includes(el.type)),
  });
  const mine = new Map<string, string>();
  for (const row of interactions.data?.items ?? []) {
    if (!interactions.data?.isOwner) mine.set(`${row.kind}:${row.elementId}`, row.value);
  }
  const aggregates = interactions.data?.aggregates ?? {};

  return (
    <>
      {story.elements.map((element) => {
        if (element.type === "drawing") {
          return (
            <svg
              key={element.id}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <polyline
                points={element.points.map(([x, y]) => `${x},${y}`).join(" ")}
                fill="none"
                stroke={element.color}
                strokeWidth={element.width / 4}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          );
        }
        const style = {
          left: `${element.x}%`,
          top: `${element.y}%`,
          transform: "translate(-50%, -50%)",
        } as const;
        const isWidget = element.type !== "text" && element.type !== "sticker";
        const widthClass = isWidget ? "w-[min(80%,20rem)]" : "max-w-[85%]";
        const contents = element.type === "text" ? (
          <p className="text-center font-semibold break-words" style={{ fontSize: element.size }}>{element.text}</p>
        ) : element.type === "sticker" ? (
          <span aria-hidden="true" style={{ fontSize: element.size }}>{element.emoji}</span>
        ) : (
          <InteractiveElement
            story={story}
            element={element}
            interactive={!editor && interactive}
            myValue={mine.get(`${element.type}:${element.id}`)}
            aggregate={aggregates[`${element.type}:${element.id}`]}
            hint={t("social.storyTapToVote")}
          />
        );
        if (editor) {
          const caption = element.type === "text" ? element.text : element.type === "sticker" ? element.emoji
            : element.type === "countdown" ? element.label : element.type === "question" ? element.prompt : element.question;
          return (
            <EditableLayer
              key={element.id}
              element={element}
              editor={editor}
              label={`${t(`social.storyElement.${element.type}`)}: ${caption}`}
              widthClass={widthClass}
            >
              {contents}
            </EditableLayer>
          );
        }
        // Preserve the original viewer DOM and positioning (especially inline sticker metrics).
        if (element.type === "sticker") return (
          <span key={element.id} aria-hidden="true" className="absolute" style={{ ...style, fontSize: element.size }}>{element.emoji}</span>
        );
        if (element.type === "text") return (
          <p key={element.id} className="absolute max-w-[85%] text-center font-semibold break-words" style={{ ...style, fontSize: element.size }}>{element.text}</p>
        );
        return <div key={element.id} className={`absolute ${widthClass}`} style={style}>{contents}</div>;
      })}
    </>
  );
}

/** Capture starts only on the layer itself; the uncovered canvas can still scroll on touch. */
function EditableLayer({ element, editor, label, widthClass, children }: {
  element: PositionedElement;
  editor: StoryCanvasEditor;
  label: string;
  widthClass: string;
  children: ReactNode;
}) {
  const layerRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; start: LayerPoint; offset: LayerPoint; moved: boolean; unregister: () => void } | null>(null);
  const [preview, setPreview] = useState<LayerPoint | null>(null);
  const selected = editor.selectedId === element.id;

  useEffect(() => () => { drag.current?.unregister(); }, []);

  function geometry() {
    const layer = layerRef.current;
    const canvas = layer?.parentElement;
    if (!layer || !canvas) return undefined;
    return { canvas: canvas.getBoundingClientRect(), size: layer.getBoundingClientRect() };
  }
  function finishCapture(target: HTMLButtonElement, id: number) {
    drag.current?.unregister();
    drag.current = null;
    setPreview(null);
    if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
  }
  function track(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const active = drag.current;
    if (!active || event.pointerId !== active.id) return;
    event.preventDefault();
    event.stopPropagation();
    const point = { x: event.clientX, y: event.clientY };
    if (Math.hypot(point.x - active.start.x, point.y - active.start.y) >= 3) active.moved = true;
    const box = active.moved ? geometry() : undefined;
    const next = box && draggedPoint(point, active.offset, box.canvas, box.size);
    if (!commit) {
      if (next) setPreview(next);
      return;
    }
    finishCapture(event.currentTarget, event.pointerId);
    if (next && (next.x !== element.x || next.y !== element.y)) editor.onMove(element.id, next.x, next.y);
  }
  const pos = preview ?? element;
  return (
    <div
      ref={layerRef}
      className={`absolute grid min-h-11 min-w-11 items-center ${widthClass}`}
      style={{ left: `${pos.x}%`, top: `${pos.y}%`, transform: "translate(-50%, -50%)" }}
    >
      <div inert aria-hidden="true" className="pointer-events-none min-w-0 select-none">{children}</div>
      <button
        type="button"
        aria-label={label}
        aria-pressed={selected}
        aria-keyshortcuts={MOVE_SHORTCUTS}
        className={`absolute inset-0 touch-none cursor-grab select-none rounded-lg active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${selected ? "ring-2 ring-white ring-offset-1 ring-offset-black" : ""}`}
        onClick={() => editor.onSelect(element.id)}
        onPointerDown={(event) => {
          if (drag.current || !event.isPrimary || event.button !== 0) return;
          const box = geometry();
          const point = { x: event.clientX, y: event.clientY };
          const relative = box && pointOnCanvas(point, box.canvas);
          if (!relative) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          const target = event.currentTarget;
          const id = event.pointerId;
          // The modal owns Escape during document capture. Put an active gesture
          // above it until release, so cancelling a drag cannot dismiss the editor.
          const { unregister } = registerOverlay({
            element: () => target, anchor: () => null, closeOnOutside: false, closeOnEscape: true,
            onClose: () => finishCapture(target, id),
          });
          drag.current = { id, start: point, offset: { x: relative.x - element.x, y: relative.y - element.y }, moved: false, unregister };
          editor.onSelect(element.id);
        }}
        onPointerMove={(event) => track(event, false)}
        onPointerUp={(event) => track(event, true)}
        onPointerCancel={(event) => {
          if (event.pointerId === drag.current?.id) finishCapture(event.currentTarget, event.pointerId);
        }}
        onLostPointerCapture={(event) => {
          if (event.pointerId === drag.current?.id) finishCapture(event.currentTarget, event.pointerId);
        }}
        onKeyDown={(event) => {
          if (drag.current || event.altKey || event.ctrlKey || event.metaKey) return;
          const box = geometry();
          const next = box && nudgedPoint(element, event.key, event.shiftKey, box.canvas, box.size);
          if (!next) return;
          event.preventDefault();
          event.stopPropagation();
          // One key press is one undo step; a held arrow must not flood
          // the history with repeat snapshots.
          if (event.repeat) return;
          editor.onSelect(element.id);
          if (next.x !== element.x || next.y !== element.y) editor.onMove(element.id, next.x, next.y);
        }}
      />
    </div>
  );
}

function InteractiveElement({
  story,
  element,
  interactive,
  myValue,
  aggregate,
  hint,
}: {
  story: SocialStory;
  element: Extract<StoryElement, { type: "poll" | "quiz" | "question" | "countdown" }>;
  interactive: boolean;
  myValue?: string;
  aggregate?: { counts: Record<string, number>; total: number };
  hint: string;
}) {
  const { t, tError, language } = useI18n();
  const queryClient = useQueryClient();
  const [answer, setAnswer] = useState("");
  const [localValue, setLocalValue] = useState<string | undefined>(undefined);
  const [localCounts, setLocalCounts] = useState<Record<string, number> | null>(null);
  const [correct, setCorrect] = useState<boolean | null>(null);
  const value = localValue ?? myValue;
  const counts = localCounts ?? aggregate?.counts ?? {};
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

  const interact = useMutation(
    trpc.social.interactStory.mutationOptions({
      onSuccess: async (result) => {
        setLocalValue(result.value);
        setLocalCounts(result.counts);
        setCorrect(result.correct);
        if (element.type === "question") toast.success(t("social.storyAnswerSent"));
        if (element.type === "countdown") toast.success(t("social.storyCountdownRemindSet"));
        await queryClient.invalidateQueries({ queryKey: trpc.social.storyInteractions.queryKey({ storyId: story.id }) });
      },
      onError: (error) => toast.error(tError(error)),
    }),
  );

  if (element.type === "countdown") {
    return (
      <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-3 text-center text-card-foreground">
        <p className="text-sm font-semibold">{element.label}</p>
        <CountdownText endsAt={element.endsAt} />
        {interactive && !story.mine && (
          <Button
            type="button"
            size="sm"
            variant={value ? "default" : "outline"}
            className="mt-2 min-h-11 rounded-full font-semibold"
            disabled={interact.isPending}
            onClick={() => interact.mutate({ storyId: story.id, elementId: element.id, kind: "countdown", value: "remind" })}
          >
            {value ? t("social.storyCountdownReminding") : t("social.storyCountdownRemind")}
          </Button>
        )}
      </div>
    );
  }

  if (element.type === "question") {
    return (
      <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-3 text-card-foreground">
        <p className="text-sm font-semibold">{element.prompt}</p>
        {value ? (
          <p className="mt-2 text-sm text-muted-foreground">{t("social.storyYourAnswer", { answer: value })}</p>
        ) : interactive && !story.mine ? (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (answer.trim()) {
                interact.mutate({ storyId: story.id, elementId: element.id, kind: "question", value: answer.trim() });
              }
            }}
          >
            <label className="sr-only" htmlFor={`story-q-${element.id}`}>
              {element.prompt}
            </label>
            <input
              id={`story-q-${element.id}`}
              value={answer}
              maxLength={500}
              onChange={(event) => setAnswer(event.target.value)}
              placeholder={t("social.storyAnswerPlaceholder")}
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-base"
            />
            <Button type="submit" size="sm" className="min-h-11 rounded-full font-semibold" disabled={!answer.trim() || interact.isPending}>
              {t("social.storySendAnswer")}
            </Button>
          </form>
        ) : null}
      </div>
    );
  }

  // poll | quiz
  const showResults = value !== undefined || story.mine;
  return (
    <div className="rounded-2xl border border-border bg-card shadow-(--shadow-card) p-3 text-card-foreground">
      <p className="text-sm font-semibold">{element.question}</p>
      {!showResults && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-2 space-y-2">
        {element.options.map((option, index) => {
          const votes = counts[String(index)] ?? 0;
          const percent = total ? Math.round((votes / total) * 100) : 0;
          const isMine = value === String(index);
          const isCorrect = element.type === "quiz" && index === element.correctIndex;
          return (
            <button
              key={index}
              type="button"
              disabled={!interactive || story.mine || interact.isPending}
              aria-pressed={isMine}
              onClick={() =>
                interact.mutate({ storyId: story.id, elementId: element.id, kind: element.type, value: String(index) })
              }
              className={`relative min-h-11 w-full cursor-pointer overflow-hidden rounded-xl border px-3 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default ${
                isMine ? "border-primary" : "border-border"
              } ${showResults && element.type === "quiz" && isCorrect ? "bg-primary/10" : ""}`}
            >
              {showResults && (
                <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-accent" style={{ width: `${percent}%` }} />
              )}
              <span className="relative flex items-center justify-between gap-2">
                <span className="min-w-0 wrap-anywhere">
                  {option}
                  {showResults && element.type === "quiz" && isCorrect ? ` ✓` : ""}
                </span>
                {showResults && <span className="tabular-nums text-muted-foreground">{formatPercent(percent / 100, language)}</span>}
              </span>
            </button>
          );
        })}
      </div>
      {element.type === "quiz" && correct !== null && (
        <p className="mt-2 text-sm font-medium" role="status">
          {correct ? t("social.storyQuizCorrect") : t("social.storyQuizWrong")}
        </p>
      )}
      {showResults && total > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">{t("social.storyVotes", { count: total })}</p>
      )}
    </div>
  );
}

function CountdownText({ endsAt }: { endsAt: string }) {
  const { t, formatNumber } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const diff = new Date(endsAt).getTime() - now;
  if (diff <= 0) return <p className="mt-1 text-sm text-muted-foreground">{t("social.storyCountdownDone")}</p>;
  const days = Math.floor(diff / 86_400_000);
  const hours = Math.floor((diff % 86_400_000) / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  return (
    <p className="mt-1 text-[17px] leading-6 font-semibold tabular-nums">
      {days > 0
        ? t("social.storyCountdownDays", { days: formatNumber(days), hours: formatNumber(hours) })
        : t("social.storyCountdownHours", { hours: formatNumber(hours), minutes: formatNumber(minutes) })}
    </p>
  );
}
