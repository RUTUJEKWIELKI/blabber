import { Button } from "@blabber/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { formatPercent } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { trpc } from "@/utils/trpc";

import type { SocialStory, StoryElement } from "./types";

/**
 * Story 2.0 element overlay: text, stickers and drawings are positioned
 * by percentage coordinates; poll/quiz/question/countdown are live
 * widgets backed by social.interactStory. Rendered inside a relative
 * canvas by the story viewer.
 */
export function StoryElements({ story, interactive = true }: { story: SocialStory; interactive?: boolean }) {
  const { t } = useI18n();
  const interactions = useQuery({
    ...trpc.social.storyInteractions.queryOptions({ storyId: story.id }),
    enabled: interactive && story.elements.some((el) => ["poll", "quiz", "question", "countdown"].includes(el.type)),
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
        if (element.type === "text") {
          return (
            <p
              key={element.id}
              className="absolute max-w-[85%] text-center font-semibold break-words"
              style={{ ...style, fontSize: element.size }}
            >
              {element.text}
            </p>
          );
        }
        if (element.type === "sticker") {
          return (
            <span key={element.id} aria-hidden="true" className="absolute" style={{ ...style, fontSize: element.size }}>
              {element.emoji}
            </span>
          );
        }
        return (
          <div key={element.id} className="absolute w-[min(80%,20rem)]" style={style}>
            <InteractiveElement
              story={story}
              element={element}
              interactive={interactive}
              myValue={mine.get(`${element.type}:${element.id}`)}
              aggregate={aggregates[`${element.type}:${element.id}`]}
              hint={t("social.storyTapToVote")}
            />
          </div>
        );
      })}
    </>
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
