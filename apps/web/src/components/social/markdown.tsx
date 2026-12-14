import { RichText } from "@/components/rich-text";

/**
 * Article renderer. Articles use the same shared rich-text parser and
 * renderer as posts, chat and bio (see docs/rich-text.md) — this wrapper
 * only keeps the article typography and the old import path.
 */
export function MarkdownLite({ source }: { source: string }) {
  return (
    <RichText
      content={source}
      className="space-y-3 text-[0.9375rem] leading-7 break-words text-foreground sm:text-base"
    />
  );
}

/** Whole minutes to read, at ~200 words per minute, minimum 1. */
export function readingTimeMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}
