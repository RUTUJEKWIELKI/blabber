import { PLAY_GAMES, type PlayGame } from "./play-hub";
import { parseRichText, type RichInlineNode } from "./rich-text/parser";

export function gameChallengePath(game: PlayGame) {
  return `/play?game=${game}`;
}

/** A trusted challenge has one exact first-party URL, not a redirect or arbitrary embed. */
export function gameFromChallengeUrl(href: string | null | undefined, origin: string): PlayGame | null {
  if (!href || !/^https?:\/\/[^/]+$/.test(origin)) return null;
  return PLAY_GAMES.find(game => href === origin + gameChallengePath(game)) ?? null;
}

type ChallengeLink = { game: PlayGame; href: string };

function findInText(nodes: RichInlineNode[], origin: string): ChallengeLink | null {
  for (const node of nodes) {
    switch (node.type) {
      case "url":
      case "link": {
        const game = gameFromChallengeUrl(node.href, origin);
        if (game) return { game, href: node.href };
        break;
      }
      case "bold":
      case "italic":
      case "underline":
      case "strike": {
        const nested = findInText(node.children, origin);
        if (nested) return nested;
        break;
      }
      // A spoiler, code sample or visible link label is not an invitation.
    }
  }
  return null;
}

export function findGameChallenge(content: string, origin: string): ChallengeLink | null {
  // Ordinary posts do not need a second rich-text parse.
  if (!content.includes(`${origin}/play?game=`)) return null;
  for (const block of parseRichText(content)) {
    // Don't promote examples in code, quotes, lists or headings.
    if (block.type !== "paragraph") continue;
    const match = findInText(block.children, origin);
    if (match) return match;
  }
  return null;
}
