import type { LocalDraft } from "./drafts";

function fold(value: string) {
  // Fold Latin accents and Polish ł without dropping combining marks
  // that change the meaning of words in other scripts (e.g. Thai or Hindi).
  return value.toLowerCase().replace(/ł/g, "l").normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC");
}

export function searchLocalDrafts(drafts: readonly LocalDraft[], query: string): readonly LocalDraft[] {
  const tokens = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return drafts;
  return drafts.filter(({ content, options }) => {
    const text = fold([content, options.articleTitle, options.imageAlt, ...(Array.isArray(options.pollOptions) ? options.pollOptions : [])].join("\n"));
    return tokens.every(token => text.includes(token));
  });
}
