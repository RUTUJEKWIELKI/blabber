/**
 * Search-page input state (A03). One parser decides what a typed term
 * means, so the people query, the post feed and the URL never disagree:
 * "#tag" searches posts by hashtag, "@name" searches people/posts by
 * author, anything else is free text (diacritics preserved; the API
 * folds them when matching).
 */
export type ParsedSearchInput = {
  /** Trimmed term as typed. */
  term: string;
  hasQuery: boolean;
  /** Tag without `#` when the whole term is a hashtag, else undefined. */
  hashtag: string | undefined;
  /** Term for the people query ("" for hashtag searches). */
  peopleTerm: string;
  /** Term for the post query (undefined for hashtag searches). */
  postQuery: string | undefined;
};

export function parseSearchInput(raw: string): ParsedSearchInput {
  const term = raw.trim().replace(/\s+/g, " ");
  const hashtagMatch = term.match(/^#([\p{L}\p{N}_]{1,50})$/u);
  const hashtag = hashtagMatch?.[1];
  return {
    term,
    hasQuery: term.length > 0,
    hashtag,
    peopleTerm: hashtag ? "" : term.replace(/^@/, ""),
    postQuery: hashtag ? undefined : term || undefined,
  };
}

/**
 * Identity of a search request. Rapid edits produce a new key per term,
 * so a slow earlier response can never overwrite newer results: the
 * query cache only renders data stored under the current key.
 */
export function searchRequestKey(term: string, sort: string): string {
  return `${parseSearchInput(term).term}\n${sort}`;
}
