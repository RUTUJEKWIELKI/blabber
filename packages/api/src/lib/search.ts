import { parseHashtags } from "./text";

/**
 * Search matching shared by post.list, user.search and beta5.searchAll.
 *
 * Prisma/Postgres `contains` + `mode: "insensitive"` folds case but NOT
 * diacritics, and it can only express one contiguous substring. That made
 * real content unfindable: "zolc" never matched "żółć", a two-word query
 * never matched the words in another order or separated by other text,
 * "#test" matched "#testowanie", and author names / link titles were not
 * searched at all. Matching therefore happens here, in JS, over a bounded
 * candidate window that the routers fetch with all privacy/safety filters
 * already applied in the database query.
 */

const FOLD_MAP: Record<string, string> = {
  ł: "l",
  đ: "d",
  ø: "o",
  æ: "ae",
  œ: "oe",
  ß: "ss",
  þ: "th",
  ð: "d",
};

/** Lowercase + strip diacritics (Polish ą/ć/ę/ł/ń/ó/ś/ź/ż included). */
export function foldSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[łđøæœßþð]/g, (ch) => FOLD_MAP[ch] ?? ch)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export type ParsedSearchQuery = {
  /** Free-text tokens; every token must appear (substring, folded). */
  tokens: string[];
  /** Quoted phrases; each must appear verbatim (folded, contiguous). */
  phrases: string[];
  /** Whole-tag hashtag from a `#tag` term, folded, without `#`. */
  hashtag: string | null;
  /** Username from a `from:@name` operator, folded. */
  fromUsername: string | null;
  /** True when the query carries any searchable term. */
  hasTerms: boolean;
};

export function parseSearchQuery(query: string): ParsedSearchQuery {
  const phrases: string[] = [];
  // Only a stand-alone handle has exact semantics. Keep partial terms
  // (e.g. @ad) and quoted mentions available for text search.
  const term = query.trim().normalize("NFC");
  const handle = term.startsWith("@") ? foldSearchText(term.slice(1)) : "";
  let rest = /^[a-z0-9_]{3,20}$/.test(handle) ? ` from:${handle} ` : ` ${term} `;
  rest = rest.replace(/"([^"]+)"/g, (_m, phrase: string) => {
    const folded = foldSearchText(phrase);
    if (folded) phrases.push(folded);
    return " ";
  });
  let fromUsername: string | null = null;
  rest = rest.replace(/\sfrom:@?([\p{L}\p{N}_]{1,30})\s/iu, (_m, name: string) => {
    fromUsername = foldSearchText(name);
    return " ";
  });
  let hashtag: string | null = null;
  rest = rest.replace(/\s#([\p{L}\p{N}_]{1,50})\s/u, (_m, tag: string) => {
    hashtag = foldSearchText(tag);
    return " ";
  });
  const tokens = foldSearchText(rest)
    .split(" ")
    // An @token in a longer text query stays a substring match.
    .map((token) => token.replace(/^@/, ""))
    .filter(Boolean);
  return {
    tokens,
    phrases,
    hashtag,
    fromUsername,
    hasTerms: tokens.length > 0 || phrases.length > 0 || Boolean(hashtag) || Boolean(fromUsername),
  };
}

/** Every token/phrase appears in the folded haystacks. */
export function textMatchesSearch(
  haystacks: readonly (string | null | undefined)[],
  parsed: ParsedSearchQuery,
): boolean {
  const haystack = foldSearchText(haystacks.filter(Boolean).join("\n"));
  return (
    parsed.tokens.every((token) => haystack.includes(token)) &&
    parsed.phrases.every((phrase) => haystack.includes(phrase))
  );
}

/**
 * Whole-tag hashtag match: "#test" finds "#Test" and "#tést"-style folded
 * variants of the tag itself, never "#testowanie".
 */
export function contentHasHashtag(content: string, tag: string): boolean {
  const wanted = foldSearchText(tag.replace(/^#+/, ""));
  if (!wanted) return false;
  return parseHashtags(content.normalize("NFC")).some((candidate) => foldSearchText(candidate) === wanted);
}

export type SearchablePost = {
  content: string;
  authorId?: string;
  author?: { name?: string | null; username?: string | null } | null;
  linkUrl?: string | null;
  linkTitle?: string | null;
  linkDescription?: string | null;
  imageAlt?: string | null;
};

/**
 * A post matches when the hashtag (operator or explicit filter) is a whole
 * tag in the content, `from:` names the author, and every token/phrase
 * appears in the content, the author's name/username, or the link fields.
 */
export function postMatchesSearch(
  post: SearchablePost,
  parsed: ParsedSearchQuery,
  extraTag?: string | null,
): boolean {
  // A separate topic filter narrows the typed query, never replaces it.
  if (parsed.hashtag && !contentHasHashtag(post.content, parsed.hashtag)) return false;
  if (extraTag && !contentHasHashtag(post.content, extraTag)) return false;
  if (parsed.fromUsername) {
    const username = post.author?.username ? foldSearchText(post.author.username) : "";
    if (username !== parsed.fromUsername) return false;
  }
  return textMatchesSearch(
    [
      post.content,
      post.author?.name,
      post.author?.username ? `@${post.author.username}` : null,
      post.linkUrl,
      post.linkTitle,
      post.linkDescription,
      post.imageAlt,
    ],
    parsed,
  );
}

export function personMatchesSearch(
  person: { name?: string | null; username?: string | null; bio?: string | null },
  parsed: ParsedSearchQuery,
): boolean {
  if (parsed.fromUsername && foldSearchText(person.username ?? "") !== parsed.fromUsername) return false;
  // For people, a topic searches only the visible profile text.
  const profileQuery = parsed.hashtag
    ? { ...parsed, tokens: [...parsed.tokens, parsed.hashtag] }
    : parsed;
  return textMatchesSearch([person.name, person.username, person.bio], profileQuery);
}
