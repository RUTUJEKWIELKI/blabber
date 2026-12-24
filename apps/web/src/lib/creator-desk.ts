/** A local UI convenience, never an authorization check. Only canonical
 * first-party post paths may be pasted; the mutation still checks the invite. */
export function postReferenceId(value: string, currentOrigin: string): string | null {
  const text = value.trim();
  const id = /^[\w-]{1,128}$/;
  if (id.test(text)) return text;
  if (!text || (!text.startsWith("/") && !/^https?:\/\//i.test(text))) return null;
  try {
    const url = new URL(text, currentOrigin);
    if (url.username || url.password) return null;
    if (url.origin !== currentOrigin && !["https://www.incommon.rocks", "https://incommon.rocks"].includes(url.origin)) return null;
    return /^\/posts\/([\w-]{1,128})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch { return null; }
}

export function draftOutline(source: string, parts: readonly string[], mode: "thread" | "article") {
  if (mode === "thread") {
    let cursor = 0;
    return parts.flatMap(part => {
      const start = source.indexOf(part, cursor);
      if (start < 0) return [];
      cursor = start + part.length;
      return [{ start, end: cursor, title: part.split("\n")[0]!.slice(0, 100) }];
    });
  }
  // Prefer author-provided headings; otherwise use the actual paragraphs.
  const headings = [...source.matchAll(/^#{1,6}[ \t]+([^\n]+)$/gm)];
  if (headings.length) return headings.map(m => ({ start: m.index!, end: m.index! + m[0].length, title: m[1]!.trim().slice(0, 100) }));
  return [...source.matchAll(/[^\s][^\n]*(?:\n(?![ \t]*\n)[^\n]+)*/g)]
    .map(m => ({ start: m.index!, end: m.index! + m[0].length, title: m[0].split("\n")[0]!.slice(0, 100) }));
}
