type StarterSpace = {
  id: string;
  name: string;
  description: string | null;
  owner: { id: string };
  mine: boolean;
  joined: boolean;
  hasPublicChannel: boolean;
};

function isPreviewable(item: unknown): item is StarterSpace {
  if (!item || typeof item !== "object") return false;
  const row = item as Partial<StarterSpace>;
  return typeof row.id === "string" && row.id.length > 0 && typeof row.name === "string" && row.name.trim().length > 0
    && (row.description === null || typeof row.description === "string") && typeof row.owner?.id === "string"
    && row.owner.id.length > 0 && row.mine === false && row.joined === false && row.hasPublicChannel === true;
}

function words(value: string, segmenter?: Intl.Segmenter) {
  const text = value.normalize("NFKC").toLowerCase();
  if (segmenter) return Array.from(segmenter.segment(text)).filter(part => part.isWordLike).map(part => part.segment);
  return text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/**
 * Rank only the signed-in directory's visible metadata. No inference from
 * people, post contents, language, clicks or private conversations. A tie
 * keeps the directory's order. Avoid a wall of picks from the same owner.
 */
export function starterSpaces(items: readonly unknown[], interests: readonly string[], label: (slug: string) => string, language?: string): StarterSpace[] {
  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(language, { granularity: "word" }) : undefined;
  const aliases = [...new Set(interests)].map(slug =>
    [...new Set([slug, label(slug)])].map(term => words(term, segmenter).join(" ")).filter(Boolean),
  );
  const ranked = items.filter(isPreviewable).map(item => {
    const title = " " + words(item.name, segmenter).join(" ") + " ";
    const description = " " + words(item.description ?? "", segmenter).join(" ") + " ";
    const score = aliases.reduce((total, terms) => total + Math.max(0, ...terms.map(term =>
      title.includes(" " + term + " ") ? 2 : description.includes(" " + term + " ") ? 1 : 0,
    )), 0);
    return { item, score };
  }).sort((a, b) => b.score - a.score);
  const owners = new Set<string>();
  const result: StarterSpace[] = [];
  for (const { item } of ranked) {
    if (owners.has(item.owner.id)) continue;
    owners.add(item.owner.id);
    result.push(item);
    if (result.length === 3) break;
  }
  return result;
}
