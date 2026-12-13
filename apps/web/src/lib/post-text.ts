export type PostTextToken =
  | { kind: "text"; value: string }
  | { kind: "url"; value: string; href: string }
  | { kind: "hashtag"; value: string; tag: string }
  | { kind: "mention"; value: string; username: string };

const TOKEN_PATTERN =
  /(https?:\/\/[^\s<>"']+)|#([\p{L}\p{N}_]{1,50})|@([a-zA-Z0-9_]{3,20})/gu;

export function parseHashtags(content: string): string[] {
  const tags = new Set<string>();
  for (const match of content.matchAll(/#([\p{L}\p{N}_]{1,50})/gu)) {
    const tag = match[1]?.toLowerCase();
    if (tag && /[\p{L}_]/u.test(tag)) tags.add(tag);
  }
  return [...tags];
}

export function parseMentions(content: string): string[] {
  const usernames = new Set<string>();
  for (const match of content.matchAll(/@([a-zA-Z0-9_]{3,20})/g)) {
    const before = match.index > 0 ? content[match.index - 1] : "";
    if (before && /[\p{L}\p{N}._%+-]/u.test(before)) continue;
    if (match[1]) usernames.add(match[1].toLowerCase());
  }
  return [...usernames];
}

export function tokenizePostText(content: string): PostTextToken[] {
  const tokens: PostTextToken[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const previous = tokens.at(-1);
    if (previous?.kind === "text") previous.value += value;
    else tokens.push({ kind: "text", value });
  };
  let lastIndex = 0;
  for (const match of content.matchAll(TOKEN_PATTERN)) {
    const index = match.index;
    const [raw, url, hashtag, mention] = match;
    if (mention) {
      const before = index > 0 ? content[index - 1] : "";
      if (before && /[\p{L}\p{N}._%+-]/u.test(before)) continue;
    }
    if (hashtag && !/[\p{L}_]/u.test(hashtag)) continue;
    if (index > lastIndex) pushText(content.slice(lastIndex, index));
    if (url) {
      const href = url.replace(/[),.!?;:]+$/, "");
      tokens.push({ kind: "url", value: href, href });
      if (href.length < url.length) pushText(url.slice(href.length));
    } else if (hashtag) {
      tokens.push({ kind: "hashtag", value: raw, tag: hashtag.toLowerCase() });
    } else if (mention) {
      tokens.push({ kind: "mention", value: raw, username: mention.toLowerCase() });
    }
    lastIndex = index + raw.length;
  }
  if (lastIndex < content.length) pushText(content.slice(lastIndex));
  return tokens;
}
