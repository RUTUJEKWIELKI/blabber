import { hashKey, type QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import { optionalEnumParam, optionalStringParam } from "./search-params";

export const searchKinds = ["all", "people", "posts", "hashtags", "communities", "channels", "events", "media"] as const;
export type SearchKind = typeof searchKinds[number];

// The router parses JSON-like query values; a numeric username is still a valid handle.
const author = z.union([z.string(), z.number().int().safe().transform(String)])
  .transform(value => value.trim().replace(/^@/, "").toLowerCase())
  .pipe(z.string().regex(/^[a-z0-9_]{3,20}$/));
const topic = z.string().transform(value => value.trim().replace(/^#/, "").normalize("NFC"))
  .pipe(z.string().regex(/^[\p{L}\p{N}_]{1,50}$/u).regex(/[\p{L}_]/u));
const day = z.iso.date().refine(value => !value.startsWith("0000-"));

// A malformed old link must never take down the route or call toISOString on an invalid date.
export const searchParams = z.object({
  q: optionalStringParam(100),
  tab: optionalEnumParam(searchKinds),
  sort: optionalEnumParam(["latest", "top"]),
  author: author.optional().catch(undefined),
  topic: topic.optional().catch(undefined),
  from: day.optional().catch(undefined),
  to: day.optional().catch(undefined),
  media: z.literal(true).optional().catch(undefined),
});
export type SearchParams = z.output<typeof searchParams>;

export function searchRange({ from, to }: SearchParams) {
  // A copied day means the same instant in every reader's time zone.
  return {
    ...(from ? { from: `${from}T00:00:00.000Z` } : {}),
    ...(to ? { to: `${to}T23:59:59.999Z` } : {}),
  };
}

export function searchFilters(form: FormData) {
  const values = Object.fromEntries([...form].filter(([, value]) => value !== ""));
  return z.object({
    author: author.optional(), topic: topic.optional(),
    from: day.optional(), to: day.optional(), media: z.literal("on").optional(),
  }).refine(({ from, to }) => !from || !to || from <= to).safeParse(values);
}

// Hash the viewer outside the tRPC input. Keep the original route key
// for invalidation and never tell the server which account to authorize.
export function privateSearchOptions(viewer: string) {
  return {
    queryKeyHashFn: (key: QueryKey) => hashKey(["search", viewer, key]),
    staleTime: 0,
    gcTime: 0,
  };
}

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
  const term = raw.trim().normalize("NFC").replace(/\s+/g, " ");
  const hashtagMatch = term.match(/^#([\p{L}\p{N}_]{1,50})$/u);
  const hashtag = hashtagMatch?.[1];
  return {
    term,
    hasQuery: term.length > 0,
    hashtag,
    peopleTerm: hashtag ? "" : term,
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
