import { Link } from "@tanstack/react-router";
import { ArrowRight, AudioLines, Blocks, Lightbulb } from "lucide-react";

import { useI18n } from "@/lib/i18n";
import { PLAY_GAME_NAMES } from "@/lib/i18n/play-hub";
import { playChallengeCopy } from "@/lib/i18n/play-challenge";
import type { PlayGame } from "@/lib/play-hub";

const marks = {
  "pattern-echo": AudioLines,
  "merge-blocks": Blocks,
  "light-grid": Lightbulb,
} satisfies Record<PlayGame, typeof Lightbulb>;

export function PostGameChallenge({ game }: { game: PlayGame }) {
  const { language } = useI18n();
  const [label, play] = playChallengeCopy[language];
  const Mark = marks[game];
  const name = PLAY_GAME_NAMES[game];
  return (
    <Link
      to="/play"
      search={{ game }}
      preload={false}
      aria-label={`${play}: ${name}`}
      onClick={event => event.stopPropagation()}
      className="mt-2.5 flex min-h-11 w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-background px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border bg-primary/10 text-primary-text">
        <Mark aria-hidden="true" className="size-5" strokeWidth={1.75} />
      </span>
      <span className="min-w-[7rem] flex-1">
        <span className="block text-xs leading-4 text-muted-foreground">{label}</span>
        <span className="block break-words text-sm font-semibold text-foreground">{name}</span>
      </span>
      <span className="ms-auto inline-flex items-center gap-1.5 text-sm font-semibold text-primary-text">
        {play}
        <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
      </span>
    </Link>
  );
}
