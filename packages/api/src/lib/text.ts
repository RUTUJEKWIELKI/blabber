const HASHTAG_PATTERN = /#([\p{L}\p{N}_]{1,50})/gu;
const MENTION_PATTERN = /@([a-zA-Z0-9_]{3,20})/g;

export function parseHashtags(content: string): string[] {
  const tags = new Set<string>();
  for (const match of content.matchAll(HASHTAG_PATTERN)) {
    const tag = match[1]?.toLowerCase();
    // A tag made only of digits reads as a number, not a topic.
    if (tag && /[\p{L}_]/u.test(tag)) tags.add(tag);
  }
  return [...tags];
}

export function parseMentions(content: string): string[] {
  const usernames = new Set<string>();
  for (const match of content.matchAll(MENTION_PATTERN)) {
    const before = match.index > 0 ? content[match.index - 1] : "";
    // Skip e-mail addresses and words glued to the @ sign.
    if (before && /[\p{L}\p{N}._%+-]/u.test(before)) continue;
    const username = match[1]?.toLowerCase();
    if (username) usernames.add(username);
  }
  return [...usernames];
}

export function normalizeHashtag(value: string): string {
  return value.trim().replace(/^#+/, "").toLowerCase();
}

/* ------------------------------------------------------------------ */
/* Plain-text snippets with spoiler redaction                          */
/* ------------------------------------------------------------------ */

/**
 * Server-side plain-text extraction for surfaces that must never reveal
 * spoiler content: OG/share meta, embed cards, RSS/JSON feeds and push
 * notification bodies. Mirrors the web rich-text parser's syntax
 * (**bold**, *italic*, __underline__, ~~strike~~, ||spoiler||, `code`,
 * [label](url), headings, quotes, lists) but is deliberately
 * fail-closed where the UI is literal: an unclosed `||spoiler` redacts
 * to the end of the text instead of leaking, and nested spoilers are
 * depth-counted so `||a ||b|| c||` redacts as one spoiler.
 *
 * Code spans/blocks and backslash escapes stay literal, exactly as the
 * UI renders them visibly (`` `||x||` `` and `\|\|x\|\|` are not
 * spoilers there either). There is intentionally no opt-out option:
 * every caller of this helper is a snippet/preview surface.
 */
export const SPOILER_PLACEHOLDER = "▓▓▓";

const ESCAPABLE = new Set("\\`*_~|[]()#@>-.!\"'");
const WORD_CHAR = /[\p{L}\p{N}_]/u;
const MAX_PLAIN_DEPTH = 100;

function isSpaceChar(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

function runLength(source: string, index: number, ch: string): number {
  let end = index;
  while (source[end] === ch) end += 1;
  return end - index;
}

type Delimiter = { text: string; spoiler: boolean };

/**
 * A valid formatting opener at `index`, same rules as the web parser:
 * exact run lengths only (****, |||, ~~~ stay literal), opener followed
 * by a non-space, and `_`/`__` never inside a word.
 */
function delimiterAt(source: string, index: number): Delimiter | null {
  const ch = source[index]!;
  if (ch !== "*" && ch !== "_" && ch !== "~" && ch !== "|") return null;
  const run = runLength(source, index, ch);
  if (isSpaceChar(source[index + run])) return null;
  if (ch === "_") {
    if (isWordChar(source[index - 1])) return null;
    return run <= 3 ? { text: "_".repeat(run), spoiler: false } : null;
  }
  if (ch === "*") return run <= 3 ? { text: "*".repeat(run), spoiler: false } : null;
  if (ch === "~") return run === 2 ? { text: "~~", spoiler: false } : null;
  return run === 2 ? { text: "||", spoiler: true } : null;
}

function scanCodeSpan(source: string, index: number): { end: number; value: string } | null {
  const ticks = runLength(source, index, "`");
  if (ticks > 2) return null;
  const fence = "`".repeat(ticks);
  const close = source.indexOf(fence, index + ticks);
  if (close === -1) return null;
  let value = source.slice(index + ticks, close);
  if (!value.trim()) return null;
  if (ticks === 2 && value.startsWith(" ") && value.endsWith(" ") && value.trim()) {
    value = value.slice(1, -1);
  }
  return { end: close + ticks, value: value.replace(/\n/g, " ") };
}

/** Auto-linked URL token, consumed whole so `_`/`*` inside it never format. */
function scanAutoUrl(source: string, index: number): { end: number; value: string } | null {
  const match = /^(?:https?:\/\/|www\.)[^\s<>"'`|]+/i.exec(source.slice(index, index + 2048));
  if (!match || !/^(?:https?:\/\/|www\.)[\p{L}\p{N}]/iu.test(match[0])) return null;
  let value = match[0].replace(/[*~_]+$/, "");
  for (;;) {
    const last = value.at(-1)!;
    if (".,!?;:".includes(last)) {
      value = value.slice(0, -1);
      continue;
    }
    const opener = { ")": "(", "]": "[", "}": "{" }[last];
    if (opener && value.split(last).length > value.split(opener).length) {
      value = value.slice(0, -1);
      continue;
    }
    break;
  }
  if (!value || /^(?:https?:\/\/|www\.)$/i.test(value)) return null;
  return { end: index + value.length, value };
}

/** Markdown link `[label](target)` with an http/https/mailto target. */
function scanMarkdownLink(
  source: string,
  index: number,
): { end: number; label: string } | null {
  if (source[index] !== "[") return null;
  let labelEnd = -1;
  for (let i = index + 1; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === "\\") i += 1;
    else if (ch === "\n" || ch === "[") return null;
    else if (ch === "]") {
      labelEnd = i;
      break;
    }
  }
  if (labelEnd === -1 || source[labelEnd + 1] !== "(") return null;
  const label = source.slice(index + 1, labelEnd);
  if (!label.trim()) return null;
  let depth = 0;
  let targetEnd = -1;
  for (let i = labelEnd + 2; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === "\\") i += 1;
    else if (ch === "(") depth += 1;
    else if (ch === ")") {
      if (depth === 0) {
        targetEnd = i;
        break;
      }
      depth -= 1;
    } else if (ch === "\n") return null;
  }
  if (targetEnd === -1) return null;
  let target = source.slice(labelEnd + 2, targetEnd).trim();
  const titleMatch = /^(\S+)\s+"[^"]*"$/.exec(target);
  if (titleMatch) target = titleMatch[1]!;
  if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
  if (!/^(?:https?:\/\/|mailto:[^@\s]+@[^@\s]+$)/i.test(target) || /[\s<>"']/.test(target)) {
    return null;
  }
  return { end: targetEnd + 1, label };
}

/**
 * End index (exclusive) of the spoiler whose content starts at `start`,
 * or -1 when unclosed. Nested openers are depth-counted; a `||` that can
 * both open and close (glued to words on both sides) closes, which is
 * how `||a||b||c||` reads as two spoilers, matching the UI.
 */
function findSpoilerEnd(source: string, start: number): number {
  let depth = 1;
  let i = start;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\" && ESCAPABLE.has(source[i + 1] ?? "")) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const code = scanCodeSpan(source, i);
      if (code) {
        i = code.end;
        continue;
      }
    }
    if (ch === "[") {
      const link = scanMarkdownLink(source, i);
      if (link) {
        i = link.end;
        continue;
      }
    }
    if (ch === "|" && runLength(source, i, "|") === 2) {
      const prev = source[i - 1];
      const next = source[i + 2];
      const prevSpace = isSpaceChar(prev);
      const nextSpace = isSpaceChar(next);
      const prevPunct = prev !== undefined && !prevSpace && !isWordChar(prev);
      const nextPunct = next !== undefined && !nextSpace && !isWordChar(next);
      const canOpen = !nextSpace && (!nextPunct || prevSpace || prevPunct);
      const canClose = !prevSpace && (!prevPunct || nextSpace || nextPunct);
      if (canClose) {
        depth -= 1;
        if (depth === 0) return i + 2;
      } else if (canOpen) {
        depth += 1;
      }
      i += 2;
      continue;
    }
    i += 1;
  }
  return -1;
}

/**
 * Index of the closing delimiter for a formatting opener, skipping
 * escapes, code, links, URLs and whole nested spans (spoilers included,
 * so `**a ||secret|| b**` closes the bold last). -1 when unclosed.
 */
function findFormattingClose(source: string, start: number, delimiter: Delimiter): number {
  let i = start;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\" && ESCAPABLE.has(source[i + 1] ?? "")) {
      i += 2;
      continue;
    }
    if (
      i > start &&
      source.startsWith(delimiter.text, i) &&
      !isSpaceChar(source[i - 1]) &&
      !(delimiter.text.startsWith("_") && isWordChar(source[i + delimiter.text.length]))
    ) {
      return i;
    }
    if (ch === "`") {
      const code = scanCodeSpan(source, i);
      if (code) {
        i = code.end;
        continue;
      }
    }
    if (ch === "[") {
      const link = scanMarkdownLink(source, i);
      if (link) {
        i = link.end;
        continue;
      }
    }
    if ((ch === "h" || ch === "H" || ch === "w" || ch === "W") && !isWordChar(source[i - 1])) {
      const url = scanAutoUrl(source, i);
      if (url) {
        i = url.end;
        continue;
      }
    }
    const nested = delimiterAt(source, i);
    if (nested && nested.text !== delimiter.text) {
      const nestedStart = i + nested.text.length;
      const nestedEnd = nested.spoiler
        ? findSpoilerEnd(source, nestedStart)
        : (() => {
            const close = findFormattingClose(source, nestedStart, nested);
            return close === -1 ? -1 : close + nested.text.length;
          })();
      // Unclosed nested span: do not skip it, the outer close may still
      // follow (e.g. `**a ||secret**` — inner text then redacts itself).
      if (nestedEnd !== -1) {
        i = nestedEnd;
        continue;
      }
    }
    i += 1;
  }
  return -1;
}

/** Spoiler-only redaction, the depth-cap fallback: never leaks. */
function redactSpoilersOnly(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const delimiter = delimiterAt(source, i);
    if (delimiter?.spoiler) {
      const end = findSpoilerEnd(source, i + 2);
      out += SPOILER_PLACEHOLDER;
      i = end === -1 ? source.length : end;
      continue;
    }
    out += source[i];
    i += 1;
  }
  return out;
}

const FENCE_LINE = /^ {0,3}(`{3,})[^\n]*(?:\n|$)/;
const BLOCK_MARKER = /^ {0,3}(?:#{1,3}\s+|>>>\s?|>\s?|[-*+]\s+|\d{1,9}[.)]\s+)/;

function plainText(source: string, depth: number): string {
  if (depth > MAX_PLAIN_DEPTH) return redactSpoilersOnly(source);
  let out = "";
  let i = 0;
  let lineStart = true;
  while (i < source.length) {
    if (lineStart) {
      const rest = source.slice(i);
      const fence = FENCE_LINE.exec(rest);
      if (fence) {
        // Code block: content is literal in the UI, keep it verbatim.
        const ticks = fence[1]!.length;
        const bodyStart = i + fence[0].length;
        const closing = new RegExp(`^ {0,3}\`{${ticks},}[ \\t]*(?:\\n|$)`, "m").exec(
          source.slice(bodyStart),
        );
        if (closing) {
          out += source.slice(bodyStart, bodyStart + closing.index).replace(/\n$/, "");
          i = bodyStart + closing.index + closing[0].length;
        } else {
          out += source.slice(bodyStart);
          i = source.length;
        }
        lineStart = true;
        continue;
      }
      const marker = BLOCK_MARKER.exec(rest);
      if (marker) {
        i += marker[0].length;
        continue; // still line start: `> # heading` strips both markers
      }
    }
    const ch = source[i]!;
    lineStart = ch === "\n";
    if (ch === "\\" && ESCAPABLE.has(source[i + 1] ?? "")) {
      out += source[i + 1];
      i += 2;
      lineStart = false;
      continue;
    }
    if (ch === "`") {
      const code = scanCodeSpan(source, i);
      if (code) {
        out += code.value;
        i = code.end;
        lineStart = false;
        continue;
      }
    }
    if (ch === "!" && source[i + 1] === "[") {
      const image = scanMarkdownLink(source, i + 1);
      if (image) {
        out += plainText(image.label, depth + 1);
        i = image.end;
        lineStart = false;
        continue;
      }
    }
    if (ch === "[") {
      const link = scanMarkdownLink(source, i);
      if (link) {
        out += plainText(link.label, depth + 1);
        i = link.end;
        lineStart = false;
        continue;
      }
    }
    if ((ch === "h" || ch === "H" || ch === "w" || ch === "W") && !isWordChar(source[i - 1])) {
      const url = scanAutoUrl(source, i);
      if (url) {
        out += url.value;
        i = url.end;
        lineStart = false;
        continue;
      }
    }
    const delimiter = delimiterAt(source, i);
    if (delimiter?.spoiler) {
      const end = findSpoilerEnd(source, i + 2);
      out += SPOILER_PLACEHOLDER;
      // Unclosed spoiler: fail closed, redact everything that follows.
      i = end === -1 ? source.length : end;
      lineStart = false;
      continue;
    }
    if (delimiter) {
      const contentStart = i + delimiter.text.length;
      const close = findFormattingClose(source, contentStart, delimiter);
      if (close > contentStart) {
        out += plainText(source.slice(contentStart, close), depth + 1);
        i = close + delimiter.text.length;
        lineStart = false;
        continue;
      }
      const run = runLength(source, i, ch);
      out += source.slice(i, i + run);
      i += run;
      lineStart = false;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Formatting-stripped text with every spoiler replaced by
 * SPOILER_PLACEHOLDER. Line breaks are preserved (RSS/JSON/embed body).
 */
export function richTextToPlainText(source: string): string {
  return plainText(source.replace(/\r\n?/g, "\n"), 0);
}

/**
 * Single-line, whitespace-collapsed snippet with spoilers redacted,
 * truncated to `maxLength` code points (ellipsis included) when given.
 * Redaction happens before truncation, so a cut can never expose the
 * first half of a spoiler.
 */
export function plainTextSnippet(source: string, maxLength?: number): string {
  const plain = richTextToPlainText(source).replace(/\s+/g, " ").trim();
  if (!maxLength) return plain;
  const chars = [...plain];
  if (chars.length <= maxLength) return plain;
  return `${chars.slice(0, Math.max(0, maxLength - 1)).join("").trimEnd()}…`;
}
