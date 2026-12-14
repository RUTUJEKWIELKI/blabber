import {
  parseRichText,
  type RichBlockNode,
  type RichInlineNode,
} from "./rich-text/parser";

/**
 * Hashtag/mention extraction aligned with the shared rich-text parser:
 * tags inside code spans/blocks or URLs do not count, exactly as they do
 * not render as links. (Server-side extraction is separate.)
 */

function collectInline(
  nodes: RichInlineNode[],
  hashtags: Set<string>,
  mentions: Set<string>,
): void {
  for (const node of nodes) {
    if (node.type === "hashtag") hashtags.add(node.tag);
    else if (node.type === "mention") mentions.add(node.username);
    else if ("children" in node) collectInline(node.children, hashtags, mentions);
  }
}

function collectBlocks(
  blocks: RichBlockNode[],
  hashtags: Set<string>,
  mentions: Set<string>,
): void {
  for (const block of blocks) {
    if (block.type === "paragraph" || block.type === "heading") {
      collectInline(block.children, hashtags, mentions);
    } else if (block.type === "blockquote") {
      collectBlocks(block.children, hashtags, mentions);
    } else if (block.type === "list") {
      for (const item of block.items) {
        collectInline(item.children, hashtags, mentions);
        if (item.sublist) collectBlocks([item.sublist], hashtags, mentions);
      }
    }
    // codeBlock: nothing inside counts.
  }
}

function collect(content: string): { hashtags: string[]; mentions: string[] } {
  const hashtags = new Set<string>();
  const mentions = new Set<string>();
  collectBlocks(parseRichText(content), hashtags, mentions);
  return { hashtags: [...hashtags], mentions: [...mentions] };
}

export function parseHashtags(content: string): string[] {
  return collect(content).hashtags;
}

export function parseMentions(content: string): string[] {
  return collect(content).mentions;
}

export type PostTextToken =
  | { kind: "text"; value: string }
  | { kind: "url"; value: string; href: string }
  | { kind: "hashtag"; value: string; tag: string }
  | { kind: "mention"; value: string; username: string };

/**
 * Flat token view of the AST for legacy callers. Formatting wrappers are
 * flattened into their text; use RichText for actual rendering.
 */
export function tokenizePostText(content: string): PostTextToken[] {
  const tokens: PostTextToken[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const previous = tokens.at(-1);
    if (previous?.kind === "text") previous.value += value;
    else tokens.push({ kind: "text", value });
  };
  const walkInline = (nodes: RichInlineNode[]) => {
    for (const node of nodes) {
      switch (node.type) {
        case "text":
        case "code":
          pushText(node.value);
          break;
        case "break":
          pushText("\n");
          break;
        case "url":
        case "link":
          tokens.push({
            kind: "url",
            value: node.type === "url" ? node.value : node.href,
            href: node.href,
          });
          break;
        case "hashtag":
          tokens.push({ kind: "hashtag", value: node.value, tag: node.tag });
          break;
        case "mention":
          tokens.push({ kind: "mention", value: node.value, username: node.username });
          break;
        default:
          walkInline(node.children);
      }
    }
  };
  const walkBlocks = (blocks: RichBlockNode[]) => {
    blocks.forEach((block, index) => {
      if (index > 0) pushText("\n");
      if (block.type === "paragraph" || block.type === "heading") walkInline(block.children);
      else if (block.type === "codeBlock") pushText(block.value);
      else if (block.type === "blockquote") walkBlocks(block.children);
      else if (block.type === "list") {
        block.items.forEach((item, itemIndex) => {
          if (itemIndex > 0) pushText("\n");
          walkInline(item.children);
          if (item.sublist) walkBlocks([item.sublist]);
        });
      }
    });
  };
  walkBlocks(parseRichText(content));
  return tokens;
}
