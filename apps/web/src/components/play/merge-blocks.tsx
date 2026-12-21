import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import { useI18n } from "@/lib/i18n";
import { playDate, playGameCopy } from "@/lib/i18n/play-games";
import { mergeCanMove, MERGE_DIRECTIONS, mergeMove, MERGE_SIZE, mergeStart, MERGE_TARGET, utcGameDay, type MergeDirection } from "@/lib/play-games";

const arrows = { left: ArrowLeft, up: ArrowUp, down: ArrowDown, right: ArrowRight };
const directionKey: Readonly<Record<string, MergeDirection>> = {
  ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down", ArrowRight: "right",
};
const shortcutKeys = Object.keys(directionKey).join(" ");
const tone: Readonly<Record<number, string>> = {
  0: "border-transparent bg-indigo-100/60 dark:bg-indigo-950/60",
  2: "border-indigo-200 bg-indigo-50 text-indigo-950 dark:border-indigo-800 dark:bg-indigo-900 dark:text-indigo-100",
  4: "border-violet-200 bg-violet-100 text-violet-950 dark:border-violet-700 dark:bg-violet-900 dark:text-violet-100",
  8: "border-sky-300 bg-sky-200 text-sky-950 dark:border-sky-700 dark:bg-sky-900 dark:text-sky-100",
  16: "border-teal-300 bg-teal-200 text-teal-950 dark:border-teal-700 dark:bg-teal-900 dark:text-teal-100",
  32: "border-amber-400 bg-amber-200 text-amber-950 dark:border-amber-600 dark:bg-amber-900 dark:text-amber-100",
  64: "border-orange-400 bg-orange-300 text-orange-950 dark:border-orange-600 dark:bg-orange-900 dark:text-orange-100",
  128: "border-pink-500 bg-pink-300 text-pink-950 dark:border-pink-600 dark:bg-pink-900 dark:text-pink-100",
  256: "border-indigo-500 bg-indigo-700 text-white dark:border-indigo-400 dark:bg-indigo-700",
};
const milestoneTone = "border-emerald-500 bg-emerald-800 text-white dark:border-emerald-400";
const focusStyle = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function MergeBlocks() {
  const { language } = useI18n();
  const copy = playGameCopy(language);
  const [title, intro, instructions, board, empty, over, reached, ...directionLabels] = copy.merge;
  const [day] = useState(utcGameDay);
  const [game, setGame] = useState(() => mergeStart(day));
  const titleId = useId();
  const helpId = useId();
  const number = new Intl.NumberFormat(language);
  const finished = !mergeCanMove(game.tiles);
  const targetReached = game.tiles.some(tile => tile >= MERGE_TARGET);
  const controls = [[copy.score, game.score], [copy.best, game.best], [copy.moves, game.moves], [copy.attempt, game.attempt]] as const;
  const slide = (direction: MergeDirection) => setGame(state => mergeMove(state, direction));

  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!Object.hasOwn(directionKey, event.key)) return;
    const direction = directionKey[event.key]!;
    event.preventDefault();
    if (!finished && !event.repeat) slide(direction);
  }

  return (
    <section aria-labelledby={titleId} className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm">
      <header className="border-t-4 border-indigo-500 bg-indigo-50/60 px-4 py-4 sm:px-5 dark:bg-indigo-950/25">
        <p className="text-xs font-semibold tracking-wide text-indigo-800 dark:text-indigo-300">{copy.daily} · <time dateTime={day}>{playDate(day, language)}</time></p>
        <h2 id={titleId} className="mt-1 text-xl font-bold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{intro}</p>
      </header>
      <div className="space-y-4 p-4 sm:p-5">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {controls.map(([label, value]) => (
            <div key={label} className="min-w-0 rounded-lg border border-border px-3 py-2">
              <dt className="wrap-anywhere text-muted-foreground">{label}</dt>
              <dd className="font-bold tabular-nums">{number.format(value)}</dd>
            </div>
          ))}
        </dl>

        <p id={helpId} className="sr-only">{instructions}</p>
        <div role="table" aria-label={board} aria-describedby={helpId} aria-keyshortcuts={shortcutKeys}
          tabIndex={0} onKeyDown={keyboard}
          className={"mx-auto grid w-full max-w-80 gap-1.5 rounded-xl border border-indigo-200/80 bg-indigo-50 p-2 dark:border-indigo-900 dark:bg-indigo-950/35 " + focusStyle}>
          {Array.from({ length: MERGE_SIZE }, (_, row) => (
            <div key={row} role="row" className="grid grid-cols-4 gap-1.5">
              {game.tiles.slice(row * MERGE_SIZE, (row + 1) * MERGE_SIZE).map((tile, col) => (
                <div key={col} role="cell" aria-label={tile === 0 ? empty : undefined}
                  className={"grid aspect-square min-w-0 place-items-center rounded-lg border text-base font-black tabular-nums sm:text-xl " + (tone[tile] ?? milestoneTone)}>
                  {tile > 0 ? number.format(tile) : <span className="sr-only">{empty}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="mx-auto grid w-full max-w-80 grid-cols-4 gap-1.5">
          {MERGE_DIRECTIONS.map((direction, index) => {
            const Arrow = arrows[direction];
            return (
              <button key={direction} type="button" disabled={finished} aria-label={directionLabels[index]}
                onClick={() => slide(direction)}
                className={"inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-background hover:bg-accent disabled:opacity-50 " + focusStyle}>
                <Arrow size={19} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <p role="status" className={finished || targetReached ? "text-center text-sm font-semibold" : "sr-only"}>
          {finished ? over : targetReached ? reached : game.moves > 0 ? copy.score + ": " + number.format(game.score) + " · " + copy.moves + ": " + number.format(game.moves) : ""}
        </p>

        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 border-t border-border pt-3">
          <button type="button" onClick={() => setGame(state => mergeStart(day, state))}
            className={"min-h-11 shrink-0 rounded-lg border border-border bg-background px-3 text-sm font-semibold hover:bg-muted " + focusStyle}>{copy.restart}</button>
          <details className="min-w-32 flex-1 text-sm">
            <summary className={"flex min-h-11 cursor-pointer items-center rounded-lg px-2 font-semibold " + focusStyle}>{copy.how}</summary>
            <p className="mt-1 px-2 pb-1 text-muted-foreground">{instructions}</p>
          </details>
        </div>
      </div>
    </section>
  );
}
