import { describe, expect, it } from "vitest";

import {
  dailyEcho, dailyGameSeed, echoReady, ECHO_ROUNDS, echoSelect, echoStart, ECHO_SYMBOLS,
  mergeCanMove, mergeMove, mergeStart, slideMergeBoard, utcGameDay,
} from "./play-games";

const DAY = "2026-12-21";

describe("daily game data", () => {
  it("uses a UTC day and stable, independent deterministic seeds", () => {
    expect(utcGameDay(new Date("2026-12-22T00:50:00+02:00"))).toBe(DAY);
    expect(dailyGameSeed("echo", DAY)).toBe(dailyGameSeed("echo", DAY));
    expect(dailyGameSeed("echo", DAY)).not.toBe(dailyGameSeed("merge", DAY));
    expect(dailyGameSeed("echo", DAY)).not.toBe(dailyGameSeed("echo", "2026-12-22"));
    expect(dailyEcho(DAY)).toEqual(dailyEcho(DAY));
    expect(dailyEcho(DAY)).toHaveLength(ECHO_ROUNDS + 2);
    expect(dailyEcho(DAY).every(shape => ECHO_SYMBOLS.includes(shape))).toBe(true);
  });
});

describe("Pattern Echo", () => {
  it("adds a shape after each completed pattern and awards the last round once", () => {
    const sequence = dailyEcho(DAY);
    let player = echoStart();
    expect(echoSelect(sequence, player, sequence[0]!)).toBe(player);
    for (let round = 1; round <= ECHO_ROUNDS; round++) {
      expect(player).toMatchObject({ phase: "study", round, best: round - 1 });
      player = echoReady(player);
      for (const shape of sequence.slice(0, round + 2)) player = echoSelect(sequence, player, shape);
    }
    expect(player).toMatchObject({ phase: "won", round: ECHO_ROUNDS, best: ECHO_ROUNDS, attempt: 1 });
    expect(echoSelect(sequence, player, sequence[0]!)).toBe(player);
  });

  it("reports the missed shape and resets the round without erasing the session best", () => {
    const sequence = dailyEcho(DAY);
    let player = echoReady(echoStart());
    for (const shape of sequence.slice(0, 3)) player = echoSelect(sequence, player, shape);
    player = echoReady(player);
    const wrong = ECHO_SYMBOLS.find(shape => shape !== sequence[0])!;
    player = echoSelect(sequence, player, wrong);
    expect(player).toMatchObject({ phase: "missed", expected: sequence[0], best: 1 });
    expect(echoStart(player)).toEqual({ phase: "study", round: 1, progress: 0, attempt: 2, best: 1 });
  });
});

describe("Merge Blocks", () => {
  const b = (...values: number[]) => [...values, ...Array<number>(16 - values.length).fill(0)];

  it("merges each tile once and counts points without mutating its input", () => {
    const input = Object.freeze(b(2, 2, 2, 2, 2, 0, 2, 4));
    expect(slideMergeBoard(input, "left")).toEqual({ changed: true, gained: 12, tiles: b(4, 4, 0, 0, 4, 4) });
    expect(slideMergeBoard(input, "right")).toEqual({ changed: true, gained: 12, tiles: b(0, 0, 4, 4, 0, 0, 4, 4) });
    expect(input.slice(0, 8)).toEqual([2, 2, 2, 2, 2, 0, 2, 4]);
  });

  it("slides down and up using independent columns", () => {
    const input = b(2, 4, 0, 0, 0, 4, 0, 0, 2, 0);
    expect(slideMergeBoard(input, "up")).toEqual({ changed: true, gained: 12, tiles: b(4, 8) });
    expect(slideMergeBoard(input, "down")).toEqual({ changed: true, gained: 12, tiles: b(...Array<number>(12).fill(0), 4, 8) });
  });

  it("does not spawn for unchanged moves and spawns one tile after a changed move", () => {
    const state = { ...mergeStart(DAY), tiles: b(2, 2, 4) };
    const next = mergeMove(state, "left");
    const destination = slideMergeBoard(state.tiles, "left");
    expect(next).toMatchObject({ moves: 1, score: 4, best: 4 });
    expect(next.tiles.filter(Boolean)).toHaveLength(destination.tiles.filter(Boolean).length + 1);
    expect(mergeMove(state, "left")).toEqual(next);
    const fixed = { ...state, tiles: b(2, 4) };
    expect(mergeMove(fixed, "left")).toBe(fixed);
  });

  it("replays the exact starting tiles and recognizes when a board is stuck", () => {
    const state = mergeStart(DAY);
    expect(state.tiles.filter(Boolean)).toHaveLength(2);
    expect(mergeStart(DAY, { ...state, best: 48, moves: 12 })).toEqual({ ...state, attempt: 2, best: 48 });
    const stuck = [2, 4, 2, 4, 4, 2, 4, 2, 2, 4, 2, 4, 4, 2, 4, 2];
    expect(mergeCanMove(stuck)).toBe(false);
    expect(mergeCanMove(stuck.map((tile, index) => index === 0 ? 0 : tile))).toBe(true);
    expect(mergeCanMove(stuck.map((tile, index) => index === 0 ? 4 : tile))).toBe(true);
  });
});
