const HASHTAG_PATTERN = /#([\p{L}\p{N}_]{1,50})/gu;
const MENTION_PATTERN = /@([a-zA-Z0-9_]{3,20})/g;

export function parseHashtags(content: string): string[] {
  const tags = new Set<string>();
  for (const match of content.matchAll(HASHTAG_PATTERN)) {
    const tag = match[1]?.toLowerCase();
    // A tag made only of digits reads as a number, not a topic.
    if (tag && /[\p{L}_]/u.test(tag)) tags.add(tag);
  }
  return [...tags];
}

export function parseMentions(content: string): string[] {
  const usernames = new Set<string>();
  for (const match of content.matchAll(MENTION_PATTERN)) {
    const before = match.index > 0 ? content[match.index - 1] : "";
    // Skip e-mail addresses and words glued to the @ sign.
    if (before && /[\p{L}\p{N}._%+-]/u.test(before)) continue;
    const username = match[1]?.toLowerCase();
    if (username) usernames.add(username);
  }
  return [...usernames];
}

export function normalizeHashtag(value: string): string {
  return value.trim().replace(/^#+/, "").toLowerCase();
}
