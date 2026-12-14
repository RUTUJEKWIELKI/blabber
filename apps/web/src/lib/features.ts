export function parseSearchOperators(query: string) {
  let rest = ` ${query.trim()} `;
  let fromUsername: string | null = null;
  let hashtag: string | null = null;
  rest = rest.replace(/\sfrom:@?([a-zA-Z0-9_]{3,20})\s/i, (_m, name) => { fromUsername = String(name).toLowerCase(); return " "; });
  rest = rest.replace(/\s#([\p{L}\p{N}_]{1,50})\s/u, (_m, tag) => { hashtag = String(tag).toLowerCase(); return " "; });
  return { text: rest.trim().replace(/\s+/g, " "), fromUsername, hashtag };
}
export function containsMutedWord(content: string, mutedWords: string[]) {
  const haystack = content.toLowerCase();
  return mutedWords.some((word) => word.trim() && haystack.includes(word.trim().toLowerCase()));
}
export function pollPercent(votes: number, total: number) {
  return total <= 0 ? 0 : Math.round((votes / total) * 100);
}
export function escapeXml(value: string) {
  return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
}
import { getLanguage, type LanguagePreference } from "./preferences";

export function postCardSvg(post: {content:string; author:{name:string;username:string|null}; createdAt:string}, language: LanguagePreference = getLanguage()) {
  const lines: string[] = [];
  let line = "";
  for (const word of post.content.split(/\s+/)) { if ((line+" "+word).trim().length > 42) { lines.push(line.trim()); line = word; } else line += " "+word; }
  if (line.trim()) lines.push(line.trim());
  const body = lines.slice(0,6).map((l,i)=>`<text x="64" y="${210+i*42}" font-family="Arial,sans-serif" font-size="34" fill="#0F1419">${escapeXml(l)}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#FFFFFF"/><rect width="1200" height="10" fill="#1D9BF0"/><text x="64" y="92" font-family="Arial,sans-serif" font-size="42" font-weight="bold" fill="#0F1419">incommon<tspan fill="#1D9BF0">.</tspan></text><text x="64" y="150" font-family="Arial,sans-serif" font-size="26" fill="#5B6B7A">${escapeXml(post.author.name)}${post.author.username?` @${escapeXml(post.author.username)}`:""} · ${escapeXml(new Date(post.createdAt).toLocaleDateString(language))}</text>${body}</svg>`;
}
