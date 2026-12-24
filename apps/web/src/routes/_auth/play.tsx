import { DeskLead } from "@/components/community-desk/desk";
import { Button } from "@blabber/ui/components/button";
import { Input } from "@blabber/ui/components/input";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowDownRight, ArrowLeft, Bookmark, Gamepad2, Grid2X2, Link2, Sparkles } from "lucide-react";
import { useId, useRef, useState } from "react";

import { CommunityGames } from "@/components/play/community-games";
import { MergeBlocks } from "@/components/play/merge-blocks";
import { PatternEcho } from "@/components/play/pattern-echo";
import SocialAppShell from "@/components/social-app-shell";
import { LightGrid } from "@/components/unique/light-grid";
import { translate, useI18n } from "@/lib/i18n";
import { communityGamesCopy } from "@/lib/i18n/community-games";
import { gamesCopy, PLAY_GAME_NAMES } from "@/lib/i18n/play-hub";
import { PLAY_GAMES, isPlayGame, playFavoritesKey, readPlayFavorites, type PlayGame } from "@/lib/play-hub";
import { getLanguage } from "@/lib/preferences";

const GAMES = {
  "pattern-echo": { name: PLAY_GAME_NAMES["pattern-echo"], icon: Sparkles },
  "merge-blocks": { name: PLAY_GAME_NAMES["merge-blocks"], icon: Grid2X2 },
  "light-grid": { name: PLAY_GAME_NAMES["light-grid"], icon: Gamepad2 },
} as const;

export const Route = createFileRoute("/_auth/play")({
  validateSearch: (search: Record<string, unknown>): { game?: PlayGame } => isPlayGame(search.game) ? { game: search.game } : {},
  component: PlayPage,
  head: () => ({ meta: [{ title: `${translate(getLanguage(), "nav.play")} · incommon` }] }),
});

function PlayPage() {
  const { session } = Route.useRouteContext();
  const { game } = Route.useSearch();
  return <SocialAppShell><PlayContent key={session.data!.user.id} ownerId={session.data!.user.id} game={game} /></SocialAppShell>;
}

function PlayContent({ ownerId, game }: { ownerId: string; game?: PlayGame }) {
  const { t, language } = useI18n();
  const copy = gamesCopy(language);
  const storageKey = playFavoritesKey(ownerId);
  const [favorites, setFavorites] = useState<PlayGame[]>(() => {
    try { return readPlayFavorites(localStorage.getItem(storageKey)); } catch { return []; }
  });
  const [onlySaved, setOnlySaved] = useState(false);
  const cards = onlySaved ? PLAY_GAMES.filter((candidate) => favorites.includes(candidate)) : PLAY_GAMES;

  function toggleFavorite(candidate: PlayGame) {
    const next = favorites.includes(candidate) ? favorites.filter((entry) => entry !== candidate) : [...favorites, candidate];
    setFavorites(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* The current session still works. */ }
  }

  return (
    <section className="cd-page grid gap-5">
      {game ? (
        <GameDetail key={game} game={game} />
      ) : (
        <>
          <DeskLead area="play" title={t("nav.play")} description={copy.description}>
            <a href="#community-games" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-text hover:underline" onClick={() => setOnlySaved(false)}>{communityGamesCopy(language).title}<ArrowDownRight aria-hidden="true" className="size-4" /></a>
          </DeskLead>
          <div className="cd-filters" role="group" aria-label={copy.kicker}>
            <Button type="button" variant={onlySaved ? "outline" : "default"} aria-pressed={!onlySaved} className="min-h-11" onClick={() => setOnlySaved(false)}>{copy.all}</Button>
            <Button type="button" variant={onlySaved ? "default" : "outline"} aria-pressed={onlySaved} className="min-h-11" onClick={() => setOnlySaved(true)}>{copy.saved}</Button>
          </div>
          <ul className="cd-games">
            {cards.map((candidate) => {
              const { icon: Icon, name } = GAMES[candidate];
              const saved = favorites.includes(candidate);
              return (
                <li key={candidate} className="cd-game">
                  <div className="cd-game-art" data-game={candidate}>
                    <span className="cd-art-shapes" aria-hidden="true"><Icon strokeWidth={1.6} /><i/><i/></span>
                    <Button type="button" variant="ghost" className="min-h-11 min-w-11" aria-pressed={saved}
                      aria-label={`${saved ? copy.unsave : copy.save}: ${name}`} onClick={() => toggleFavorite(candidate)}>
                      <Bookmark aria-hidden="true" className={`size-5 ${saved ? "fill-current" : ""}`} />
                    </Button>
                  </div>
                  <div><p className="text-xs font-medium text-muted-foreground">{candidate === "light-grid" ? copy.classic : copy.daily}</p>
                    <h2 className="mt-1 text-xl font-semibold">{name}</h2>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{copy.descriptions[candidate]}</p></div>
                  <Link to="/play" search={{ game: candidate }} aria-label={`${copy.open}: ${name}`}
                    className="cd-game-action inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
                    {copy.open}<ArrowDownRight aria-hidden="true" className="size-4" />
                  </Link>
                </li>
              );
            })}
          </ul>
          {!cards.length && <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">{copy.noSaved}</p>}
          {!onlySaved && <CommunityGames ownerId={ownerId} />}
          <Link to="/apps" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary-text hover:underline">{copy.developer}</Link>
        </>
      )}
    </section>
  );
}

function GameDetail({ game }: { game: PlayGame }) {
  const { language } = useI18n();
  const copy = gamesCopy(language);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "manual">("idle");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const url = new URL(`/play?game=${game}`, window.location.origin).href;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("manual");
      requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select(); });
    }
  }

  return (
    <>
      <Link to="/play" search={{}} className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-ring">
        <ArrowLeft aria-hidden="true" className="size-4" />{copy.back}
      </Link>
      <DeskLead area="play" title={GAMES[game].name} description={copy.descriptions[game]} />
      {game === "pattern-echo" ? <PatternEcho /> : game === "merge-blocks" ? <MergeBlocks /> : <LightGrid />}
      <section className="grid min-w-0 gap-2 rounded-2xl border border-border bg-card p-4">
        <p className="text-sm text-muted-foreground">{copy.local}</p>
        <Button type="button" variant="outline" className="min-h-11 justify-self-start" onClick={() => void copyLink()}><Link2 aria-hidden="true" className="size-4" />{copy.share}</Button>
        {copyState !== "idle" && <p role="status" className="text-sm text-muted-foreground">{copyState === "copied" ? copy.copied : copy.manual}</p>}
        {copyState === "manual" && <Input id={inputId} ref={inputRef} readOnly aria-label={copy.share} value={url} />}
      </section>
    </>
  );
}
