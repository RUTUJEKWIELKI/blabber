import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { useI18n } from "@/lib/i18n";
import { playDate, playGameCopy } from "@/lib/i18n/play-games";
import { dailyEcho, echoReady, ECHO_ROUNDS, echoSelect, echoStart, ECHO_SYMBOLS, utcGameDay, type EchoSymbol } from "@/lib/play-games";

const tiles: Record<EchoSymbol, { mark: string; tone: string }> = {
  circle: { mark: "●", tone: "border-emerald-500/40 bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-200" },
  triangle: { mark: "▲", tone: "border-amber-500/40 bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200" },
  square: { mark: "■", tone: "border-sky-500/40 bg-sky-100 text-sky-950 dark:bg-sky-950 dark:text-sky-200" },
  diamond: { mark: "◆", tone: "border-fuchsia-500/40 bg-fuchsia-100 text-fuchsia-950 dark:bg-fuchsia-950 dark:text-fuchsia-200" },
};
const focusStyle = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function PatternEcho() {
  const { language } = useI18n();
  const copy = playGameCopy(language);
  const [title, intro, instructions, study, ready, repeat, wrong, won, round, progress, ...shapeNames] = copy.echo;
  const [day] = useState(utcGameDay);
  const [game, setGame] = useState(() => echoStart());
  const sequence = useMemo(() => dailyEcho(day), [day]);
  const titleId = useId();
  const readyButton = useRef<HTMLButtonElement>(null);
  const firstShape = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const lastPhase = useRef(game.phase);
  const number = new Intl.NumberFormat(language);

  useEffect(() => {
    if (lastPhase.current === game.phase) return;
    lastPhase.current = game.phase;
    if (game.phase === "study") readyButton.current?.focus();
    else if (game.phase === "play") firstShape.current?.focus();
    else retryButton.current?.focus();
  }, [game.phase]);

  const label = (shape: EchoSymbol) => shapeNames[ECHO_SYMBOLS.indexOf(shape)]!;
  const fill = (template: string, n: number, total: number) => template
    .replace("{n}", number.format(n))
    .replace("{total}", number.format(total));
  const choose = (shape: EchoSymbol) => setGame(state => echoSelect(sequence, state, shape));
  function keyboard(event: KeyboardEvent<HTMLElement>) {
    if (game.phase !== "play" || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (!/^[1-4]$/.test(event.key)) return;
    event.preventDefault();
    choose(ECHO_SYMBOLS[Number(event.key) - 1]!);
  }

  return (
    <section aria-labelledby={titleId} onKeyDown={keyboard} className="min-w-0 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-sm">
      <header className="border-t-4 border-emerald-500 bg-emerald-50/60 px-4 py-4 sm:px-5 dark:bg-emerald-950/25">
        <p className="text-xs font-semibold tracking-wide text-emerald-800 dark:text-emerald-300">{copy.daily} · <time dateTime={day}>{playDate(day, language)}</time></p>
        <h2 id={titleId} className="mt-1 text-xl font-bold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{intro}</p>
      </header>
      <div className="space-y-4 p-4 sm:p-5">
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg border border-border px-3 py-2"><dt className="text-muted-foreground">{copy.attempt}</dt><dd className="font-bold tabular-nums">{number.format(game.attempt)}</dd></div>
          <div className="rounded-lg border border-border px-3 py-2"><dt className="text-muted-foreground">{copy.best}</dt><dd className="font-bold tabular-nums">{number.format(game.best)}/{number.format(ECHO_ROUNDS)}</dd></div>
          <div className="col-span-2 grid place-content-center rounded-lg border border-border px-3 py-2 text-center font-bold tabular-nums sm:col-span-1">
            <dt className="sr-only">{title}</dt><dd>{fill(round, game.round, ECHO_ROUNDS)}</dd>
          </div>
        </dl>

        <div className="min-h-36 rounded-xl border border-border bg-muted/35 p-3 sm:p-4">
          <p role="status" className="mb-3 text-sm font-semibold">
            {game.phase === "study" ? study
              : game.phase === "play" ? fill(progress, game.progress, game.round + 2)
              : game.phase === "missed" && game.expected ? wrong.replace("{shape}", label(game.expected))
              : won}
          </p>
          {game.phase === "study" && (
            <>
              <ol className="flex flex-wrap gap-2">
                {sequence.slice(0, game.round + 2).map((shape, position) => (
                  <li key={position} className={"inline-flex size-9 items-center justify-center rounded-lg border text-xl " + tiles[shape].tone}>
                    <span aria-hidden="true">{tiles[shape].mark}</span><span className="sr-only">{label(shape)}</span>
                  </li>
                ))}
              </ol>
              <button ref={readyButton} type="button" className={"mt-3 min-h-11 rounded-lg bg-emerald-800 px-3 text-sm font-semibold text-white hover:bg-emerald-900 " + focusStyle} onClick={() => setGame(echoReady)}>
                {ready}
              </button>
            </>
          )}
          {game.phase === "play" && (
            <div role="group" aria-label={repeat} className="grid grid-cols-4 gap-1.5 sm:gap-2">
              {ECHO_SYMBOLS.map((shape, index) => (
                <button key={shape} ref={index === 0 ? firstShape : undefined} type="button"
                  aria-label={number.format(index + 1) + " · " + label(shape)} aria-keyshortcuts={String(index + 1)}
                  className={"min-h-14 rounded-lg border px-1 text-2xl motion-safe:transition motion-safe:active:scale-95 " + tiles[shape].tone + " " + focusStyle}
                  onClick={() => choose(shape)}>
                  <span aria-hidden="true">{tiles[shape].mark}</span><span aria-hidden="true" className="block text-xs font-semibold tabular-nums">{index + 1}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-start gap-x-4 gap-y-2 border-t border-border pt-3">
          <button ref={retryButton} type="button" onClick={() => setGame(echoStart)}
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
