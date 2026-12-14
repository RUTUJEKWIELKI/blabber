/**
 * Pure text-editing operations behind the rich-text toolbar.
 *
 * Every operation takes the current value + selection and returns the new
 * value + selection, so the toolbar component only has to apply the
 * result to the textarea and record it in the undo history. Toggling a
 * format that already wraps the selection removes it again.
 */

export type RichFormat =
  | "bold"
  | "italic"
  | "underline"
  | "strike"
  | "spoiler"
  | "code"
  | "codeBlock"
  | "quote"
  | "bulletList"
  | "numberedList"
  | "link";

export interface EditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const WRAPPERS: Partial<Record<RichFormat, string>> = {
  bold: "**",
  italic: "*",
  underline: "__",
  strike: "~~",
  spoiler: "||",
  code: "`",
};

function wrap(value: string, start: number, end: number, marker: string): EditResult {
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  // Toggle off: the selection itself is wrapped…
  if (
    selected.length >= marker.length * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker) &&
    selected.slice(marker.length, -marker.length).trim()
  ) {
    const inner = selected.slice(marker.length, -marker.length);
    return {
      value: before + inner + after,
      selectionStart: start,
      selectionEnd: start + inner.length,
    };
  }
  // …or the markers sit immediately outside the selection.
  if (before.endsWith(marker) && after.startsWith(marker) && selected.trim()) {
    // Guard against eating one marker of a longer run (*** = bold+italic:
    // toggling italic inside it should not corrupt the bold markers).
    const charBefore = before[before.length - marker.length - 1];
    const charAfter = after[marker.length];
    if (charBefore !== marker[0] && charAfter !== marker[0]) {
      return {
        value: before.slice(0, -marker.length) + selected + after.slice(marker.length),
        selectionStart: start - marker.length,
        selectionEnd: end - marker.length,
      };
    }
  }
  if (!selected) {
    // Insert the pair and park the cursor between the markers.
    return {
      value: before + marker + marker + after,
      selectionStart: start + marker.length,
      selectionEnd: start + marker.length,
    };
  }
  // Keep surrounding whitespace outside the markers so the result always
  // parses (** bold ** would stay literal).
  const leading = /^\s*/.exec(selected)![0];
  const trailing = /\s*$/.exec(selected)![0];
  const core = selected.slice(leading.length, selected.length - trailing.length || undefined);
  if (!core) {
    return {
      value: before + selected + marker + marker + after,
      selectionStart: end + marker.length,
      selectionEnd: end + marker.length,
    };
  }
  const inserted = `${leading}${marker}${core}${marker}${trailing}`;
  return {
    value: before + inserted + after,
    selectionStart: start + leading.length + marker.length,
    selectionEnd: start + leading.length + marker.length + core.length,
  };
}

function lineRange(value: string, start: number, end: number): { from: number; to: number } {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  let to = value.indexOf("\n", end);
  if (to === -1) to = value.length;
  // A selection ending exactly at a line start does not touch that line.
  if (end > start && value[end - 1] === "\n") to = end - 1;
  return { from, to };
}

function prefixLines(
  value: string,
  start: number,
  end: number,
  makePrefix: (index: number) => string,
  stripPattern: RegExp,
): EditResult {
  const { from, to } = lineRange(value, start, end);
  const lines = value.slice(from, to).split("\n");
  const nonEmpty = lines.filter((line) => line.trim());
  const allPrefixed = nonEmpty.length > 0 && nonEmpty.every((line) => stripPattern.test(line));
  let counter = 0;
  const next = lines.map((line) => {
    if (!line.trim()) return line;
    counter += 1;
    return allPrefixed ? line.replace(stripPattern, "") : `${makePrefix(counter)}${line}`;
  });
  const replaced = next.join("\n");
  return {
    value: value.slice(0, from) + replaced + value.slice(to),
    selectionStart: from,
    selectionEnd: from + replaced.length,
  };
}

function codeBlock(value: string, start: number, end: number): EditResult {
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  const fenced = /^```[^\n]*\n([\s\S]*?)\n?```$/.exec(selected.trim());
  if (fenced) {
    const inner = fenced[1]!;
    return { value: before + inner + after, selectionStart: start, selectionEnd: start + inner.length };
  }
  const lead = before && !before.endsWith("\n") ? "\n" : "";
  const trail = after && !after.startsWith("\n") ? "\n" : "";
  const body = selected || "";
  const inserted = `${lead}\`\`\`\n${body}${body && !body.endsWith("\n") ? "\n" : ""}\`\`\`${trail}`;
  const cursor = start + lead.length + 4;
  return {
    value: before + inserted + after,
    selectionStart: cursor,
    selectionEnd: cursor + body.length,
  };
}

function link(value: string, start: number, end: number, placeholder: string): EditResult {
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  // Toggle off an existing markdown link.
  const existing = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(selected);
  if (existing) {
    const label = existing[1]!;
    return { value: before + label + after, selectionStart: start, selectionEnd: start + label.length };
  }
  if (/^https?:\/\/\S+$/.test(selected.trim())) {
    const url = selected.trim();
    const inserted = `[${placeholder}](${url})`;
    return {
      value: before + inserted + after,
      selectionStart: start + 1,
      selectionEnd: start + 1 + placeholder.length,
    };
  }
  const label = selected || placeholder;
  const inserted = `[${label}](https://)`;
  const urlStart = start + label.length + 3;
  return {
    value: before + inserted + after,
    // Select the part the user still has to fill in.
    selectionStart: selected ? urlStart : start + 1,
    selectionEnd: selected ? urlStart + "https://".length : start + 1 + placeholder.length,
  };
}

/** Apply a toolbar format to the selection. */
export function applyRichFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  format: RichFormat,
  options: { linkPlaceholder?: string } = {},
): EditResult {
  const start = Math.min(selectionStart, selectionEnd);
  const end = Math.max(selectionStart, selectionEnd);
  const marker = WRAPPERS[format];
  if (marker) return wrap(value, start, end, marker);
  switch (format) {
    case "codeBlock":
      return codeBlock(value, start, end);
    case "quote":
      return prefixLines(value, start, end, () => "> ", /^\s{0,3}>\s?/);
    case "bulletList":
      return prefixLines(value, start, end, () => "- ", /^\s*[-*+]\s+/);
    case "numberedList":
      return prefixLines(value, start, end, (n) => `${n}. `, /^\s*\d+[.)]\s+/);
    case "link":
      return link(value, start, end, options.linkPlaceholder ?? "…");
    default:
      return { value, selectionStart: start, selectionEnd: end };
  }
}

/* ------------------------------------------------------------------ */
/* Undo / redo history                                                 */
/* ------------------------------------------------------------------ */

export interface HistoryEntry {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface EditorHistory {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const EMPTY_HISTORY: EditorHistory = { past: [], future: [] };
const HISTORY_LIMIT = 100;

/** Record the state *before* an edit; clears the redo stack. */
export function pushHistory(history: EditorHistory, entry: HistoryEntry): EditorHistory {
  const last = history.past.at(-1);
  if (last && last.value === entry.value) return { past: history.past, future: [] };
  return { past: [...history.past.slice(-(HISTORY_LIMIT - 1)), entry], future: [] };
}

export function undoHistory(
  history: EditorHistory,
  current: HistoryEntry,
): { history: EditorHistory; entry: HistoryEntry } | null {
  const entry = history.past.at(-1);
  if (!entry) return null;
  return {
    history: { past: history.past.slice(0, -1), future: [current, ...history.future] },
    entry,
  };
}

export function redoHistory(
  history: EditorHistory,
  current: HistoryEntry,
): { history: EditorHistory; entry: HistoryEntry } | null {
  const entry = history.future[0];
  if (!entry) return null;
  return {
    history: { past: [...history.past, current], future: history.future.slice(1) },
    entry,
  };
}
