import type { ReactNode } from "react";

// Markdown-lite article renderer (Etap 3). Same grammar as
// packages/api/src/lib/social.ts renderMarkdownLite (headings, bold,
// italic, inline code, code blocks, lists, quotes, http(s) links), but
// rendered as React nodes: user text is never injected as HTML, so
// escaping is by construction.

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  // Tokenize code spans and links first; emphasis inside the rest.
  const pattern = /`([^`\n]+)`|\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${keyPrefix}-${index++}`;
    if (match[1] !== undefined) {
      nodes.push(
        <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      nodes.push(
        <a
          key={key}
          href={match[3]}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {match[2]}
        </a>,
      );
    } else if (match[4] !== undefined) {
      nodes.push(<strong key={key}>{match[4]}</strong>);
    } else if (match[5] !== undefined) {
      nodes.push(<em key={key}>{match[5]}</em>);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function MarkdownLite({ source }: { source: string }) {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];
  let code: string[] | null = null;
  let key = 0;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(
        <p key={key++} className="leading-7">
          {renderInline(paragraph.join(" "), `p${key}`)}
        </p>,
      );
    }
    paragraph = [];
  };
  const flushList = () => {
    if (list) {
      const items = list.items.map((item, i) => <li key={i}>{renderInline(item, `li${key}-${i}`)}</li>);
      blocks.push(
        list.ordered ? (
          <ol key={key++} className="list-decimal space-y-1 pl-6 leading-7">
            {items}
          </ol>
        ) : (
          <ul key={key++} className="list-disc space-y-1 pl-6 leading-7">
            {items}
          </ul>
        ),
      );
    }
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) {
      blocks.push(
        <blockquote key={key++} className="border-l-2 border-primary pl-4 text-muted-foreground italic">
          {renderInline(quote.join(" "), `q${key}`)}
        </blockquote>,
      );
    }
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (const line of lines) {
    if (code !== null) {
      if (/^```/.test(line.trim())) {
        blocks.push(
          <pre key={key++} className="overflow-x-auto rounded-control bg-muted p-3 font-mono text-sm leading-6">
            {code.join("\n")}
          </pre>,
        );
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (/^```/.test(line.trim())) {
      flushAll();
      code = [];
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = heading[1]!.length;
      const cls =
        level === 1
          ? "font-display text-2xl font-semibold tracking-tight"
          : level === 2
            ? "font-display text-xl font-semibold tracking-tight"
            : "font-display text-lg font-semibold";
      const content = renderInline(heading[2]!.trim(), `h${key}`);
      blocks.push(
        level === 1 ? (
          <h3 key={key++} className={cls}>{content}</h3>
        ) : level === 2 ? (
          <h4 key={key++} className={cls}>{content}</h4>
        ) : (
          <h5 key={key++} className={cls}>{content}</h5>
        ),
      );
      continue;
    }
    if (/^>\s?/.test(line)) {
      flushParagraph();
      flushList();
      quote.push(line.replace(/^>\s?/, ""));
      continue;
    }
    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, items: [] };
      }
      list.items.push((unordered ?? ordered)![1]!.trim());
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    flushList();
    flushQuote();
    paragraph.push(line.trim());
  }
  if (code !== null) {
    blocks.push(
      <pre key={key++} className="overflow-x-auto rounded-control bg-muted p-3 font-mono text-sm leading-6">
        {code.join("\n")}
      </pre>,
    );
  }
  flushAll();
  return <div className="space-y-3 text-[0.9375rem] break-words text-foreground sm:text-base">{blocks}</div>;
}

/** Whole minutes to read, at ~200 words per minute, minimum 1. */
export function readingTimeMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}
