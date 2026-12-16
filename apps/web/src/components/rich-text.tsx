import { Link } from "@tanstack/react-router";
import { useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { useI18n } from "@/lib/i18n";
import {
  parseRichText,
  richTextToPlainText,
  type RichBlockNode,
  type RichInlineNode,
} from "@/lib/rich-text/parser";

/**
 * The one renderer for user-authored rich text everywhere: feed, post
 * detail, replies, comments, quotes, reposts, threads, articles, DMs,
 * groups, drafts, composer preview, bio, bookmarks, search and
 * notifications. It renders the parser AST as React nodes — user text is
 * never injected as HTML.
 *
 * Modes:
 * - `block` (default): full block layout (paragraphs, lists, quotes,
 *   code blocks). Spoilers start hidden and reveal on click/tap/Enter.
 * - `inline`: same formatting flattened into inline flow (inside a <p>
 *   or a chat bubble line), spoilers still interactive.
 * - `snippet`: formatted but non-interactive, and spoiler content is
 *   redacted out of the DOM entirely — for notifications, search
 *   results, quoted previews inside links and other nested contexts.
 * - `plain`: formatting-stripped text, spoilers redacted.
 */
export type RichTextMode = "block" | "inline" | "snippet" | "plain";

interface RenderContext {
  mode: RichTextMode;
  /** False inside an outer link/button: no nested interactive elements. */
  interactive: boolean;
  /** "inherit" for chat bubbles on a coloured background. */
  tone: "default" | "inherit";
  spoilerShowLabel: string;
  spoilerHideLabel: string;
  spoilerHiddenLabel: string;
}

const linkClassDefault =
  "break-words rounded-sm text-primary-text underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const linkClassInherit =
  "break-words rounded-sm font-medium underline underline-offset-2 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function Spoiler({
  children,
  ctx,
}: {
  /** Rendered with interactive=false while hidden, so links inside a
   *  hidden spoiler are neither focusable nor clickable. */
  children: (interactive: boolean) => ReactNode;
  ctx: RenderContext;
}) {
  const [revealed, setRevealed] = useState(false);
  if (ctx.mode === "snippet" || ctx.mode === "plain") {
    return (
      <span
        className="rounded-[4px] bg-foreground px-1 text-transparent select-none"
        aria-label={ctx.spoilerHiddenLabel}
        role="img"
      >
        {"•••"}
      </span>
    );
  }
  const toggle = (event: MouseEvent) => {
    // Revealing a spoiler must never open the post / follow the card.
    event.preventDefault();
    event.stopPropagation();
    setRevealed((value) => !value);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      setRevealed((value) => !value);
    }
  };
  // One element for both states (role=button + keyboard handling), so
  // focus survives revealing/hiding and links inside a revealed spoiler
  // are never nested inside a <button>. No hover reveal: click/tap/key
  // only. Hidden content is aria-hidden and pointer-events-none.
  return (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={revealed}
      aria-label={revealed ? ctx.spoilerHideLabel : ctx.spoilerShowLabel}
      title={revealed ? ctx.spoilerHideLabel : ctx.spoilerShowLabel}
      onClick={toggle}
      onKeyDown={onKeyDown}
      className={
        revealed
          ? "cursor-pointer rounded-[4px] bg-foreground/10 px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          : "cursor-pointer rounded-[4px] bg-foreground px-1 text-transparent select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      }
    >
      {revealed ? (
        children(true)
      ) : (
        // Color font glyphs and nested link styles can paint even when
        // their parent's text color is transparent. Hide the entire run.
        <span aria-hidden="true" className="pointer-events-none opacity-0">
          {children(false)}
        </span>
      )}
    </span>
  );
}

function renderInline(nodes: RichInlineNode[], ctx: RenderContext, keyPrefix: string): ReactNode[] {
  const linkClass = ctx.tone === "inherit" ? linkClassInherit : linkClassDefault;
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return <span key={key}>{node.value}</span>;
      case "break":
        return <br key={key} />;
      case "bold":
        return <strong key={key} className="font-semibold">{renderInline(node.children, ctx, key)}</strong>;
      case "italic":
        return <em key={key}>{renderInline(node.children, ctx, key)}</em>;
      case "underline":
        return <u key={key} className="underline underline-offset-2">{renderInline(node.children, ctx, key)}</u>;
      case "strike":
        return <s key={key}>{renderInline(node.children, ctx, key)}</s>;
      case "spoiler":
        return (
          <Spoiler key={key} ctx={ctx}>
            {(interactive) =>
              renderInline(node.children, { ...ctx, interactive: ctx.interactive && interactive }, key)
            }
          </Spoiler>
        );
      case "code":
        return (
          <code key={key} className="rounded-[4px] bg-foreground/10 px-1 py-0.5 font-mono-emoji text-[0.85em] break-words">
            {node.value}
          </code>
        );
      case "link":
      case "url": {
        const label =
          node.type === "url" ? node.value : renderInline(node.children, ctx, key);
        if (!ctx.interactive || ctx.mode === "snippet") {
          return (
            <span key={key} className={ctx.tone === "inherit" ? "font-medium underline underline-offset-2" : "text-primary-text"}>
              {label}
            </span>
          );
        }
        return (
          <a
            key={key}
            href={node.href}
            target={node.href.startsWith("mailto:") ? undefined : "_blank"}
            rel="noreferrer noopener"
            className={`${linkClass} break-all`}
            onClick={(event) => event.stopPropagation()}
          >
            {label}
          </a>
        );
      }
      case "hashtag": {
        if (!ctx.interactive || ctx.mode === "snippet") {
          return <span key={key} className={ctx.tone === "inherit" ? "font-medium" : "text-primary-text"}>{node.value}</span>;
        }
        return (
          <Link
            key={key}
            to="/search"
            search={{ q: `#${node.tag}` }}
            className={linkClass}
            onClick={(event) => event.stopPropagation()}
          >
            {node.value}
          </Link>
        );
      }
      case "mention": {
        if (!ctx.interactive || ctx.mode === "snippet") {
          return <span key={key} className={ctx.tone === "inherit" ? "font-medium" : "text-primary-text"}>{node.value}</span>;
        }
        return (
          <Link
            key={key}
            to="/users/by-username/$username"
            params={{ username: node.username }}
            className={linkClass}
            onClick={(event) => event.stopPropagation()}
          >
            {node.value}
          </Link>
        );
      }
    }
  });
}

function renderBlocks(blocks: RichBlockNode[], ctx: RenderContext, keyPrefix: string): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (block.type) {
      case "paragraph":
        return (
          <p key={key} className="break-words [overflow-wrap:anywhere]">
            {renderInline(block.children, ctx, key)}
          </p>
        );
      case "heading": {
        const className =
          block.level === 1
            ? "text-2xl font-semibold tracking-tight break-words"
            : block.level === 2
              ? "text-xl font-semibold tracking-tight break-words"
              : "text-[17px] leading-6 font-semibold break-words";
        const children = renderInline(block.children, ctx, key);
        return block.level === 1 ? (
          <h3 key={key} className={className}>{children}</h3>
        ) : block.level === 2 ? (
          <h4 key={key} className={className}>{children}</h4>
        ) : (
          <h5 key={key} className={className}>{children}</h5>
        );
      }
      case "codeBlock":
        return (
          <pre
            key={key}
            data-language={block.language ?? undefined}
            className="overflow-x-auto rounded-[12px] bg-foreground/[0.06] p-3 font-mono text-[13px] leading-6 whitespace-pre"
          >
            <code className="font-mono-emoji">{block.value}</code>
          </pre>
        );
      case "blockquote":
        return (
          <blockquote key={key} className="space-y-2 border-l-2 border-primary/50 pl-3.5 text-muted-foreground">
            {renderBlocks(block.children, ctx, key)}
          </blockquote>
        );
      case "list": {
        const items = block.items.map((item, itemIndex) => (
          <li key={`${key}-${itemIndex}`} className="break-words [overflow-wrap:anywhere]">
            {renderInline(item.children, ctx, `${key}-${itemIndex}`)}
            {item.sublist && renderBlocks([item.sublist], ctx, `${key}-${itemIndex}-sub`)}
          </li>
        ));
        return block.ordered ? (
          <ol key={key} start={block.start} className="list-decimal space-y-1 pl-6">
            {items}
          </ol>
        ) : (
          <ul key={key} className="list-disc space-y-1 pl-6">
            {items}
          </ul>
        );
      }
    }
  });
}

/** Flatten blocks into inline flow, blocks separated by line breaks. */
function renderInlineBlocks(blocks: RichBlockNode[], ctx: RenderContext): ReactNode[] {
  const out: ReactNode[] = [];
  blocks.forEach((block, index) => {
    if (index > 0) out.push(<br key={`sep-${index}`} />);
    switch (block.type) {
      case "paragraph":
      case "heading":
        out.push(...renderInline(block.children, ctx, `b${index}`));
        break;
      case "codeBlock":
        out.push(
          <code key={`b${index}`} className="rounded-[4px] bg-foreground/10 px-1 py-0.5 font-mono-emoji text-[0.85em] whitespace-pre-wrap break-words">
            {block.value}
          </code>,
        );
        break;
      case "blockquote":
        out.push(
          <span key={`b${index}`} className="text-muted-foreground italic">
            {renderInlineBlocks(block.children, ctx)}
          </span>,
        );
        break;
      case "list":
        block.items.forEach((item, itemIndex) => {
          if (itemIndex > 0) out.push(<br key={`b${index}-${itemIndex}-sep`} />);
          out.push(
            <span key={`b${index}-${itemIndex}`}>
              {block.ordered ? `${block.start + itemIndex}. ` : "• "}
              {renderInline(item.children, ctx, `b${index}-${itemIndex}`)}
              {item.sublist && (
                <>
                  <br />
                  {renderInlineBlocks([item.sublist], ctx)}
                </>
              )}
            </span>,
          );
        });
        break;
    }
  });
  return out;
}

export function RichText({
  content,
  mode = "block",
  className,
  interactive = true,
  tone = "default",
}: {
  content: string;
  mode?: RichTextMode;
  className?: string;
  /** Set false when already inside a link/button (quoted post card). */
  interactive?: boolean;
  tone?: "default" | "inherit";
}) {
  const { t } = useI18n();
  const ctx: RenderContext = {
    mode,
    interactive,
    tone,
    spoilerShowLabel: t("format.spoilerShow"),
    spoilerHideLabel: t("format.spoilerHide"),
    spoilerHiddenLabel: t("format.spoilerHidden"),
  };
  const blocks = useMemo(() => parseRichText(content), [content]);

  if (mode === "plain") {
    return (
      <span className={className}>
        {richTextToPlainText(content, { spoilerPlaceholder: t("format.spoilerHidden") })}
      </span>
    );
  }
  if (mode === "inline" || mode === "snippet") {
    return <span className={className}>{renderInlineBlocks(blocks, ctx)}</span>;
  }
  return <div className={className ?? "space-y-2"}>{renderBlocks(blocks, ctx, "rt")}</div>;
}
