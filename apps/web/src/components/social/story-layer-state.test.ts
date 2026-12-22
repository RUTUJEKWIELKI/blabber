import { describe, expect, it } from "vitest";

import { completeStoryLayer, emptyLayers, layerReducer, STORY_LAYER_LIMIT, toLocalDateInput } from "./story-layer-state";
import type { StoryElement } from "./types";

const sticker = (id: string): StoryElement => ({ type: "sticker", id, x: 50, y: 45, size: 44, emoji: "🌙" });
const quiz: StoryElement = { type: "quiz", id: "quiz", x: 55, y: 60, question: "Which moon?", options: ["Europa", "Titan"], correctIndex: 1 };
const start = layerReducer(emptyLayers, { type: "add", element: sticker("one") });

describe("story editor layer transactions", () => {
  it("restores a drag in one undo and ignores no-op commits", () => {
    const moved = layerReducer(start, { type: "move", id: "one", x: 118, y: -4 });
    expect(moved.rows[0]).toMatchObject({ x: 100, y: 0 });
    expect(layerReducer(moved, { type: "move", id: "one", x: 100, y: 0 })).toBe(moved);
    expect(layerReducer(moved, { type: "undo" })).toEqual(start);
    expect(layerReducer(start, { type: "move", id: "one", x: NaN, y: 20 })).toBe(start);
  });

  it("preserves first and last layers and history when full", () => {
    const full = Array.from({ length: STORY_LAYER_LIMIT }, (_, n) => String(n))
      .reduce((state, id) => layerReducer(state, { type: "add", element: sticker(id) }), emptyLayers);
    expect(layerReducer(full, { type: "add", element: sticker("unexpected") })).toBe(full);
    expect(full.rows.at(0)?.id).toBe("0");
    expect(full.rows.at(-1)?.id).toBe("29");
    expect(layerReducer(full, { type: "undo" }).rows).toHaveLength(29);
  });

  it("restores removed layers, ordering and selection", () => {
    const two = layerReducer(start, { type: "add", element: sticker("two") });
    expect(layerReducer(two, { type: "reorder", id: "two", step: 1 })).toBe(two);
    const reordered = layerReducer(two, { type: "reorder", id: "two", step: -1 });
    expect(reordered.rows.map(item => item.id)).toEqual(["two", "one"]);
    const removed = layerReducer(reordered, { type: "remove", id: "two" });
    expect(removed.selectedId).toBe("one");
    expect(layerReducer(removed, { type: "undo" })).toEqual(reordered);
    expect(layerReducer(reordered, { type: "undo" })).toEqual(two);
  });

  it("groups typing until blur and preserves its history when a layer moves", () => {
    let state = layerReducer(start, { type: "add", element: quiz });
    state = layerReducer(state, { type: "edit", id: "quiz", patch: { question: "T" }, field: "question" });
    state = layerReducer(state, { type: "edit", id: "quiz", patch: { question: "Test" }, field: "question" });
    expect(state.history).toHaveLength(3);
    state = layerReducer(state, { type: "finishEdit" });
    state = layerReducer(state, { type: "move", id: "quiz", x: 30, y: 48 });
    state = layerReducer(state, { type: "undo" });
    expect(state.rows.at(-1)).toMatchObject({ question: "Test", x: 55 });
    expect(layerReducer(state, { type: "undo" }).rows.at(-1)).toEqual(quiz);
  });

  it("records a complete stroke once and resets history with the composition", () => {
    const stroke: StoryElement = { type: "drawing", id: "stroke", points: [[0, 0], [30, 40]], color: "#ffffff", width: 4 };
    const state = layerReducer(start, { type: "add", element: stroke });
    expect(layerReducer(state, { type: "undo" })).toEqual(start);
    expect(layerReducer(state, { type: "reset" })).toEqual(emptyLayers);
  });

  it("blocks malformed text, questions, quizzes and countdowns prior to publishing", () => {
    expect(completeStoryLayer(quiz)).toBe(true);
    expect(completeStoryLayer({ ...quiz, options: ["", "Titan"] })).toBe(false);
    expect(completeStoryLayer({ ...quiz, options: ["Europa", "  ", "Titan"] })).toBe(false);
    expect(completeStoryLayer({ ...quiz, correctIndex: 3 })).toBe(false);
    expect(completeStoryLayer({ ...quiz, question: "  " })).toBe(false);
    expect(completeStoryLayer({ type: "text", id: "t", x: 0, y: 0, size: 24, text: "" })).toBe(false);
    expect(completeStoryLayer({ type: "countdown", id: "c", x: 0, y: 0, label: "Launch", endsAt: "" })).toBe(false);
    expect(completeStoryLayer({ type: "question", id: "q", x: 0, y: 0, prompt: " " })).toBe(false);
  });

  it("round-trips the local countdown time without shifting it on edit", () => {
    const localInput = "2026-07-14T19:45";
    expect(toLocalDateInput(new Date(localInput).toISOString())).toBe(localInput);
    expect(toLocalDateInput("")).toBe("");
  });
});
