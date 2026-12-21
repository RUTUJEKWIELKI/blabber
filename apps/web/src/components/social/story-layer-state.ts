import type { StoryElement } from "./types";

export const STORY_LAYER_LIMIT = 30;
const HISTORY_LIMIT = 30;

type Snapshot = { rows: StoryElement[]; selectedId: string | null };
export type LayerState = Snapshot & { history: Snapshot[]; editGroup?: string };
export const emptyLayers: LayerState = { rows: [], selectedId: null, history: [] };

type Action =
  | { type: "add"; element: StoryElement }
  | { type: "reorder"; id: string; step: 1 | -1 }
  | { type: "move"; id: string; x: number; y: number }
  | { type: "edit"; id: string; patch: Partial<StoryElement>; field?: string }
  | { type: "select" | "remove"; id: string }
  | { type: "undo" | "reset" | "finishEdit" };

/** A snapshot per committed layer operation; transient pointer moves never enter history.
 *  Keystrokes in a field are grouped until blur, so undo restores its previous value.
 */
export function layerReducer(state: LayerState, action: Action): LayerState {
  const change = (rows: StoryElement[], selectedId: string | null): LayerState => ({
    rows, selectedId,
    history: [...state.history.slice(1 - HISTORY_LIMIT), { rows: state.rows, selectedId: state.selectedId }],
  });
  switch (action.type) {
    case "reset": return emptyLayers;
    case "finishEdit": return state.editGroup ? { ...state, editGroup: undefined } : state;
    case "undo": {
      const previous = state.history.at(-1);
      return previous ? { ...previous, history: state.history.slice(0, -1) } : state;
    }
    case "add":
      return state.rows.length >= STORY_LAYER_LIMIT || state.rows.some(row => row.id === action.element.id)
        ? state : change([...state.rows, action.element], action.element.id);
    case "select":
      return state.rows.some(row => row.id === action.id) ? { ...state, selectedId: action.id, editGroup: undefined } : state;
    case "remove": {
      if (!state.rows.some(row => row.id === action.id)) return state;
      const rows = state.rows.filter(row => row.id !== action.id);
      return change(rows, state.selectedId === action.id ? rows.at(-1)?.id ?? null : state.selectedId);
    }
    case "reorder": {
      const index = state.rows.findIndex(row => row.id === action.id);
      const target = index + action.step;
      if (index < 0 || target < 0 || target >= state.rows.length) return state;
      const rows = [...state.rows];
      [rows[index], rows[target]] = [rows[target], rows[index]];
      return change(rows, action.id);
    }
    case "move": {
      const row = state.rows.find(row => row.id === action.id);
      if (!row || !("x" in row) || !Number.isFinite(action.x) || !Number.isFinite(action.y)) return state;
      const x = Math.max(0, Math.min(100, action.x));
      const y = Math.max(0, Math.min(100, action.y));
      if (row.x === x && row.y === y) return state;
      return change(state.rows.map(item => item === row ? { ...row, x, y } : item), action.id);
    }
    case "edit": {
      if (!state.rows.some(row => row.id === action.id)) return state;
      const rows = state.rows.map(row => row.id === action.id ? { ...row, ...action.patch } as StoryElement : row);
      const group = action.field ? action.id + ":" + action.field : undefined;
      return group && state.editGroup === group ? { ...state, rows }
        : { ...change(rows, action.id), editGroup: group };
    }
  }
}

/** Don't submit layers the server would trim away, including a half-filled quiz. */
export function completeStoryLayer(layer: StoryElement): boolean {
  switch (layer.type) {
    case "text": return Boolean(layer.text.trim());
    case "sticker": return Boolean(layer.emoji.trim());
    case "drawing": return layer.points.length >= 2;
    case "question": return Boolean(layer.prompt.trim());
    case "countdown": return Boolean(layer.label.trim()) && Number.isFinite(Date.parse(layer.endsAt));
    case "poll":
    case "quiz": return Boolean(layer.question.trim()) && layer.options.length >= 2 && layer.options.every(value => Boolean(value.trim()))
      && (layer.type === "poll" || (Number.isInteger(layer.correctIndex) && layer.correctIndex >= 0 && layer.correctIndex < layer.options.length));
  }
}

export function toLocalDateInput(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
