// Deterministic game seeds are for reproducibility, not security.
export function dailyGameSeed(game: string, day: string) {
  let state = 0x811c9dc5;
  for (const char of game + ":" + day) {
    state = Math.imul(state ^ char.charCodeAt(0), 0x01000193);
  }
  return state >>> 0;
}

function step(state: number) {
  return (Math.imul(state, 1664525) + 1013904223) >>> 0;
}

export function utcGameDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export const ECHO_SYMBOLS = ["circle", "triangle", "square", "diamond"] as const;
export type EchoSymbol = (typeof ECHO_SYMBOLS)[number];
export const ECHO_ROUNDS = 7;

export function dailyEcho(day: string): readonly EchoSymbol[] {
  let seed = dailyGameSeed("echo", day);
  return Array.from({ length: ECHO_ROUNDS + 2 }, () => {
    seed = step(seed);
    return ECHO_SYMBOLS[seed >>> 30]!;
  });
}

export type EchoState = Readonly<{
  phase: "study" | "play" | "missed" | "won";
  round: number;
  progress: number;
  best: number;
  attempt: number;
  expected?: EchoSymbol;
}>;

export function echoStart(previous?: EchoState): EchoState {
  return { phase: "study", round: 1, progress: 0, best: previous?.best ?? 0, attempt: (previous?.attempt ?? 0) + 1 };
}

export function echoReady(state: EchoState): EchoState {
  return state.phase === "study" ? { ...state, phase: "play" } : state;
}

export function echoSelect(sequence: readonly EchoSymbol[], state: EchoState, symbol: EchoSymbol): EchoState {
  if (state.phase !== "play") return state;
  if (symbol !== sequence[state.progress]) {
    return { ...state, phase: "missed", expected: sequence[state.progress] };
  }
  const progress = state.progress + 1;
  if (progress < state.round + 2) return { ...state, progress };
  const best = Math.max(state.best, state.round);
  return state.round === ECHO_ROUNDS
    ? { ...state, phase: "won", progress, best }
    : { ...state, phase: "study", round: state.round + 1, progress: 0, best };
}

export const MERGE_SIZE = 4;
export const MERGE_TARGET = 512;
export const MERGE_DIRECTIONS = ["left", "up", "down", "right"] as const;
export type MergeDirection = (typeof MERGE_DIRECTIONS)[number];
type MergeBoard = readonly number[];
export type MergeState = Readonly<{
  tiles: MergeBoard;
  seed: number;
  score: number;
  best: number;
  moves: number;
  attempt: number;
}>;

function addTile(tiles: MergeBoard, seed: number) {
  const open = tiles.flatMap((tile, index) => tile === 0 ? [index] : []);
  if (open.length === 0) return { tiles, seed };
  const placed = tiles.slice();
  const location = step(seed);
  const value = step(location);
  placed[open[Math.floor((location / 0x100000000) * open.length)]!] = value < 0x1999999a ? 4 : 2;
  return { tiles: placed, seed: value };
}

export function mergeStart(day: string, previous?: MergeState): MergeState {
  const first = addTile(Array<number>(MERGE_SIZE ** 2).fill(0), dailyGameSeed("merge", day));
  const second = addTile(first.tiles, first.seed);
  return { ...second, score: 0, best: previous?.best ?? 0, moves: 0, attempt: (previous?.attempt ?? 0) + 1 };
}

function tileAt(line: number, position: number, direction: MergeDirection) {
  switch (direction) {
    case "left": return line * MERGE_SIZE + position;
    case "right": return line * MERGE_SIZE + (MERGE_SIZE - 1 - position);
    case "up": return position * MERGE_SIZE + line;
    case "down": return (MERGE_SIZE - 1 - position) * MERGE_SIZE + line;
  }
}

export function slideMergeBoard(tiles: MergeBoard, direction: MergeDirection) {
  const next = Array<number>(MERGE_SIZE ** 2).fill(0);
  let gained = 0;
  for (let line = 0; line < MERGE_SIZE; line++) {
    const active = Array.from({ length: MERGE_SIZE }, (_, pos) => tiles[tileAt(line, pos, direction)]!)
      .filter(Boolean);
    let dest = 0;
    for (let pos = 0; pos < active.length; pos++) {
      let tile = active[pos]!;
      if (tile === active[pos + 1]) {
        tile *= 2;
        gained += tile;
        pos++;
      }
      next[tileAt(line, dest++, direction)] = tile;
    }
  }
  return { tiles: next, gained, changed: next.some((tile, i) => tile !== tiles[i]) };
}

export function mergeCanMove(tiles: MergeBoard) {
  return MERGE_DIRECTIONS.some(direction => slideMergeBoard(tiles, direction).changed);
}

export function mergeMove(state: MergeState, direction: MergeDirection): MergeState {
  const moved = slideMergeBoard(state.tiles, direction);
  if (!moved.changed) return state;
  const score = state.score + moved.gained;
  return {
    ...state,
    ...addTile(moved.tiles, state.seed),
    score,
    best: Math.max(state.best, score),
    moves: state.moves + 1,
  };
}
