/**
 * Shared rich-text parser for every user-authored text surface
 * (posts, replies, quotes, articles, chat messages, comments, bio…).
 *
 * This is a small hand-written recursive-descent parser, not a chain of
 * regex replacements: block structure is parsed line by line, then each
 * block's inline content is scanned character by character with explicit
 * delimiter matching, so nesting (`**bold with *italic inside***`,
 * `||**bold spoiler**||`) and malformed input (`**`, `||||`, `2 * 3 * 4`,
 * `username_underscore`) degrade to literal text instead of broken markup.
 *
 * Safety is by construction: the parser only ever produces the node types
 * below. Raw HTML in the source is plain text, link targets are validated
 * against an http/https/mailto allow-list, and nothing inside code spans
 * or code blocks is formatted. The renderer turns this AST into React
 * nodes; user text is never injected as HTML.
 *
 * The stored source is never rewritten — editing a post/message shows the
 * original syntax again, so no database migration is involved.
 * See docs/rich-text.md for the full syntax reference.
 */

export type RichInlineNode =
  | { type: "text"; value: string }
  | { type: "break" }
  | { type: "bold"; children: RichInlineNode[] }
  | { type: "italic"; children: RichInlineNode[] }
  | { type: "underline"; children: RichInlineNode[] }
  | { type: "strike"; children: RichInlineNode[] }
  | { type: "spoiler"; children: RichInlineNode[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; children: RichInlineNode[] }
  | { type: "url"; href: string; value: string }
  | { type: "hashtag"; value: string; tag: string }
  | { type: "mention"; value: string; username: string };

export type RichBlockNode =
  | { type: "paragraph"; children: RichInlineNode[] }
  | { type: "heading"; level: 1 | 2 | 3; children: RichInlineNode[] }
  | { type: "codeBlock"; value: string; language: string | null }
  | { type: "blockquote"; children: RichBlockNode[] }
  | { type: "list"; ordered: boolean; start: number; items: RichListItem[] };

export interface RichListItem {
  children: RichInlineNode[];
  sublist: Extract<RichBlockNode, { type: "list" }> | null;
}

const MAX_DEPTH = 12;
/** Characters a backslash can escape into literal text. */
const ESCAPABLE = new Set("\\`*_~|[]()#@>-.!\"'");
const WORD_CHAR = /[\p{L}\p{N}_]/u;

interface ParseContext {
  /** Remaining scan steps; bounds worst-case work on adversarial input. */
  budget: number;
}

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

/**
 * Only http(s) and mailto targets may become links. Anything else
 * (`javascript:`, `data:`, protocol-relative, bare words) is rejected and
 * the markdown source renders as literal text.
 */
export function safeLinkHref(raw: string): string | null {
  const value = raw.trim();
  if (!value || /[\s<>"']/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "http:" || url.protocol === "https:") return value;
    if (url.protocol === "mailto:" && /^[^@\s]+@[^@\s]+$/.test(url.pathname)) return value;
    return null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Inline parsing                                                      */
/* ------------------------------------------------------------------ */

type WrapKind = "bold" | "italic" | "underline" | "strike" | "spoiler";

interface Delimiter {
  /** Exact delimiter text, e.g. "**" or "||". */
  text: string;
  /** Node kinds to wrap, outermost first (*** = bold > italic). */
  kinds: WrapKind[];
}

/** A star immediately before a keycap mark (optionally with VS16) is
 * part of the emoji, never an opening or closing emphasis delimiter. */
function isKeycapStar(source: string, index: number): boolean {
  return source[index] === "*" && (
    source[index + 1] === "\u20E3" ||
    (source[index + 1] === "\uFE0F" && source[index + 2] === "\u20E3")
  );
}

/**
 * If a valid formatting opener starts at `index`, describe it. Runs of
 * the wrong length (****, |||, ~~~) are not openers and stay literal.
 * Openers must be followed by a non-space, and `_`/`__` must not sit
 * inside a word, so `username_underscore` and `2 * 3 * 4` never format.
 */
function delimiterAt(source: string, index: number): Delimiter | null {
  const ch = source[index]!;
  if (ch !== "*" && ch !== "_" && ch !== "~" && ch !== "|") return null;
  let end = index;
  while (source[end] === ch) end += 1;
  if (isKeycapStar(source, end - 1)) end -= 1;
  const run = end - index;
  const next = source[end];
  if (isSpace(next) || next === undefined) return null;
  if (ch === "_") {
    if (isWordChar(source[index - 1])) return null;
    if (run === 1) return { text: "_", kinds: ["italic"] };
    if (run === 2) return { text: "__", kinds: ["underline"] };
    if (run === 3) return { text: "___", kinds: ["underline", "italic"] };
    return null;
  }
  if (ch === "*") {
    if (run === 1) return { text: "*", kinds: ["italic"] };
    if (run === 2) return { text: "**", kinds: ["bold"] };
    if (run === 3) return { text: "***", kinds: ["bold", "italic"] };
    return null;
  }
  if (ch === "~") return run === 2 ? { text: "~~", kinds: ["strike"] } : null;
  return run === 2 ? { text: "||", kinds: ["spoiler"] } : null;
}

/** Length of the run of `ch` starting at `index`. */
function runLength(source: string, index: number, ch: string): number {
  let end = index;
  while (source[end] === ch) end += 1;
  return end - index;
}

/**
 * Scan a code span starting at `index` (a backtick run). Returns the end
 * index (exclusive) and literal content, or null when unclosed.
 */
function scanCodeSpan(source: string, index: number): { end: number; value: string } | null {
  const ticks = runLength(source, index, "`");
  if (ticks > 2) return null;
  const fence = "`".repeat(ticks);
  const close = source.indexOf(fence, index + ticks);
  if (close === -1) return null;
  let value = source.slice(index + ticks, close);
  if (!value.trim()) return null;
  // `` `code` `` style: one padding space each side is not content.
  if (ticks === 2 && value.startsWith(" ") && value.endsWith(" ") && value.trim()) {
    value = value.slice(1, -1);
  }
  return { end: close + ticks, value: value.replace(/\n/g, " ") };
}

/**
 * Scan an auto-linked URL starting at `index`. The whole URL is consumed
 * as one token, so `_`, `*`, `#` or `@` inside it are never formatting,
 * hashtags or mentions. Trailing sentence punctuation is not part of it.
 */
function scanAutoUrl(source: string, index: number): { end: number; href: string; value: string } | null {
  const rest = source.slice(index, index + 2048);
  const match = /^(?:https?:\/\/|www\.)[^\s<>"'`|]+/i.exec(rest);
  if (!match) return null;
  // Must look like a host, not "https://." or "www.".
  if (!/^(?:https?:\/\/|www\.)[\p{L}\p{N}]/iu.test(match[0])) return null;
  let value = match[0];
  // Formatting delimiters hugging the URL (**https://…**, ~~https://…~~)
  // belong to the formatting, not to the address.
  value = value.replace(/[*~_]+$/, "");
  // Trim trailing punctuation and unmatched closing brackets.
  for (;;) {
    const last = value.at(-1)!;
    if (".,!?;:".includes(last)) {
      value = value.slice(0, -1);
      continue;
    }
    const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
    const opener = pairs[last];
    if (opener && value.split(last).length > value.split(opener).length) {
      value = value.slice(0, -1);
      continue;
    }
    break;
  }
  if (!value || /^(?:https?:\/\/|www\.)$/i.test(value)) return null;
  const href = /^www\./i.test(value) ? `https://${value}` : value;
  if (!safeLinkHref(href)) return null;
  return { end: index + value.length, href, value };
}

/**
 * Scan a markdown link `[label](target)` starting at `index`. Balanced
 * parentheses inside the target are allowed; an optional "title" is
 * accepted and dropped. Returns null for anything that is not a link
 * with a safe target, leaving the source as literal text.
 */
function scanMarkdownLink(
  source: string,
  index: number,
): { end: number; label: string; href: string } | null {
  if (source[index] !== "[") return null;
  // Find the matching ] (labels may contain escaped ] but not newlines
  // or nested links).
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
  const href = safeLinkHref(target);
  if (!href) return null;
  return { end: targetEnd + 1, label, href };
}

function scanHashtag(source: string, index: number): { end: number; tag: string } | null {
  if (source[index] !== "#") return null;
  const before = source[index - 1];
  if (isWordChar(before) || before === "#" || before === "&" || before === "/") return null;
  let end = index + 1;
  while (end < source.length && end - index <= 50 && isWordChar(source[end])) end += 1;
  const tag = source.slice(index + 1, end);
  if (!tag || !/[\p{L}_]/u.test(tag)) return null;
  return { end, tag: tag.toLowerCase() };
}

function scanMention(source: string, index: number): { end: number; username: string } | null {
  if (source[index] !== "@") return null;
  const before = source[index - 1];
  // Not an e-mail address or part of a word.
  if (before && /[\p{L}\p{N}._%+-]/u.test(before)) return null;
  let end = index + 1;
  while (end < source.length && /[a-zA-Z0-9_]/.test(source[end]!)) end += 1;
  const username = source.slice(index + 1, end);
  if (username.length < 3 || username.length > 20) return null;
  return { end, username: username.toLowerCase() };
}

/**
 * Find the closing delimiter for an opener whose content starts at
 * `start`. Nested formatting, code spans, links and URLs are skipped as
 * units, which is what makes `**Bold with *italic inside***` close the
 * italic first and the bold second. Returns -1 when there is no valid
 * close (the opener then renders literally).
 */
function findClosing(
  source: string,
  start: number,
  delimiter: Delimiter,
  ctx: ParseContext,
  depth: number,
): number {
  let i = start;
  while (i < source.length) {
    if (ctx.budget-- <= 0) return -1;
    const ch = source[i]!;
    if (ch === "\\" && ESCAPABLE.has(source[i + 1] ?? "")) {
      i += 2;
      continue;
    }
    // Closing candidate: exact delimiter, preceded by non-space content.
    // A longer run (e.g. *** closing **) is handled by the nested-opener
    // skip below when it belongs to an inner format; a bare longer run
    // may still close with its first characters, leaving the rest literal.
    if (
      i > start &&
      source.startsWith(delimiter.text, i) &&
      !isKeycapStar(source, i + delimiter.text.length - 1) &&
      !isSpace(source[i - 1]) &&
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
    if (ch === "[" ) {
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
    // Nested opener of another (or the same) kind: skip its whole span.
    if (depth < MAX_DEPTH) {
      const nested = delimiterAt(source, i);
      if (nested && nested.text !== delimiter.text) {
        const nestedClose = findClosing(source, i + nested.text.length, nested, ctx, depth + 1);
        if (nestedClose !== -1) {
          i = nestedClose + nested.text.length;
          continue;
        }
      }
    }
    i += 1;
  }
  return -1;
}

function wrapKinds(kinds: WrapKind[], children: RichInlineNode[]): RichInlineNode {
  let node: RichInlineNode = children[0] && kinds.length === 0 ? children[0] : { type: "text", value: "" };
  // Build inside-out: last kind is innermost.
  let current: RichInlineNode[] = children;
  for (let k = kinds.length - 1; k >= 0; k -= 1) {
    node = { type: kinds[k]!, children: current } as RichInlineNode;
    current = [node];
  }
  return node;
}

interface InlineOptions {
  /** Inside a link label: no nested links/urls/hashtags/mentions. */
  inLink?: boolean;
}

function parseInline(
  source: string,
  ctx: ParseContext,
  depth: number,
  options: InlineOptions = {},
): RichInlineNode[] {
  const nodes: RichInlineNode[] = [];
  let text = "";
  const flushText = () => {
    if (text) nodes.push({ type: "text", value: text });
    text = "";
  };
  let i = 0;
  while (i < source.length) {
    if (ctx.budget-- <= 0) {
      text += source.slice(i);
      break;
    }
    const ch = source[i]!;

    if (ch === "\\" && ESCAPABLE.has(source[i + 1] ?? "")) {
      text += source[i + 1];
      i += 2;
      continue;
    }
    if (ch === "\n") {
      flushText();
      nodes.push({ type: "break" });
      i += 1;
      continue;
    }
    if (ch === "`") {
      const code = scanCodeSpan(source, i);
      if (code) {
        flushText();
        nodes.push({ type: "code", value: code.value });
        i = code.end;
        continue;
      }
    }
    if (!options.inLink && ch === "[") {
      const link = scanMarkdownLink(source, i);
      if (link) {
        flushText();
        nodes.push({
          type: "link",
          href: link.href,
          children: parseInline(link.label, ctx, depth + 1, { inLink: true }),
        });
        i = link.end;
        continue;
      }
    }
    if (!options.inLink && (ch === "h" || ch === "H" || ch === "w" || ch === "W") && !isWordChar(source[i - 1])) {
      const url = scanAutoUrl(source, i);
      if (url) {
        flushText();
        nodes.push({ type: "url", href: url.href, value: url.value });
        i = url.end;
        continue;
      }
    }
    if (!options.inLink && ch === "#") {
      const hashtag = scanHashtag(source, i);
      if (hashtag) {
        flushText();
        nodes.push({ type: "hashtag", value: source.slice(i, hashtag.end), tag: hashtag.tag });
        i = hashtag.end;
        continue;
      }
    }
    if (!options.inLink && ch === "@") {
      const mention = scanMention(source, i);
      if (mention) {
        flushText();
        nodes.push({ type: "mention", value: source.slice(i, mention.end), username: mention.username });
        i = mention.end;
        continue;
      }
    }
    if (depth < MAX_DEPTH) {
      const delimiter = delimiterAt(source, i);
      if (delimiter) {
        const contentStart = i + delimiter.text.length;
        const close = findClosing(source, contentStart, delimiter, ctx, depth);
        if (close > contentStart) {
          flushText();
          const children = parseInline(source.slice(contentStart, close), ctx, depth + 1, options);
          nodes.push(wrapKinds(delimiter.kinds, children));
          i = close + delimiter.text.length;
          continue;
        }
        // Unclosed or empty: the whole run stays literal text.
        const run = runLength(source, i, ch);
        text += source.slice(i, i + run);
        i += run;
        continue;
      }
      // A run of delimiter characters that is not a valid opener
      // (****, |||, ~~, a lone * before a space…) stays literal as-is.
      if (ch === "*" || ch === "_" || ch === "~" || ch === "|") {
        const run = runLength(source, i, ch);
        text += source.slice(i, i + run);
        i += run;
        continue;
      }
    }
    text += ch;
    i += 1;
  }
  flushText();
  return nodes;
}

/* ------------------------------------------------------------------ */
/* Block parsing                                                       */
/* ------------------------------------------------------------------ */

const FENCE = /^(\s{0,3})(`{3,})([^`]*)$/;
const HEADING = /^(#{1,3})\s+(.+)$/;
const QUOTE_LINE = /^\s{0,3}>\s?(.*)$/;
const QUOTE_ALL = /^\s{0,3}>>>\s?(.*)$/;
const UL_ITEM = /^(\s*)[-*+]\s+(.+)$/;
const OL_ITEM = /^(\s*)(\d{1,9})[.)]\s+(.+)$/;

function isBlockStart(line: string): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    QUOTE_LINE.test(line) ||
    UL_ITEM.test(line) ||
    OL_ITEM.test(line)
  );
}

interface ListLine {
  indent: number;
  ordered: boolean;
  start: number;
  text: string;
}

function buildList(lines: ListLine[], ctx: ParseContext, depth: number): RichBlockNode {
  const first = lines[0]!;
  const items: RichListItem[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const item: RichListItem = {
      children: parseInline(line.text, ctx, depth),
      sublist: null,
    };
    i += 1;
    // Deeper-indented lines form a nested list under this item.
    const nested: ListLine[] = [];
    while (i < lines.length && lines[i]!.indent > first.indent) {
      nested.push(lines[i]!);
      i += 1;
    }
    if (nested.length) {
      const built = buildList(nested, ctx, depth + 1);
      if (built.type === "list") item.sublist = built;
    }
    items.push(item);
  }
  return { type: "list", ordered: first.ordered, start: first.start, items };
}

function parseBlocks(lines: string[], ctx: ParseContext, depth: number): RichBlockNode[] {
  const blocks: RichBlockNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const ticks = fence[2]!.length;
      const language = fence[3]!.trim().split(/\s+/)[0] || null;
      const body: string[] = [];
      i += 1;
      while (i < lines.length) {
        const closing = FENCE.exec(lines[i]!);
        if (closing && closing[2]!.length >= ticks && !closing[3]!.trim()) {
          i += 1;
          break;
        }
        body.push(lines[i]!);
        i += 1;
      }
      // An unclosed fence keeps its content as a code block to the end;
      // the text itself is never lost.
      blocks.push({ type: "codeBlock", value: body.join("\n"), language });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1]!.length as 1 | 2 | 3,
        children: parseInline(heading[2]!.trim(), ctx, depth),
      });
      i += 1;
      continue;
    }

    const quoteAll = QUOTE_ALL.exec(line);
    if (quoteAll && depth < MAX_DEPTH) {
      // >>> quotes everything that follows (Discord-style).
      const rest = [quoteAll[1]!, ...lines.slice(i + 1)];
      blocks.push({ type: "blockquote", children: parseBlocks(rest, ctx, depth + 1) });
      i = lines.length;
      continue;
    }

    if (QUOTE_LINE.test(line) && depth < MAX_DEPTH) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE_LINE.test(lines[i]!)) {
        inner.push(QUOTE_LINE.exec(lines[i]!)![1]!);
        i += 1;
      }
      blocks.push({ type: "blockquote", children: parseBlocks(inner, ctx, depth + 1) });
      continue;
    }

    if (UL_ITEM.test(line) || OL_ITEM.test(line)) {
      const listLines: ListLine[] = [];
      let ordered: boolean | null = null;
      while (i < lines.length) {
        const current = lines[i]!;
        const ul = UL_ITEM.exec(current);
        const ol = OL_ITEM.exec(current);
        if (!ul && !ol) {
          // Indented continuation of the previous item.
          if (/^\s{2,}\S/.test(current) && listLines.length) {
            listLines[listLines.length - 1]!.text += `\n${current.trim()}`;
            i += 1;
            continue;
          }
          break;
        }
        const isOrdered = Boolean(ol);
        const indent = (ul ?? ol)![1]!.replace(/\t/g, "  ").length;
        if (ordered === null) ordered = isOrdered;
        // A top-level item of the other kind starts a new list.
        if (indent === 0 && isOrdered !== ordered && listLines.length) break;
        listLines.push({
          indent,
          ordered: isOrdered,
          start: ol ? Number.parseInt(ol[2]!, 10) : 1,
          text: (ul ? ul[2]! : ol![3]!).trim(),
        });
        i += 1;
      }
      if (listLines.length) blocks.push(buildList(listLines, ctx, depth));
      continue;
    }

    // Paragraph: consecutive lines until a blank line or a block start.
    const paragraph: string[] = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i]!.trim() && !isBlockStart(lines[i]!)) {
      paragraph.push(lines[i]!.trim());
      i += 1;
    }
    blocks.push({
      type: "paragraph",
      children: parseInline(paragraph.join("\n"), ctx, depth),
    });
  }
  return blocks;
}

/** Parse rich-text source into a block AST. Never throws. */
export function parseRichText(source: string): RichBlockNode[] {
  const normalized = source.replace(/\r\n?/g, "\n");
  const ctx: ParseContext = { budget: Math.max(10_000, normalized.length * 24) };
  return parseBlocks(normalized.split("\n"), ctx, 0);
}

/** Parse a single inline fragment (no block structure). Never throws. */
export function parseRichInline(source: string): RichInlineNode[] {
  const normalized = source.replace(/\r\n?/g, "\n");
  const ctx: ParseContext = { budget: Math.max(10_000, normalized.length * 24) };
  return parseInline(normalized, ctx, 0);
}

/* ------------------------------------------------------------------ */
/* Plain-text extraction (snippets, notifications, search, previews)   */
/* ------------------------------------------------------------------ */

export interface PlainTextOptions {
  /**
   * Replacement for spoiler content. Spoilers are hidden by default so a
   * snippet, notification or search result can never leak them; pass
   * `null` to include the spoiler text (e.g. the author's own draft).
   */
  spoilerPlaceholder?: string | null;
}

function inlineToPlain(nodes: RichInlineNode[], options: PlainTextOptions): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "text":
      case "code":
        out += node.value;
        break;
      case "break":
        out += "\n";
        break;
      case "url":
      case "hashtag":
      case "mention":
        out += node.value;
        break;
      case "spoiler":
        out +=
          options.spoilerPlaceholder === null
            ? inlineToPlain(node.children, options)
            : (options.spoilerPlaceholder ?? "•••");
        break;
      default:
        out += inlineToPlain(node.children, options);
    }
  }
  return out;
}

function blocksToPlain(blocks: RichBlockNode[], options: PlainTextOptions): string {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "paragraph":
      case "heading":
        parts.push(inlineToPlain(block.children, options));
        break;
      case "codeBlock":
        parts.push(block.value);
        break;
      case "blockquote":
        parts.push(blocksToPlain(block.children, options));
        break;
      case "list":
        parts.push(
          block.items
            .map((item) => {
              const own = inlineToPlain(item.children, options);
              return item.sublist ? `${own}\n${blocksToPlain([item.sublist], options)}` : own;
            })
            .join("\n"),
        );
        break;
    }
  }
  return parts.filter((part) => part.length > 0).join("\n");
}

/**
 * Formatting-stripped text with spoilers redacted (unless explicitly
 * opted out). Use for snippets, notifications, search results, titles
 * and any place that must not reveal spoiler content.
 */
export function richTextToPlainText(source: string, options: PlainTextOptions = {}): string {
  return blocksToPlain(parseRichText(source), options);
}

/** Single-line, whitespace-collapsed snippet with spoilers redacted. */
export function richTextSnippet(
  source: string,
  options: PlainTextOptions & { maxLength?: number } = {},
): string {
  const plain = richTextToPlainText(source, options).replace(/\s+/g, " ").trim();
  const max = options.maxLength;
  if (!max || plain.length <= max) return plain;
  return `${plain.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
