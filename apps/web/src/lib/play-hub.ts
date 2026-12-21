export const PLAY_GAMES = ["pattern-echo", "merge-blocks", "light-grid"] as const;
export type PlayGame = (typeof PLAY_GAMES)[number];

export function isPlayGame(value: unknown): value is PlayGame {
  return typeof value === "string" && PLAY_GAMES.some((game) => game === value);
}

/** The return destination accepts only the native card identifier, never external URLs. */
export function playReturnPath(search: string): string {
  const values = new URLSearchParams(search).getAll("game");
  return values.length === 1 && isPlayGame(values[0]) ? `/play?game=${values[0]}` : "/play";
}

export function playFavoritesKey(viewer: string): string {
  return `incommon:play-favorites:v1:${viewer}`;
}

export function readPlayFavorites(value: string | null): PlayGame[] {
  try {
    const parsed: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter(isPlayGame))] : [];
  } catch {
    return [];
  }
}
